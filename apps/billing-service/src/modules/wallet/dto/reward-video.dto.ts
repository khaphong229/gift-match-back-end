import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  Allow,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export const REWARD_VIDEO_STATUSES = [
  'DRAFT',
  'PUBLISHED',
  'PAUSED',
  'UNPUBLISHED',
  'ARCHIVED',
] as const;

export type RewardVideoStatus = (typeof REWARD_VIDEO_STATUSES)[number];

export const DEFAULT_REWARD_VIDEO_ALLOWED_HOSTS =
  'cdn.giftmatch.vn,media.giftmatch.vn,storage.googleapis.com,res.cloudinary.com,d1.awsstatic.com';

const IPV4_LITERAL_REGEX = /^\d{1,3}(\.\d{1,3}){3}$/;

export const LOCAL_REWARD_MEDIA_PATH_REGEX =
  /^\/api\/v1\/videos\/media\/rv_(?:vid|thumb)_[a-zA-Z0-9_-]{6,80}\.(?:mp4|webm|mov|jpg|jpeg|png|webp|svg)$/;

function isLocalFallbackMediaUrlAllowed(): boolean {
  const explicit = process.env.CLOUDINARY_LOCAL_FALLBACK?.trim().toLowerCase();
  if (explicit === 'false') {
    return false;
  }
  if (explicit === 'true') {
    return true;
  }
  return process.env.NODE_ENV !== 'production';
}

