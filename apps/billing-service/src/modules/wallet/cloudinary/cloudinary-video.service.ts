import { createHash, randomUUID } from 'node:crypto';
import { mkdir, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingConfig } from '../../../config/billing-config.type';
import {
  DEFAULT_CLOUDINARY_MAX_VIDEO_BYTES,
  DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER,
  DEFAULT_CLOUDINARY_TIMEOUT_MS,
} from '../../../config/cloudinary.config';
import {
  CLOUDINARY_HTTP_TRANSPORT,
  CloudinaryHttpTransport,
  FetchCloudinaryHttpTransport,
} from './cloudinary-http.transport';

export type UploadStorageDriver = 'CLOUDINARY' | 'LOCAL';

export interface UploadedMultipartVideoFile {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
  size: number;
}

export interface CloudinaryVideoUploadResult {
  videoUrl: string;
  thumbnailUrl: string;
  cloudinaryPublicId: string;
  durationSeconds: number;
  aspectRatio: string;
  width: number | null;
  height: number | null;
  bytes: number;
  format: string;
  storageDriver?: UploadStorageDriver;
}

export interface CloudinaryThumbnailUploadResult {
  thumbnailUrl: string;
  cloudinaryPublicId: string;
  bytes: number;
  format: string;
  storageDriver: UploadStorageDriver;
}

export interface CloudinaryWithdrawalBillUploadResult {
  billImageUrl: string;
  cloudinaryPublicId: string;
  bytes: number;
  format: string;
  storageDriver: UploadStorageDriver;
}

export interface CloudinaryBankLogoUploadResult {
  logoUrl: string;
  cloudinaryPublicId: string;
  bytes: number;
  format: string;
  storageDriver: UploadStorageDriver;
}

export interface LocalMediaAssetDescriptor {
  filePath: string;
  contentType: string;
  sizeBytes: number;
}

export const DEFAULT_MAX_THUMBNAIL_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_MAX_BANK_LOGO_BYTES = 5 * 1024 * 1024; // 5 MB

export const LOCAL_REWARD_MEDIA_ASSET_REGEX =
  /^(?:rv_(?:vid|thumb)|bank_logo)_[a-zA-Z0-9_-]{6,80}\.(?:mp4|webm|mov|jpg|jpeg|png|webp|svg)$/;

export const LOCAL_WITHDRAWAL_BILL_ASSET_REGEX =
  /^wd_bill_[a-zA-Z0-9_-]{6,80}\.(?:jpg|jpeg|png|webp)$/;

const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

const ALLOWED_THUMBNAIL_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const VIDEO_EXTENSION_BY_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

const IMAGE_EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const CONTENT_TYPE_BY_EXTENSION: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

@Injectable()
export class CloudinaryVideoService {
  private readonly logger = new Logger(CloudinaryVideoService.name);
  private readonly transport: CloudinaryHttpTransport;

  constructor(
    private readonly configService: ConfigService<BillingConfig, true>,
    @Optional()
    @Inject(CLOUDINARY_HTTP_TRANSPORT)
    transport?: CloudinaryHttpTransport,
  ) {
    this.transport = transport ?? new FetchCloudinaryHttpTransport();
  }

  get isConfigured(): boolean {
    const cfg = this.configService.get('cloudinary', { infer: true });
    return Boolean(cfg?.cloudName && cfg?.apiKey && cfg?.apiSecret);
  }

  signParams(params: Record<string, string>, apiSecret: string): string {
    const serialized = Object.keys(params)
      .filter((key) => params[key] !== undefined && params[key] !== '')
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join('&');
    return createHash('sha1')
      .update(`${serialized}${apiSecret}`, 'utf8')
      .digest('hex');
  }

  async uploadRewardVideo(
    file: UploadedMultipartVideoFile | undefined,
  ): Promise<CloudinaryVideoUploadResult> {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException({
        errorCode: 'REWARD_VIDEO_FILE_REQUIRED',
        message: 'Vui lòng đính kèm tệp video hợp lệ trong trường file.',
      });
    }

    const mimeType = (file.mimetype || '').trim().toLowerCase();
    if (!ALLOWED_VIDEO_MIME_TYPES.has(mimeType)) {
      throw new BadRequestException({
        errorCode: 'INVALID_REWARD_VIDEO_MIME_TYPE',
        message: `Định dạng tệp không được hỗ trợ (${mimeType || 'unknown'}). Chỉ chấp nhận MP4, WebM hoặc MOV.`,
      });
    }

    const cfg = this.configService.get('cloudinary', { infer: true });
    const maxVideoBytes =
      cfg?.maxVideoBytes ?? DEFAULT_CLOUDINARY_MAX_VIDEO_BYTES;
    const actualBytes = Math.max(file.size ?? 0, file.buffer.length);
    if (actualBytes > maxVideoBytes) {
      throw new BadRequestException({
        errorCode: 'REWARD_VIDEO_FILE_TOO_LARGE',
        message: `Dung lượng video vượt quá giới hạn tối đa (${maxVideoBytes} bytes).`,
        maxVideoBytes,
      });
    }

