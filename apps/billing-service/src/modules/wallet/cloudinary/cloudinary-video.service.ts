import { createHash } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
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
  bytes: number;
  format: string;
}

const ALLOWED_VIDEO_MIME_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
]);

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

    if (!cfg?.cloudName || !cfg.apiKey || !cfg.apiSecret) {
      throw new ServiceUnavailableException({
        errorCode: 'CLOUDINARY_NOT_CONFIGURED',
        message:
          'Chưa cấu hình CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET cho dịch vụ upload video.',
      });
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
        : 15;
    const width = Number(parsed.width ?? 0);
    const height = Number(parsed.height ?? 0);
    const aspectRatio = this.deriveAspectRatio(width, height);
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
      bytes,
      format,
    };
  }

  async destroyVideo(cloudinaryPublicId: string): Promise<boolean> {
    const trimmedId = cloudinaryPublicId.trim();
    if (!trimmedId) {
      return false;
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

  private deriveAspectRatio(width: number, height: number): string {
    if (width > 0 && height > 0) {
      if (height >= width) {
        return '9:16';
      }
      const gcd = (a: number, b: number): number =>
        b === 0 ? a : gcd(b, a % b);
      const divisor = gcd(Math.round(width), Math.round(height));
      return `${Math.round(width / divisor)}:${Math.round(height / divisor)}`;
    }
    return '9:16';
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
