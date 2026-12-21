import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class QueryAdminNotificationLogDto {
  @IsOptional()
  @IsString()
  channel?: string;

  @IsOptional()
  @IsIn(['ALL', 'PENDING', 'SENT', 'SENT_WITH_FALLBACK', 'FAILED', 'MISSED'])
  sendStatus?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  eventId?: number;

  @ApiPropertyOptional({
    description:
      'Phạm vi log: EVENT = nhắc sự kiện cá nhân (mặc định), BROADCAST = gửi hàng loạt (điểm danh, ngày lễ), ALL = tất cả',
    enum: ['EVENT', 'BROADCAST', 'ALL'],
    default: 'EVENT',
  })
  @IsOptional()
  @IsIn(['EVENT', 'BROADCAST', 'ALL'])
  scope?: 'EVENT' | 'BROADCAST' | 'ALL';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number = 20;
}

export class QueryBroadcastRecipientsDto {
  @ApiPropertyOptional({
    description: 'Lọc theo kênh (chỉ các dòng có gửi qua kênh này)',
    enum: ['ALL', 'IN_APP', 'EMAIL', 'WEB_PUSH'],
  })
  @IsOptional()
  @IsIn(['ALL', 'IN_APP', 'EMAIL', 'WEB_PUSH'])
  channel?: string;

  @ApiPropertyOptional({
    description:
      'FAILED = có ít nhất 1 kênh lỗi, NOT_SENT = chưa được nhắc, FALLBACK = gửi dự phòng, SENT = tất cả kênh thành công',
    enum: ['ALL', 'SENT', 'SENT_WITH_FALLBACK', 'FAILED', 'NOT_SENT'],
  })
  @IsOptional()
  @IsIn(['ALL', 'SENT', 'SENT_WITH_FALLBACK', 'FAILED', 'NOT_SENT'])
  status?: string;

  @ApiPropertyOptional({ description: 'Tìm theo email hoặc userId' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Lọc theo mốc nhắc (số ngày trước lễ)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  daysBefore?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}

export class ResendNotificationDto {
  @IsOptional()
  @IsEmail()
  customTargetEmail?: string;
}

export class TestDispatchNotificationDto {
  @ApiPropertyOptional({ example: 'admin@giftmatch.vn' })
  @IsOptional()
  @IsEmail({}, { message: 'targetEmail phải là email hợp lệ' })
  targetEmail?: string;

  @ApiProperty({ enum: ['WEB_PUSH', 'EMAIL', 'IN_APP'], example: 'EMAIL' })
  @IsString()
  @IsIn(['WEB_PUSH', 'EMAIL', 'IN_APP'])
  channel: 'WEB_PUSH' | 'EMAIL' | 'IN_APP';

  @ApiProperty({ example: 'Kiểm tra cấu hình SMTP' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @ApiProperty({ example: 'Nội dung gửi thử' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  body: string;

  @ApiPropertyOptional({ example: '/trang-chu' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  actionUrl?: string;

  @ApiPropertyOptional({ example: 'Xem ngay' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  actionLabel?: string;
}

export class CreateAdminBroadcastDto {
  @ApiProperty({ example: 'Ưu đãi Giáng sinh' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @ApiProperty({ example: 'Nội dung mô tả gửi tới mọi người dùng' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  body: string;

  @ApiProperty({ example: '2026-12-24', description: 'Ngày nhắc (giờ VN)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'Ngày nhắc phải có dạng YYYY-MM-DD',
  })
  date: string;

  @ApiProperty({ example: '09:00', description: 'Giờ nhắc HH:mm (giờ VN)' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Giờ nhắc phải có dạng HH:mm',
  })
  remindTime: string;
}