    // Đọc kích thước khung hình gốc ngay từ tệp (box `tkhd`, đã xét góc xoay) để chặn sớm video ngang
    // trước khi đẩy lên Cloudinary / lưu local.
    const localDimensions = this.extractMp4Dimensions(file.buffer);
    if (localDimensions) {
      this.assertVerticalDimensions(
        localDimensions.width,
        localDimensions.height,
      );
    }

    if (!cfg?.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      if (!this.isLocalFallbackAllowed()) {
        throw new ServiceUnavailableException({
          errorCode: 'CLOUDINARY_NOT_CONFIGURED',
          message:
            'Chưa cấu hình CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET cho dịch vụ upload video.',
        });
      }
      return this.saveLocalVideoFallback(file, mimeType, actualBytes);
    }

    const folder =
      cfg.rewardVideoFolder || DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = this.signParams({ folder, timestamp }, cfg.apiSecret);

    const formData = new FormData();
    const arrayBuffer = file.buffer.buffer.slice(
      file.buffer.byteOffset,
      file.buffer.byteOffset + file.buffer.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: mimeType });
    formData.append('file', blob, file.originalname || 'reward-video.mp4');
    formData.append('api_key', cfg.apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);

    const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/video/upload`;
    const response = await this.transport.postMultipart({
      url: uploadUrl,
      formData,
      timeoutMs: cfg.timeoutMs ?? DEFAULT_CLOUDINARY_TIMEOUT_MS,
    });

    const parsed = this.parseJsonRecord(response.bodyText);
    if (response.status < 200 || response.status >= 300 || !parsed) {
      const errObj =
        parsed && typeof parsed.error === 'object' && parsed.error !== null
          ? (parsed.error as Record<string, unknown>)
          : null;
      const providerMessage =
        errObj && typeof errObj.message === 'string'
          ? errObj.message
          : 'Cloudinary từ chối yêu cầu tải video.';
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_UPLOAD_FAILED',
        message: providerMessage,
        providerStatus: response.status,
      });
    }

    const secureUrl =
      typeof parsed.secure_url === 'string' ? parsed.secure_url.trim() : '';
    const publicId =
      typeof parsed.public_id === 'string' ? parsed.public_id.trim() : '';
    if (!secureUrl.startsWith('https://') || !publicId) {
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_INVALID_RESPONSE',
        message: 'Phản hồi từ Cloudinary thiếu secure_url hoặc public_id.',
      });
    }

    const rawDuration = Number(parsed.duration ?? 0);
    const durationSeconds =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.max(1, Math.round(rawDuration))
        : (this.extractMp4DurationSeconds(file.buffer) ?? 15);
    const providerWidth = Number(parsed.width ?? 0);
    const providerHeight = Number(parsed.height ?? 0);
    const width =
      Number.isFinite(providerWidth) && providerWidth > 0
        ? Math.round(providerWidth)
        : (localDimensions?.width ?? null);
    const height =
      Number.isFinite(providerHeight) && providerHeight > 0
        ? Math.round(providerHeight)
        : (localDimensions?.height ?? null);
    if (width !== null && height !== null && width > height) {
      // Video ngang: dọn asset vừa tải lên để không để lại tệp mồ côi trên Cloudinary
      await this.destroyVideo(publicId).catch(() => false);
      this.assertVerticalDimensions(width, height);
    }
    const aspectRatio = this.deriveAspectRatio(width ?? 0, height ?? 0);
    const thumbnailUrl = this.deriveThumbnailUrl(secureUrl);
    const bytes = Number.isFinite(Number(parsed.bytes))
      ? Number(parsed.bytes)
      : actualBytes;
    const format =
      typeof parsed.format === 'string' && parsed.format.trim().length > 0
        ? parsed.format.trim()
        : 'mp4';

    return {
      videoUrl: secureUrl,
      thumbnailUrl,
      cloudinaryPublicId: publicId,
      durationSeconds,
      aspectRatio,
      width,
      height,
      bytes,
      format,
      storageDriver: 'CLOUDINARY',
    };
  }

  async uploadRewardThumbnail(
    file: UploadedMultipartVideoFile | undefined,
  ): Promise<CloudinaryThumbnailUploadResult> {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException({
        errorCode: 'REWARD_THUMBNAIL_FILE_REQUIRED',
        message: 'Vui lòng đính kèm tệp ảnh bìa (thumbnail) hợp lệ.',
      });
    }

    const mimeType = (file.mimetype || '').trim().toLowerCase();
    if (!ALLOWED_THUMBNAIL_MIME_TYPES.has(mimeType)) {
      throw new BadRequestException({
        errorCode: 'INVALID_REWARD_THUMBNAIL_MIME_TYPE',
        message: `Định dạng ảnh bìa không được hỗ trợ (${mimeType || 'unknown'}). Chỉ chấp nhận JPG, PNG hoặc WebP.`,
      });
    }

    const maxThumbBytes = Number(
      process.env.CLOUDINARY_MAX_THUMBNAIL_BYTES ?? DEFAULT_MAX_THUMBNAIL_BYTES,
    );
    const effectiveMaxBytes =
      Number.isFinite(maxThumbBytes) && maxThumbBytes > 0
        ? maxThumbBytes
        : DEFAULT_MAX_THUMBNAIL_BYTES;
    const actualBytes = Math.max(file.size ?? 0, file.buffer.length);
    if (actualBytes > effectiveMaxBytes) {
      throw new BadRequestException({
        errorCode: 'REWARD_THUMBNAIL_FILE_TOO_LARGE',
        message: `Dung lượng ảnh bìa vượt quá giới hạn tối đa (${effectiveMaxBytes} bytes).`,
        maxThumbnailBytes: effectiveMaxBytes,
      });
    }

    const cfg = this.configService.get('cloudinary', { infer: true });
    if (!cfg?.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      if (!this.isLocalFallbackAllowed()) {
        throw new ServiceUnavailableException({
          errorCode: 'CLOUDINARY_NOT_CONFIGURED',
          message:
            'Chưa cấu hình CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET cho dịch vụ upload ảnh bìa.',
        });
      }
      return this.saveLocalThumbnailFallback(file, mimeType, actualBytes);
    }

    const baseFolder =
      cfg.rewardVideoFolder || DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER;
    const folder = `${baseFolder}/thumbnails`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = this.signParams({ folder, timestamp }, cfg.apiSecret);

    const formData = new FormData();
    const arrayBuffer = file.buffer.buffer.slice(
      file.buffer.byteOffset,
      file.buffer.byteOffset + file.buffer.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const defaultExt = IMAGE_EXTENSION_BY_MIME[mimeType] ?? 'jpg';
    formData.append(
      'file',
      blob,
      file.originalname || `reward-thumbnail.${defaultExt}`,
    );
    formData.append('api_key', cfg.apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);

    const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;
    const response = await this.transport.postMultipart({
      url: uploadUrl,
      formData,
      timeoutMs: cfg.timeoutMs ?? DEFAULT_CLOUDINARY_TIMEOUT_MS,
    });

    const parsed = this.parseJsonRecord(response.bodyText);
    if (response.status < 200 || response.status >= 300 || !parsed) {
      const errObj =
        parsed && typeof parsed.error === 'object' && parsed.error !== null
          ? (parsed.error as Record<string, unknown>)
          : null;
      const providerMessage =
        errObj && typeof errObj.message === 'string'
          ? errObj.message
          : 'Cloudinary từ chối yêu cầu tải ảnh bìa.';
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_UPLOAD_FAILED',
        message: providerMessage,
        providerStatus: response.status,
      });
    }

    const secureUrl =
      typeof parsed.secure_url === 'string' ? parsed.secure_url.trim() : '';
    const publicId =
      typeof parsed.public_id === 'string' ? parsed.public_id.trim() : '';
    if (!secureUrl.startsWith('https://') || !publicId) {
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_INVALID_RESPONSE',
        message: 'Phản hồi từ Cloudinary thiếu secure_url hoặc public_id.',
      });
    }

    const bytes = Number.isFinite(Number(parsed.bytes))
      ? Number(parsed.bytes)
      : actualBytes;
    const format =
      typeof parsed.format === 'string' && parsed.format.trim().length > 0
        ? parsed.format.trim()
        : defaultExt;

    return {
      thumbnailUrl: secureUrl,
      cloudinaryPublicId: publicId,
      bytes,
      format,
      storageDriver: 'CLOUDINARY',
    };
  }

  /**
   * Tải ảnh bill/chứng từ chuyển khoản thủ công của Admin lên Cloudinary
   * (hoặc lưu local fallback trong môi trường dev khi chưa cấu hình Cloudinary).
   */
  async uploadWithdrawalBillImage(
    file: UploadedMultipartVideoFile | undefined,
  ): Promise<CloudinaryWithdrawalBillUploadResult> {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException({
        errorCode: 'MANUAL_TRANSFER_BILL_IMAGE_REQUIRED',
        message:
          'Bắt buộc tải lên hình ảnh bill đã chuyển khoản trước khi xác nhận đã thanh toán.',
      });
    }

    const mimeType = (file.mimetype || '').trim().toLowerCase();
    if (!ALLOWED_THUMBNAIL_MIME_TYPES.has(mimeType)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BILL_IMAGE_MIME_TYPE',
        message: `Định dạng ảnh bill không được hỗ trợ (${mimeType || 'unknown'}). Chỉ chấp nhận JPG, PNG hoặc WebP.`,
      });
    }

    const maxBytes = Number(
      process.env.CLOUDINARY_MAX_THUMBNAIL_BYTES ?? DEFAULT_MAX_THUMBNAIL_BYTES,
    );
    const effectiveMaxBytes =
      Number.isFinite(maxBytes) && maxBytes > 0
        ? maxBytes
        : DEFAULT_MAX_THUMBNAIL_BYTES;
    const actualBytes = Math.max(file.size ?? 0, file.buffer.length);
    if (actualBytes > effectiveMaxBytes) {
      throw new BadRequestException({
        errorCode: 'BILL_IMAGE_FILE_TOO_LARGE',
        message: `Dung lượng ảnh bill vượt quá giới hạn tối đa (${effectiveMaxBytes} bytes).`,
        maxBillImageBytes: effectiveMaxBytes,
      });
    }

    const cfg = this.configService.get('cloudinary', { infer: true });
    if (!cfg?.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      if (!this.isLocalFallbackAllowed()) {
        throw new ServiceUnavailableException({
          errorCode: 'CLOUDINARY_NOT_CONFIGURED',
          message:
            'Chưa cấu hình CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET cho dịch vụ lưu trữ ảnh bill chuyển khoản.',
        });
      }
      return this.saveLocalWithdrawalBillFallback(file, mimeType, actualBytes);
    }

    const baseFolder =
      cfg.rewardVideoFolder || DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER;
    const folder = `${baseFolder}/withdrawal-bills`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = this.signParams({ folder, timestamp }, cfg.apiSecret);

    const formData = new FormData();
    const arrayBuffer = file.buffer.buffer.slice(
      file.buffer.byteOffset,
      file.buffer.byteOffset + file.buffer.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const defaultExt = IMAGE_EXTENSION_BY_MIME[mimeType] ?? 'jpg';
    formData.append(
      'file',
      blob,
      file.originalname || `withdrawal-bill.${defaultExt}`,
    );
    formData.append('api_key', cfg.apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);

    const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;
    const response = await this.transport.postMultipart({
      url: uploadUrl,
      formData,
      timeoutMs: cfg.timeoutMs ?? DEFAULT_CLOUDINARY_TIMEOUT_MS,
    });

    const parsed = this.parseJsonRecord(response.bodyText);
    if (response.status < 200 || response.status >= 300 || !parsed) {
      const errObj =
        parsed && typeof parsed.error === 'object' && parsed.error !== null
          ? (parsed.error as Record<string, unknown>)
          : null;
      const providerMessage =
        errObj && typeof errObj.message === 'string'
          ? errObj.message
          : 'Cloudinary từ chối yêu cầu tải ảnh bill chuyển khoản.';
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_UPLOAD_FAILED',
        message: providerMessage,
        providerStatus: response.status,
      });
    }

    const secureUrl =
      typeof parsed.secure_url === 'string' ? parsed.secure_url.trim() : '';
    const publicId =
      typeof parsed.public_id === 'string' ? parsed.public_id.trim() : '';
    if (!secureUrl.startsWith('https://') || !publicId) {
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_INVALID_RESPONSE',
        message: 'Phản hồi từ Cloudinary thiếu secure_url hoặc public_id.',
      });
    }

    const bytes = Number.isFinite(Number(parsed.bytes))
      ? Number(parsed.bytes)
      : actualBytes;
    const format =
      typeof parsed.format === 'string' && parsed.format.trim().length > 0
        ? parsed.format.trim()
        : defaultExt;

    return {
      billImageUrl: secureUrl,
      cloudinaryPublicId: publicId,
      bytes,
      format,
      storageDriver: 'CLOUDINARY',
    };
  }

  private async saveLocalWithdrawalBillFallback(
    file: UploadedMultipartVideoFile,
    mimeType: string,
    actualBytes: number,
  ): Promise<CloudinaryWithdrawalBillUploadResult> {
    const baseDir = this.getLocalWithdrawalBillsDir();
    await mkdir(baseDir, { recursive: true });

    const format = IMAGE_EXTENSION_BY_MIME[mimeType] ?? 'jpg';
    const token = randomUUID().replace(/-/g, '');
    const billFilename = `wd_bill_${token}.${format}`;

    await writeFile(resolve(baseDir, billFilename), file.buffer);

    const baseUrl = this.getPublicMediaBaseUrl();
    return {
      billImageUrl: `${baseUrl}/api/v1/admin/withdrawals/bills/${billFilename}`,
      cloudinaryPublicId: `local-bill:${billFilename}`,
      bytes: actualBytes,
      format,
      storageDriver: 'LOCAL',
    };
  }

  /**
   * Tải ảnh logo ngân hàng hỗ trợ lên Cloudinary (hoặc lưu local fallback trong môi trường dev
   * khi chưa cấu hình Cloudinary).
   */
  async uploadBankLogo(
    file: UploadedMultipartVideoFile | undefined,
  ): Promise<CloudinaryBankLogoUploadResult> {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new BadRequestException({
        errorCode: 'BANK_LOGO_FILE_REQUIRED',
        message: 'Vui lòng đính kèm tệp ảnh logo ngân hàng hợp lệ.',
      });
    }

    const mimeType = (file.mimetype || '').trim().toLowerCase();
    if (!ALLOWED_THUMBNAIL_MIME_TYPES.has(mimeType)) {
      throw new BadRequestException({
        errorCode: 'INVALID_BANK_LOGO_MIME_TYPE',
        message: `Định dạng ảnh logo không được hỗ trợ (${mimeType || 'unknown'}). Chỉ chấp nhận JPG, PNG hoặc WebP.`,
      });
    }

    const maxBytes = Number(
      process.env.CLOUDINARY_MAX_BANK_LOGO_BYTES ?? DEFAULT_MAX_BANK_LOGO_BYTES,
    );
    const effectiveMaxBytes =
      Number.isFinite(maxBytes) && maxBytes > 0
        ? maxBytes
        : DEFAULT_MAX_BANK_LOGO_BYTES;
    const actualBytes = Math.max(file.size ?? 0, file.buffer.length);
    if (actualBytes > effectiveMaxBytes) {
      throw new BadRequestException({
        errorCode: 'BANK_LOGO_FILE_TOO_LARGE',
        message: `Dung lượng ảnh logo vượt quá giới hạn tối đa (${effectiveMaxBytes} bytes).`,
        maxBankLogoBytes: effectiveMaxBytes,
      });
    }

    const cfg = this.configService.get('cloudinary', { infer: true });
    if (!cfg?.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      if (!this.isLocalFallbackAllowed()) {
        throw new ServiceUnavailableException({
          errorCode: 'CLOUDINARY_NOT_CONFIGURED',
          message:
            'Chưa cấu hình CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET cho dịch vụ upload ảnh logo ngân hàng.',
        });
      }
      return this.saveLocalBankLogoFallback(file, mimeType, actualBytes);
    }

    const baseFolder =
      cfg.rewardVideoFolder || DEFAULT_CLOUDINARY_REWARD_VIDEO_FOLDER;
    const folder = `${baseFolder}/bank-logos`;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = this.signParams({ folder, timestamp }, cfg.apiSecret);

    const formData = new FormData();
    const arrayBuffer = file.buffer.buffer.slice(
      file.buffer.byteOffset,
      file.buffer.byteOffset + file.buffer.byteLength,
    ) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: mimeType });
    const defaultExt = IMAGE_EXTENSION_BY_MIME[mimeType] ?? 'png';
    formData.append(
      'file',
      blob,
      file.originalname || `bank-logo.${defaultExt}`,
    );
    formData.append('api_key', cfg.apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);

    const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`;
    const response = await this.transport.postMultipart({
      url: uploadUrl,
      formData,
      timeoutMs: cfg.timeoutMs ?? DEFAULT_CLOUDINARY_TIMEOUT_MS,
    });

    const parsed = this.parseJsonRecord(response.bodyText);
    if (response.status < 200 || response.status >= 300 || !parsed) {
      const errObj =
        parsed && typeof parsed.error === 'object' && parsed.error !== null
          ? (parsed.error as Record<string, unknown>)
          : null;
      const providerMessage =
        errObj && typeof errObj.message === 'string'
          ? errObj.message
          : 'Cloudinary từ chối yêu cầu tải ảnh logo ngân hàng.';
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_UPLOAD_FAILED',
        message: providerMessage,
        providerStatus: response.status,
      });
    }

    const secureUrl =
      typeof parsed.secure_url === 'string' ? parsed.secure_url.trim() : '';
    const publicId =
      typeof parsed.public_id === 'string' ? parsed.public_id.trim() : '';
    if (!secureUrl.startsWith('https://') || !publicId) {
      throw new BadGatewayException({
        errorCode: 'CLOUDINARY_INVALID_RESPONSE',
        message: 'Phản hồi từ Cloudinary thiếu secure_url hoặc public_id.',
      });
    }

    const bytes = Number.isFinite(Number(parsed.bytes))
      ? Number(parsed.bytes)
      : actualBytes;
    const format =
      typeof parsed.format === 'string' && parsed.format.trim().length > 0
        ? parsed.format.trim()
        : defaultExt;

    return {
      logoUrl: secureUrl,
      cloudinaryPublicId: publicId,
      bytes,
      format,
      storageDriver: 'CLOUDINARY',
    };
  }

  private async saveLocalBankLogoFallback(
    file: UploadedMultipartVideoFile,
    mimeType: string,
    actualBytes: number,
  ): Promise<CloudinaryBankLogoUploadResult> {
    const baseDir = this.getLocalMediaDir();
    await mkdir(baseDir, { recursive: true });

    const format = IMAGE_EXTENSION_BY_MIME[mimeType] ?? 'png';
    const token = randomUUID().replace(/-/g, '');
    const logoFilename = `bank_logo_${token}.${format}`;

    await writeFile(resolve(baseDir, logoFilename), file.buffer);

    const baseUrl = this.getPublicMediaBaseUrl();
    return {
      logoUrl: `${baseUrl}/api/v1/videos/media/${logoFilename}`,
      cloudinaryPublicId: `local:${logoFilename}`,
      bytes: actualBytes,
      format,
      storageDriver: 'LOCAL',
    };
  }

  async resolveLocalMediaAsset(
    assetName: string,
  ): Promise<LocalMediaAssetDescriptor> {
    const trimmed = typeof assetName === 'string' ? assetName.trim() : '';
    if (!LOCAL_REWARD_MEDIA_ASSET_REGEX.test(trimmed)) {
      throw new BadRequestException({
        errorCode: 'INVALID_MEDIA_ASSET_NAME',
        message: 'Tên tệp media không hợp lệ.',
      });
    }

    const baseDir = this.getLocalMediaDir();
    const resolvedPath = resolve(baseDir, trimmed);
    const normalizedBase = baseDir.endsWith(sep) ? baseDir : `${baseDir}${sep}`;
    if (!resolvedPath.startsWith(normalizedBase)) {
      throw new BadRequestException({
        errorCode: 'INVALID_MEDIA_ASSET_NAME',
        message: 'Đường dẫn tệp media không hợp lệ.',
      });
    }

    try {
      const fileStat = await stat(resolvedPath);
      if (!fileStat.isFile()) {
        throw new NotFoundException({
          errorCode: 'MEDIA_ASSET_NOT_FOUND',
          message: 'Không tìm thấy tệp media yêu cầu.',
        });
      }
      const ext = extname(trimmed).toLowerCase();
      const contentType =
        CONTENT_TYPE_BY_EXTENSION[ext] ?? 'application/octet-stream';
      return {
        filePath: resolvedPath,
        contentType,
        sizeBytes: fileStat.size,
      };
    } catch (error: unknown) {
      if (error instanceof NotFoundException) {
        throw error;
      }
      throw new NotFoundException({
        errorCode: 'MEDIA_ASSET_NOT_FOUND',
        message: 'Không tìm thấy tệp media yêu cầu.',
      });
    }
  }

  async resolveLocalWithdrawalBillAsset(
    assetName: string,
  ): Promise<LocalMediaAssetDescriptor> {
    const trimmed = typeof assetName === 'string' ? assetName.trim() : '';
    if (!LOCAL_WITHDRAWAL_BILL_ASSET_REGEX.test(trimmed)) {
      throw new BadRequestException({
        errorCode: 'INVALID_MEDIA_ASSET_NAME',
        message: 'Tên tệp ảnh hóa đơn không hợp lệ.',
      });
    }

    const candidateDirs = [
      this.getLocalWithdrawalBillsDir(),
      this.getLocalMediaDir(),
    ];

    for (const baseDir of candidateDirs) {
      const resolvedPath = resolve(baseDir, trimmed);
      const normalizedBase = baseDir.endsWith(sep)
        ? baseDir
        : `${baseDir}${sep}`;
      if (!resolvedPath.startsWith(normalizedBase)) {
        continue;
      }
      try {
        const fileStat = await stat(resolvedPath);
        if (fileStat.isFile()) {
          const ext = extname(trimmed).toLowerCase();
          const contentType =
            CONTENT_TYPE_BY_EXTENSION[ext] ?? 'application/octet-stream';
          return {
            filePath: resolvedPath,
            contentType,
            sizeBytes: fileStat.size,
          };
        }
      } catch {
        // Kiểm tra thư mục kế tiếp (tương thích ngược các tệp cũ trước khi tách thư mục riêng)
      }
    }

    throw new NotFoundException({
      errorCode: 'MEDIA_ASSET_NOT_FOUND',
      message: 'Không tìm thấy tệp ảnh hóa đơn yêu cầu.',
    });
  }

  async destroyVideo(cloudinaryPublicId: string): Promise<boolean> {
    const trimmedId = cloudinaryPublicId.trim();
    if (!trimmedId) {
      return false;
    }

    if (trimmedId.startsWith('local-bill:')) {
      const assetName = trimmedId.slice('local-bill:'.length).trim();
      if (!LOCAL_WITHDRAWAL_BILL_ASSET_REGEX.test(assetName)) {
        return false;
      }
      const baseDir = this.getLocalWithdrawalBillsDir();
      const targetPath = resolve(baseDir, assetName);
      const normalizedBase = baseDir.endsWith(sep)
        ? baseDir
        : `${baseDir}${sep}`;
      if (!targetPath.startsWith(normalizedBase)) {
        return false;
      }
      try {
        await unlink(targetPath);
        return true;
      } catch {
        return false;
      }
    }

    if (trimmedId.startsWith('local:')) {
      const assetName = trimmedId.slice('local:'.length).trim();
      if (
        !LOCAL_REWARD_MEDIA_ASSET_REGEX.test(assetName) &&
        !LOCAL_WITHDRAWAL_BILL_ASSET_REGEX.test(assetName)
      ) {
        return false;
      }
      const baseDir = LOCAL_WITHDRAWAL_BILL_ASSET_REGEX.test(assetName)
        ? this.getLocalWithdrawalBillsDir()
        : this.getLocalMediaDir();
      const targetPath = resolve(baseDir, assetName);
      const normalizedBase = baseDir.endsWith(sep)
        ? baseDir
        : `${baseDir}${sep}`;
      if (!targetPath.startsWith(normalizedBase)) {
        return false;
      }
      try {
        await unlink(targetPath);
        return true;
      } catch {
        return false;
      }
    }

    const cfg = this.configService.get('cloudinary', { infer: true });
    if (!cfg?.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      return false;
    }

    const invalidate = 'true';
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = this.signParams(
      { invalidate, public_id: trimmedId, timestamp },
      cfg.apiSecret,
    );

    const formData = new FormData();
    formData.append('public_id', trimmedId);
    formData.append('api_key', cfg.apiKey);
    formData.append('timestamp', timestamp);
    formData.append('invalidate', invalidate);
    formData.append('resource_type', 'video');
    formData.append('signature', signature);

    const destroyUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/video/destroy`;
    try {
      const response = await this.transport.postMultipart({
        url: destroyUrl,
        formData,
        timeoutMs: cfg.timeoutMs ?? DEFAULT_CLOUDINARY_TIMEOUT_MS,
      });
      return response.status >= 200 && response.status < 300;
    } catch (error: unknown) {
      this.logger.warn(
        `Không thể xoá tài nguyên Cloudinary publicId=${trimmedId}: ${error instanceof Error ? error.message : 'unknown'}`,
      );
      return false;
    }
  }

  private isLocalFallbackAllowed(): boolean {
    const explicit =
      process.env.CLOUDINARY_LOCAL_FALLBACK?.trim().toLowerCase();
    if (explicit === 'false') {
      return false;
    }
    if (explicit === 'true') {
      return true;
    }
    const isProduction =
      this.configService.get('app', { infer: true })?.isProduction ??
      process.env.NODE_ENV === 'production';
    return !isProduction;
  }

  private getLocalMediaDir(): string {
    const configured = process.env.BILLING_LOCAL_MEDIA_DIR?.trim();
    if (configured && configured.length > 0) {
      return resolve(configured);
    }
    return resolve(process.cwd(), 'uploads', 'reward-videos');
  }

  private getLocalWithdrawalBillsDir(): string {
    const configured = process.env.BILLING_LOCAL_WITHDRAWAL_BILLS_DIR?.trim();
    if (configured && configured.length > 0) {
      return resolve(configured);
    }
    return resolve(this.getLocalMediaDir(), '..', 'withdrawal-bills');
  }

  private getPublicMediaBaseUrl(): string {
    const configured = process.env.BILLING_PUBLIC_MEDIA_BASE_URL?.trim();
    if (configured && configured.length > 0) {
      return configured.replace(/\/+$/, '');
    }
    const gatewayPort = process.env.GATEWAY_PORT?.trim() || '8080';
    return `http://localhost:${gatewayPort}`;
  }

  private async saveLocalVideoFallback(
    file: UploadedMultipartVideoFile,
    mimeType: string,
    actualBytes: number,
  ): Promise<CloudinaryVideoUploadResult> {
    const baseDir = this.getLocalMediaDir();
    await mkdir(baseDir, { recursive: true });

    const format = VIDEO_EXTENSION_BY_MIME[mimeType] ?? 'mp4';
    const token = randomUUID().replace(/-/g, '');
    const videoFilename = `rv_vid_${token}.${format}`;
    const thumbFilename = `rv_thumb_${token}.svg`;

    await writeFile(resolve(baseDir, videoFilename), file.buffer);
    const defaultSvg = this.buildDefaultPosterSvg();
    await writeFile(resolve(baseDir, thumbFilename), defaultSvg, 'utf8');

    const baseUrl = this.getPublicMediaBaseUrl();
    const durationSeconds = this.extractMp4DurationSeconds(file.buffer) ?? 15;
    const dimensions = this.extractMp4Dimensions(file.buffer);

    return {
      videoUrl: `${baseUrl}/api/v1/videos/media/${videoFilename}`,
      thumbnailUrl: `${baseUrl}/api/v1/videos/media/${thumbFilename}`,
      cloudinaryPublicId: `local:${videoFilename}`,
      durationSeconds,
      aspectRatio: this.deriveAspectRatio(
        dimensions?.width ?? 0,
        dimensions?.height ?? 0,
      ),
      width: dimensions?.width ?? null,
      height: dimensions?.height ?? null,
      bytes: actualBytes,
      format,
      storageDriver: 'LOCAL',
    };
  }

  private async saveLocalThumbnailFallback(
    file: UploadedMultipartVideoFile,
    mimeType: string,
    actualBytes: number,
  ): Promise<CloudinaryThumbnailUploadResult> {
    const baseDir = this.getLocalMediaDir();
    await mkdir(baseDir, { recursive: true });

    const format = IMAGE_EXTENSION_BY_MIME[mimeType] ?? 'jpg';
    const token = randomUUID().replace(/-/g, '');
    const thumbFilename = `rv_thumb_${token}.${format}`;

    await writeFile(resolve(baseDir, thumbFilename), file.buffer);

    const baseUrl = this.getPublicMediaBaseUrl();
    return {
      thumbnailUrl: `${baseUrl}/api/v1/videos/media/${thumbFilename}`,
      cloudinaryPublicId: `local:${thumbFilename}`,
      bytes: actualBytes,
      format,
      storageDriver: 'LOCAL',
    };
  }

  private buildDefaultPosterSvg(): string {
    return [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 1280" width="720" height="1280">',
      '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
      '<stop offset="0%" stop-color="#0E7C6B"/><stop offset="100%" stop-color="#1C1F26"/>',
      '</linearGradient></defs>',
      '<rect width="720" height="1280" fill="url(#bg)"/>',
      '<circle cx="360" cy="640" r="88" fill="#FFFFFF" fill-opacity="0.18"/>',
      '<polygon points="334,592 334,688 416,640" fill="#FFFFFF"/>',
      '</svg>',
    ].join('');
  }

  /**
   * Đọc thời lượng thực (giây) trực tiếp từ box `mvhd` của tệp MP4 / MOV mà không cần phụ thuộc nhị phân ngoài.
   */
  extractMp4DurationSeconds(buffer: Buffer): number | null {
    const mvhdTag = Buffer.from('mvhd', 'ascii');
    let searchOffset = 0;

    while (searchOffset >= 0 && searchOffset + 24 <= buffer.length) {
      const idx = buffer.indexOf(mvhdTag, searchOffset);
      if (idx < 4 || idx + 24 > buffer.length) {
        return null;
      }

      const version = buffer.readUInt8(idx + 4);
      if (version === 0 && idx + 24 <= buffer.length) {
        const timescale = buffer.readUInt32BE(idx + 16);
        const duration = buffer.readUInt32BE(idx + 20);
        if (timescale > 0 && duration > 0) {
          const seconds = duration / timescale;
          if (seconds >= 0.5 && seconds <= 3600) {
            return Math.max(1, Math.round(seconds));
          }
        }
      } else if (version === 1 && idx + 36 <= buffer.length) {
        const timescale = buffer.readUInt32BE(idx + 24);
        const duration = Number(buffer.readBigUInt64BE(idx + 28));
        if (timescale > 0 && duration > 0) {
          const seconds = duration / timescale;
          if (seconds >= 0.5 && seconds <= 3600) {
            return Math.max(1, Math.round(seconds));
          }
        }
      }

      searchOffset = idx + 4;
    }

    return null;
  }

  private deriveThumbnailUrl(secureVideoUrl: string): string {
    const uploadMarker = '/video/upload/';
    const markerIdx = secureVideoUrl.indexOf(uploadMarker);
    const withFrameTransform =
      markerIdx >= 0
        ? `${secureVideoUrl.slice(0, markerIdx + uploadMarker.length)}so_0/${secureVideoUrl.slice(markerIdx + uploadMarker.length)}`
        : secureVideoUrl;

    if (/\.[a-zA-Z0-9]{2,5}$/.test(withFrameTransform)) {
      return withFrameTransform.replace(/\.[a-zA-Z0-9]{2,5}$/, '.jpg');
    }
    return `${withFrameTransform}.jpg`;
  }

  /**
   * Suy ra tỉ lệ khung hình thực tế của video gốc (rút gọn theo ƯCLN, làm tròn về tỉ lệ phổ biến gần nhất trong sai số 2%).
   */
  deriveAspectRatio(width: number, height: number): string {
    if (!(width > 0 && height > 0)) {
      return '9:16';
    }
    const ratio = width / height;
    const commonRatios: Array<[number, number]> = [
      [9, 16],
      [3, 4],
      [4, 5],
      [2, 3],
      [1, 1],
      [9, 18],
      [9, 20],
      [16, 9],
      [4, 3],
      [3, 2],
      [5, 4],
    ];
    for (const [w, h] of commonRatios) {
      if (Math.abs(ratio - w / h) / (w / h) <= 0.02) {
        return `${w}:${h}`;
      }
    }
    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const roundedW = Math.round(width);
    const roundedH = Math.round(height);
    const divisor = gcd(roundedW, roundedH);
    const reducedW = roundedW / divisor;
    const reducedH = roundedH / divisor;
    if (reducedW <= 9999 && reducedH <= 9999) {
      return `${reducedW}:${reducedH}`;
    }
    const approxW = Math.max(1, Math.round(ratio * 1000));
    const approxDivisor = gcd(approxW, 1000);
    return `${approxW / approxDivisor}:${1000 / approxDivisor}`;
  }

  /**
   * Video nhận xu hiển thị trên feed dọc: bắt buộc khung hình dọc hoặc vuông (chiều rộng <= chiều cao).
   */
  assertVerticalDimensions(width: number, height: number): void {
    if (width > 0 && height > 0 && width > height) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_VIDEO_ASPECT_RATIO',
        message: `Video có khung hình ngang ${width}x${height} (${this.deriveAspectRatio(width, height)}); vui lòng tải lên video dọc (chiều rộng <= chiều cao).`,
        width,
        height,
        aspectRatio: this.deriveAspectRatio(width, height),
      });
    }
  }

  /**
   * Đọc kích thước hiển thị (width x height) của track video từ box `tkhd` trong tệp MP4 / MOV,
   * có xét ma trận xoay 90°/270° (video quay dọc trên điện thoại thường lưu khung ngang kèm góc xoay).
   */
  extractMp4Dimensions(
    buffer: Buffer,
  ): { width: number; height: number } | null {
    const tkhdTag = Buffer.from('tkhd', 'ascii');
    let searchOffset = 0;

    while (searchOffset >= 0 && searchOffset + 8 <= buffer.length) {
      const idx = buffer.indexOf(tkhdTag, searchOffset);
      if (idx < 4) {
        return null;
      }
      const version = buffer.readUInt8(idx + 4);
      const matrixOffset = version === 1 ? idx + 56 : idx + 44;
      const widthOffset = version === 1 ? idx + 92 : idx + 80;
      if (widthOffset + 8 > buffer.length) {
        return null;
      }
      const width = buffer.readUInt32BE(widthOffset) / 65536;
      const height = buffer.readUInt32BE(widthOffset + 4) / 65536;
      if (width >= 1 && height >= 1 && width <= 16384 && height <= 16384) {
        const a = buffer.readInt32BE(matrixOffset);
        const b = buffer.readInt32BE(matrixOffset + 4);
        const rotated90 = a === 0 && Math.abs(b) === 65536;
        const roundedW = Math.round(width);
        const roundedH = Math.round(height);
        return rotated90
          ? { width: roundedH, height: roundedW }
          : { width: roundedW, height: roundedH };
      }
      searchOffset = idx + 4;
    }
    return null;
  }

  private parseJsonRecord(bodyText: string): Record<string, unknown> | null {
    try {
      const parsed: unknown = JSON.parse(bodyText);
      return typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
}