export function validateSafeMediaUrl(
  rawUrl: string,
  fieldName: 'videoUrl' | 'thumbnailUrl',
  allowedHostsCsv?: string,
): string {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed || trimmed.length > 1024) {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} không hợp lệ hoặc vượt quá độ dài cho phép.`,
      fieldName,
    });
  }

  if (
    isLocalFallbackMediaUrlAllowed() &&
    LOCAL_REWARD_MEDIA_PATH_REGEX.test(trimmed)
  ) {
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} không phải URL hợp lệ.`,
      fieldName,
    });
  }

  if (
    isLocalFallbackMediaUrlAllowed() &&
    (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash &&
    (parsed.hostname.toLowerCase() === 'localhost' ||
      parsed.hostname === '127.0.0.1') &&
    LOCAL_REWARD_MEDIA_PATH_REGEX.test(parsed.pathname)
  ) {
    return parsed.toString();
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} bắt buộc sử dụng giao thức HTTPS.`,
      fieldName,
      protocol: parsed.protocol,
    });
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} không được chứa thông tin xác thực nhúng trong URL.`,
      fieldName,
    });
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal' ||
    hostname.includes(':') ||
    hostname.startsWith('[') ||
    IPV4_LITERAL_REGEX.test(hostname)
  ) {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} trỏ tới host nội bộ hoặc địa chỉ IP không được phép.`,
      fieldName,
      hostname,
    });
  }

  const rawAllowlist =
    allowedHostsCsv && allowedHostsCsv.trim().length > 0
      ? allowedHostsCsv
      : DEFAULT_REWARD_VIDEO_ALLOWED_HOSTS;
  const allowedHosts = rawAllowlist
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host.length > 0);

  const isHostAllowed = allowedHosts.some(
    (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`),
  );
  if (!isHostAllowed) {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} không thuộc danh sách domain CDN được phép (${allowedHosts.join(', ')}).`,
      fieldName,
      hostname,
      allowedHosts,
    });
  }

  if (!parsed.pathname || parsed.pathname === '/') {
    throw new BadRequestException({
      errorCode: 'UNSAFE_MEDIA_URL',
      message: `${fieldName} phải trỏ tới đường dẫn tệp media cụ thể trên CDN.`,
      fieldName,
    });
  }

  return parsed.toString();
}

export class AdminListRewardVideosQueryDto {
  @ApiPropertyOptional({
    example: 1,
    default: 1,
    minimum: 1,
    description: 'Trang hiện tại (bắt đầu từ 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    minimum: 1,
    maximum: 50,
    description: 'Số lượng bản ghi mỗi trang (tối đa 50)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  @ApiPropertyOptional({
    enum: REWARD_VIDEO_STATUSES,
    example: 'PUBLISHED',
    description: 'Lọc theo trạng thái video thưởng',
  })
  @IsOptional()
  @IsIn(REWARD_VIDEO_STATUSES)
  status?: RewardVideoStatus;

  @ApiPropertyOptional({
    example: 'quà sinh nhật',
    maxLength: 120,
    description: 'Từ khóa tìm kiếm theo tiêu đề video',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class CreateRewardVideoDto {
  @ApiProperty({
    example: 'Gợi ý quà tặng sinh nhật tinh tế',
    maxLength: 180,
    description: 'Tiêu đề video nhận thưởng',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(180)
  title!: string;

  @ApiPropertyOptional({
    example: 'Video ngắn 9:16 giới thiệu bộ sưu tập quà tặng công nghệ.',
    maxLength: 2000,
    description: 'Mô tả ngắn của video',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({
    example: 'https://cdn.giftmatch.vn/videos/gift-guide-01.mp4',
    maxLength: 1024,
    description: 'URL HTTPS của video trên CDN thuộc allowlist',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  videoUrl!: string;

  @ApiProperty({
    example: 'https://cdn.giftmatch.vn/thumbnails/gift-guide-01.jpg',
    maxLength: 1024,
    description: 'URL HTTPS của ảnh thumbnail trên CDN thuộc allowlist',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  thumbnailUrl!: string;

  @ApiProperty({
    example: 30,
    minimum: 1,
    maximum: 3600,
    description: 'Thời lượng video tính bằng giây (> 0)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3600)
  durationSeconds!: number;

  @ApiPropertyOptional({
    example: '9:16',
    default: '9:16',
    description:
      'Tỷ lệ khung hình W:H tự nhận diện từ video gốc (chỉ video dọc/vuông, W <= H)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  aspectRatio?: string;

  @ApiPropertyOptional({
    example: 1,
    default: 0,
    minimum: 0,
    maximum: 100000,
    description: 'Thứ tự hiển thị ưu tiên',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  displayOrder?: number;

  @ApiPropertyOptional({
    enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED'],
    default: 'DRAFT',
    example: 'PUBLISHED',
    description: 'Trạng thái khởi tạo của video',
  })
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED', 'PAUSED', 'UNPUBLISHED'])
  status?: 'DRAFT' | 'PUBLISHED' | 'PAUSED' | 'UNPUBLISHED';

  @ApiPropertyOptional({
    example: 15,
    minimum: 1,
    maximum: 100000,
    nullable: true,
    description:
      'Số Gift Coin nhận được riêng cho video này khi xem hết 100% thời lượng (nếu bỏ trống sẽ fallback về coinPerView)',
  })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  rewardCoin?: number | null;

  @ApiPropertyOptional({
    example: 'giftmatch/reward-videos/vid_01',
    maxLength: 255,
    nullable: true,
    description:
      'Cloudinary public_id của video đã tải lên để hỗ trợ xóa tài nguyên khi chưa phát sinh phiên xem',
  })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(255)
  cloudinaryPublicId?: string | null;
}

export class UpdateRewardVideoDto {
  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    description: 'Phiên bản hiện tại của bản ghi để kiểm tra optimistic lock',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({
    example: 'Gợi ý quà tặng sinh nhật cao cấp (Cập nhật)',
    maxLength: 180,
    description: 'Tiêu đề mới của video',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(180)
  title?: string;

  @ApiPropertyOptional({
    example: 'Mô tả cập nhật cho video.',
    maxLength: 2000,
    description: 'Mô tả mới của video',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.giftmatch.vn/videos/gift-guide-01-v2.mp4',
    maxLength: 1024,
    description: 'URL HTTPS mới của video trên CDN allowlist',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  videoUrl?: string;

  @ApiPropertyOptional({
    example: 'https://cdn.giftmatch.vn/thumbnails/gift-guide-01-v2.jpg',
    maxLength: 1024,
    description: 'URL HTTPS mới của ảnh thumbnail trên CDN allowlist',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  thumbnailUrl?: string;

  @ApiPropertyOptional({
    example: 45,
    minimum: 1,
    maximum: 3600,
    description: 'Thời lượng video tính bằng giây (> 0)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3600)
  durationSeconds?: number;

  @ApiPropertyOptional({
    example: '9:16',
    description:
      'Tỷ lệ khung hình W:H tự nhận diện từ video gốc (chỉ video dọc/vuông, W <= H)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  aspectRatio?: string;

  @ApiPropertyOptional({
    example: 2,
    minimum: 0,
    maximum: 100000,
    description: 'Thứ tự hiển thị ưu tiên',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100000)
  displayOrder?: number;

  @ApiPropertyOptional({
    enum: REWARD_VIDEO_STATUSES,
    example: 'PAUSED',
    description:
      'Trạng thái mới của video (DRAFT | PUBLISHED | PAUSED | UNPUBLISHED | ARCHIVED)',
  })
  @IsOptional()
  @IsIn(REWARD_VIDEO_STATUSES)
  status?: RewardVideoStatus;

  @ApiPropertyOptional({
    example: 20,
    minimum: 1,
    maximum: 100000,
    nullable: true,
    description:
      'Số Gift Coin nhận được riêng cho video này khi xem hết 100% thời lượng (truyền null để quay về mặc định coinPerView)',
  })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  rewardCoin?: number | null;

  @ApiPropertyOptional({
    example: 'giftmatch/reward-videos/vid_01_v2',
    maxLength: 255,
    nullable: true,
    description: 'Cloudinary public_id mới của video',
  })
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null)
  @IsString()
  @MaxLength(255)
  cloudinaryPublicId?: string | null;

  @ApiPropertyOptional({
    example: 'Tạm dừng chiến dịch video để cập nhật nội dung',
    maxLength: 255,
    description: 'Lý do thay đổi phục vụ kiểm toán',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  changeReason?: string;
}

export class RewardVideoItemDto {
  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({ example: 'Gợi ý quà tặng sinh nhật tinh tế' })
  title!: string;

  @ApiPropertyOptional({
    example: 'Video ngắn 9:16 giới thiệu bộ sưu tập quà tặng.',
    nullable: true,
  })
  description!: string | null;

  @ApiProperty({
    example: 'https://cdn.giftmatch.vn/videos/gift-guide-01.mp4',
  })
  videoUrl!: string;

  @ApiProperty({
    example: 'https://cdn.giftmatch.vn/thumbnails/gift-guide-01.jpg',
  })
  thumbnailUrl!: string;

  @ApiProperty({ example: 30 })
  durationSeconds!: number;

  @ApiProperty({ example: '9:16' })
  aspectRatio!: string;

  @ApiProperty({ example: 0 })
  displayOrder!: number;

  @ApiPropertyOptional({
    example: 15,
    nullable: true,
    description:
      'Số xu riêng cho video này (null nếu dùng cấu hình mặc định coinPerView)',
  })
  rewardCoin?: number | null;

  @ApiPropertyOptional({
    example: 'giftmatch/reward-videos/vid_01',
    nullable: true,
  })
  cloudinaryPublicId?: string | null;

  @ApiProperty({ enum: REWARD_VIDEO_STATUSES, example: 'PUBLISHED' })
  status!: RewardVideoStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiPropertyOptional({ example: 1, nullable: true })
  createdByAdminId!: number | null;

  @ApiPropertyOptional({ example: 1, nullable: true })
  updatedByAdminId!: number | null;

  @ApiPropertyOptional({ example: '2026-04-20T09:00:00.000Z', nullable: true })
  publishedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  pausedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  unpublishedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  deletedAt?: string | null;

  @ApiPropertyOptional({
    example: true,
    description:
      'Xác nhận các phiên xem đã khởi tạo trước đó vẫn giữ nguyên reward snapshot khi pause/unpublish',
  })
  activeSessionsPreserved?: boolean;

  @ApiPropertyOptional({
    example: 0,
    description:
      'Số phiên xem đã khởi tạo giữ nguyên reward_snapshot độc lập với thay đổi trạng thái video',
  })
  preservedSessionCount?: number;

  @ApiProperty({ example: '2026-04-20T08:30:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  updatedAt!: string;
}

export class UploadRewardVideoResponseDto {
  @ApiProperty({
    example:
      'https://res.cloudinary.com/demo/video/upload/v1713600000/giftmatch/reward-videos/vid_01.mp4',
  })
  videoUrl!: string;

  @ApiProperty({
    example:
      'https://res.cloudinary.com/demo/video/upload/so_0/v1713600000/giftmatch/reward-videos/vid_01.jpg',
  })
  thumbnailUrl!: string;

  @ApiProperty({ example: 'giftmatch/reward-videos/vid_01' })
  cloudinaryPublicId!: string;

  @ApiProperty({
    example: 30,
    description: 'Độ dài video gốc (giây) đọc tự động từ tệp tải lên',
  })
  durationSeconds!: number;

  @ApiProperty({
    example: '9:16',
    description:
      'Tỉ lệ khung hình thực tế của video gốc (tự động suy ra từ kích thước khung hình, đã xét góc xoay)',
  })
  aspectRatio!: string;

  @ApiPropertyOptional({ example: 1080, nullable: true })
  width!: number | null;

  @ApiPropertyOptional({ example: 1920, nullable: true })
  height!: number | null;

  @ApiProperty({ example: 2450120 })
  bytes!: number;

  @ApiProperty({ example: 'mp4' })
  format!: string;

  @ApiPropertyOptional({
    enum: ['CLOUDINARY', 'LOCAL'],
    example: 'CLOUDINARY',
    description: 'Kho lưu trữ thực tế (Cloudinary hoặc Local fallback)',
  })
  storageDriver?: 'CLOUDINARY' | 'LOCAL';
}

export class UploadRewardThumbnailResponseDto {
  @ApiProperty({
    example:
      'https://res.cloudinary.com/demo/image/upload/v1713600000/giftmatch/reward-videos/thumbnails/thumb_01.jpg',
  })
  thumbnailUrl!: string;

  @ApiProperty({ example: 'giftmatch/reward-videos/thumbnails/thumb_01' })
  cloudinaryPublicId!: string;

  @ApiProperty({ example: 128450 })
  bytes!: number;

  @ApiProperty({ example: 'jpg' })
  format!: string;

  @ApiProperty({
    enum: ['CLOUDINARY', 'LOCAL'],
    example: 'CLOUDINARY',
  })
  storageDriver!: 'CLOUDINARY' | 'LOCAL';
}

export class DeleteRewardVideoResponseDto {
  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({
    enum: ['HARD_DELETED', 'SOFT_DELETED'],
    example: 'SOFT_DELETED',
  })
  deletionMode!: 'HARD_DELETED' | 'SOFT_DELETED';

  @ApiProperty({ example: 3 })
  sessionCount!: number;

  @ApiProperty({ example: false })
  cloudinaryDestroyed!: boolean;

  @ApiPropertyOptional({ example: '2026-04-20T11:00:00.000Z', nullable: true })
  deletedAt!: string | null;
}

export class RewardVideoPaginationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({ example: false })
  hasNext!: boolean;

  @ApiProperty({ example: false })
  hasPrev!: boolean;
}

export class AdminRewardVideoListResponseDto {
  @ApiProperty({ type: [RewardVideoItemDto] })
  items!: RewardVideoItemDto[];

  @ApiProperty({ type: RewardVideoPaginationMetaDto })
  meta!: RewardVideoPaginationMetaDto;
}

export class PutVideoRewardSettingsDto {
  @ApiPropertyOptional({
    example: 1,
    minimum: 1,
    description:
      'Phiên bản cấu hình đang ACTIVE hiện tại để kiểm tra optimistic lock',
  })
  @IsOptional()
  @Allow()
  expectedVersion?: number;

  @ApiProperty({
    example: true,
    description:
      'Bật hoặc tắt chương trình xem video nhận thưởng (mặc định production fail-closed)',
  })
  @IsBoolean()
  enabled!: boolean;

  @ApiPropertyOptional({
    example: 15,
    minimum: 1,
    maximum: 10000,
    deprecated: true,
    description:
      '[Ngưng sử dụng] Số xu mỗi lượt nay lấy theo rewardCoin riêng của từng video; chỉ lưu lại để tương thích ngược',
  })
  @IsOptional()
  @Allow()
  coinPerView?: number;

  @ApiPropertyOptional({
    example: 15,
    minimum: 1,
    maximum: 3600,
    deprecated: true,
    description:
      '[Ngưng sử dụng] Thời lượng bắt buộc xem nay lấy theo độ dài video gốc (durationSeconds); chỉ lưu lại để tương thích ngược',
  })
  @IsOptional()
  @Allow()
  minWatchSeconds?: number;

  @ApiPropertyOptional({
    example: 60,
    minimum: 1,
    maximum: 100000,
    deprecated: true,
    description:
      '[Ngưng sử dụng] Không còn trần xu/ngày; hạn mức ngày chỉ tính theo maxViewsPerDay',
  })
  @IsOptional()
  @Allow()
  maxCoinPerDay?: number;

  @ApiPropertyOptional({
    example: 5,
    minimum: 1,
    maximum: 1000,
    nullable: true,
    description:
      'Số lượt xem video nhận xu miễn phí tối đa mỗi ngày của mỗi người dùng (1..1000; bỏ trống/null = giữ nguyên giá trị hiện tại, mặc định 5). Hết lượt miễn phí vẫn xem được video nhưng không cộng xu, nghiêm cấm mua lượt bằng xu',
  })
  @IsOptional()
  @Allow()
  maxViewsPerDay?: number | null;

  @ApiProperty({
    example: false,
    description:
      'Cho phép nhận thưởng lặp lại trên cùng một video trong cùng ngày hay không',
  })
  @IsBoolean()
  repeatRewardAllowed!: boolean;

  @ApiPropertyOptional({
    example: '2026-04-20T10:00:00.000Z',
    description: 'Thời điểm hiệu lực của phiên bản cấu hình mới (ISO-8601)',
  })
  @IsOptional()
  @Allow()
  effectiveAt?: string;

  @ApiPropertyOptional({
    example: 'Điều chỉnh hạn mức Coin xem video chiến dịch tháng 4',
    maxLength: 255,
    description: 'Lý do thay đổi cấu hình phục vụ kiểm toán',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  changeReason?: string;
}

export class VideoRewardSettingsVersionDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ enum: ['ACTIVE', 'ARCHIVED'], example: 'ACTIVE' })
  status!: 'ACTIVE' | 'ARCHIVED';

  @ApiProperty({ example: false })
  enabled!: boolean;

  @ApiProperty({ example: 10 })
  coinPerView!: number;

  @ApiProperty({ example: 15 })
  minWatchSeconds!: number;

  @ApiProperty({ example: 50 })
  maxCoinPerDay!: number;

  @ApiPropertyOptional({ example: 5, nullable: true })
  maxViewsPerDay?: number | null;

  @ApiProperty({ example: false })
  repeatRewardAllowed!: boolean;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  effectiveAt!: string;

  @ApiPropertyOptional({ example: 1, nullable: true })
  updatedByAdminId!: number | null;

  @ApiPropertyOptional({
    example: 'Cập nhật hạn mức thưởng video',
    nullable: true,
  })
  changeReason!: string | null;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  updatedAt!: string;
}

export class VideoRewardSettingsResponseDto {
  @ApiProperty({ type: VideoRewardSettingsVersionDto })
  activeSettings!: VideoRewardSettingsVersionDto;

  @ApiProperty({ type: [VideoRewardSettingsVersionDto] })
  history!: VideoRewardSettingsVersionDto[];
}

export class GetVideoFeedQueryDto {
  @ApiPropertyOptional({
    example: 'MA==',
    maxLength: 128,
    description: 'Cursor phân trang tuần tự (opaque cursor trả từ nextCursor)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  cursor?: string;

  @ApiPropertyOptional({
    example: 10,
    default: 10,
    minimum: 1,
    maximum: 30,
    description: 'Số lượng video mỗi trang (1..30)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number = 10;
}

export class VideoFeedSettingsSnapshotDto {
  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ example: 10 })
  coinPerView!: number;

  @ApiProperty({ example: 15 })
  minWatchSeconds!: number;

  @ApiProperty({ example: 50 })
  maxCoinPerDay!: number;

  @ApiPropertyOptional({ example: 5, nullable: true })
  maxViewsPerDay?: number | null;

  @ApiProperty({ example: true })
  repeatRewardAllowed!: boolean;
}

export class VideoFeedItemDto {
  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({ example: 'Gợi ý quà tặng sinh nhật tinh tế' })
  title!: string;

  @ApiPropertyOptional({
    example: 'Video ngắn 9:16 giới thiệu bộ sưu tập quà tặng.',
    nullable: true,
  })
  description!: string | null;

  @ApiProperty({
    example: 'https://cdn.giftmatch.vn/videos/gift-guide-01.mp4',
  })
  videoUrl!: string;

  @ApiProperty({
    example: 'https://cdn.giftmatch.vn/thumbnails/gift-guide-01.jpg',
  })
  thumbnailUrl!: string;

  @ApiProperty({ example: 30 })
  durationSeconds!: number;

  @ApiProperty({ example: '9:16' })
  aspectRatio!: string;

  @ApiProperty({ example: 1 })
  displayOrder!: number;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ example: 10 })
  coinReward!: number;

  @ApiProperty({ example: 30 })
  minWatchSeconds!: number;

  @ApiProperty({
    example: false,
    description:
      'Người dùng đã nhận thưởng trọn đời cho video này hay chưa (1 video chỉ nhận xu 1 lần duy nhất trọn đời)',
  })
  alreadyRewarded!: boolean;

  @ApiPropertyOptional({ example: '2026-04-20T09:00:00.000Z', nullable: true })
  publishedAt!: string | null;
}

export class VideoFeedResponseDto {
  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ type: VideoFeedSettingsSnapshotDto })
  settings!: VideoFeedSettingsSnapshotDto;

  @ApiProperty({ type: [VideoFeedItemDto] })
  items!: VideoFeedItemDto[];

  @ApiPropertyOptional({ example: 'MTA=', nullable: true })
  nextCursor!: string | null;

  @ApiProperty({ example: false })
  hasMore!: boolean;
}

export class StartVideoViewSessionDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @Allow()
  coinReward?: unknown;

  @Allow()
  coinsRewarded?: unknown;

  @Allow()
  watchedSeconds?: unknown;

  @Allow()
  startedAt?: unknown;

  @Allow()
  completedAt?: unknown;

  @Allow()
  watchDate?: unknown;

  @Allow()
  isRewarded?: unknown;

  @Allow()
  settingsVersion?: unknown;

  @Allow()
  videoVersion?: unknown;

  @Allow()
  rewardSnapshot?: unknown;

  @Allow()
  forceReward?: unknown;
}

export class VideoSessionRewardSnapshotDto {
  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({ example: 1 })
  videoVersion!: number;

  @ApiProperty({ example: 30 })
  durationSeconds!: number;

  @ApiProperty({ example: '9:16' })
  aspectRatio!: string;

  @ApiProperty({ example: 1 })
  settingsVersion!: number;

  @ApiProperty({ example: 10 })
  coinReward!: number;

  @ApiProperty({ example: 15 })
  minWatchSeconds!: number;

  @ApiProperty({ example: 50 })
  maxCoinPerDay!: number;

  @ApiPropertyOptional({ example: 5, nullable: true })
  maxViewsPerDay?: number | null;

  @ApiProperty({ example: true })
  repeatRewardAllowed!: boolean;
}

export class StartVideoViewSessionResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  sessionId!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({ example: '2026-04-20' })
  watchDate!: string;

  @ApiProperty({ example: 'STARTED' })
  status!: 'STARTED';

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  startedAt!: string;

  @ApiProperty({ example: '2026-04-20T10:00:00.000Z' })
  expiresAt!: string;

  @ApiProperty({ example: 0 })
  watchedSeconds!: number;

  @ApiProperty({ type: VideoSessionRewardSnapshotDto })
  rewardSnapshot!: VideoSessionRewardSnapshotDto;
}

export class VideoViewHeartbeatDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: 5,
    minimum: 0,
    maximum: 3600,
    description:
      'Số giây người dùng đã xem theo tín hiệu player (server kiểm chứng thời gian thực và chống nhảy cóc)',
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3600)
  watchedSecond!: number;

  @ApiProperty({
    example: true,
    description: 'Trạng thái player đang phát (playing=true) hay tạm dừng',
  })
  @IsBoolean()
  playing!: boolean;

  @ApiProperty({
    example: true,
    description:
      'Trạng thái hiển thị trên màn hình (visible=true) hay chạy nền (background)',
  })
  @IsBoolean()
  visible!: boolean;

  @Allow()
  startedAt?: unknown;

  @Allow()
  serverTimestamp?: unknown;

  @Allow()
  lastHeartbeatAt?: unknown;

  @Allow()
  coinsRewarded?: unknown;

  @Allow()
  isRewarded?: unknown;

  @Allow()
  forceComplete?: unknown;
}

export class VideoViewHeartbeatResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  sessionId!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({ example: 'STARTED' })
  status!: string;

  @ApiProperty({ example: 5 })
  watchedSeconds!: number;

  @ApiProperty({ example: 15 })
  minWatchSeconds!: number;

  @ApiProperty({ example: 5 })
  serverElapsedSeconds!: number;

  @ApiProperty({ example: true })
  playing!: boolean;

  @ApiProperty({ example: true })
  visible!: boolean;

  @ApiProperty({ example: true })
  progressAccepted!: boolean;

  @ApiProperty({ example: false })
  eligibleToClaim!: boolean;

  @ApiProperty({ example: '2026-04-20T09:00:05.000Z' })
  lastHeartbeatAt!: string;
}

export class ClaimVideoViewSessionDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @Allow()
  coinReward?: unknown;

  @Allow()
  coinsRewarded?: unknown;

  @Allow()
  watchedSeconds?: unknown;

  @Allow()
  startedAt?: unknown;

  @Allow()
  completedAt?: unknown;

  @Allow()
  forceReward?: unknown;

  @Allow()
  balanceAfter?: unknown;
}

export class ClaimVideoViewSessionResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  sessionId!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: '8b79f8ea-4b4e-4b32-89a3-6fb6f710b111' })
  videoId!: string;

  @ApiProperty({ example: '2026-04-20' })
  watchDate!: string;

  @ApiProperty({ example: 'COMPLETED' })
  status!: 'COMPLETED';

  @ApiProperty({ example: true })
  isRewarded!: boolean;

  @ApiProperty({ example: 10 })
  coinsEarned!: number;

  @ApiProperty({ example: 10 })
  earnedToday!: number;

  @ApiProperty({
    example: 5,
    description:
      'Số lượt nhận xu miễn phí tối đa trong ngày (= maxViewsPerDay; không còn trần xu/ngày)',
  })
  dailyLimit!: number;

  @ApiProperty({
    example: 4,
    description: 'Số lượt nhận xu miễn phí còn lại trong ngày',
  })
  remaining!: number;

  @ApiProperty({ example: 130 })
  balance!: number;

  @ApiProperty({ example: 130 })
  coinBalance!: number;

  @ApiProperty({ example: 1 })
  ledgerId!: number | string;

  @ApiProperty({ example: 1 })
  settingsVersion!: number;

  @ApiProperty({ example: 1 })
  videoVersion!: number;

  @ApiProperty({ example: '2026-04-20T09:00:16.000Z' })
  completedAt!: string;
}

export class GetVideoRewardStatusQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược; nếu gửi bắt buộc khớp userId trong JWT (OwnershipGuard)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;
}

export class VideoRewardStatusResponseDto {
  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: '2026-04-20' })
  watchDate!: string;

  @ApiProperty({ example: 'Asia/Ho_Chi_Minh' })
  timeZone!: string;

  @ApiProperty({ example: true })
  enabled!: boolean;

  @ApiProperty({ example: 1 })
  settingsVersion!: number;

  @ApiProperty({ example: 10 })
  coinPerView!: number;

  @ApiProperty({ example: 15 })
  minWatchSeconds!: number;

  @ApiProperty({
    example: 5,
    description:
      'Số lượt nhận xu miễn phí tối đa trong ngày (= maxViewsPerDay; không còn trần xu/ngày)',
  })
  dailyLimit!: number;

  @ApiProperty({ example: 10 })
  earnedToday!: number;

  @ApiProperty({
    example: 4,
    description: 'Số lượt nhận xu miễn phí còn lại trong ngày',
  })
  remaining!: number;

  @ApiProperty({ example: 1 })
  rewardedSessionsToday!: number;

  @ApiPropertyOptional({ example: 5, nullable: true })
  maxViewsPerDay?: number | null;

  @ApiPropertyOptional({ example: 4, nullable: true })
  remainingFreeViewsToday?: number | null;

  @ApiProperty({ example: true })
  repeatRewardAllowed!: boolean;

  @ApiProperty({ example: false })
  dailyCapReached!: boolean;

  @ApiProperty({ example: 130 })
  balance!: number;
}
