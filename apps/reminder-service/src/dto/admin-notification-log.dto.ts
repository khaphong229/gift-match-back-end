import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class QueryAdminNotificationLogDto {
  @IsOptional()
  @IsString()
  channel?: string;

  @IsOptional()
  @IsIn(['ALL', 'PENDING', 'SENT', 'SENT_WITH_FALLBACK', 'FAILED'])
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
      'FAILED = có ít nhất 1 kênh lỗi, FALLBACK = gửi dự phòng, SENT = tất cả kênh thành công',
    enum: ['ALL', 'SENT', 'SENT_WITH_FALLBACK', 'FAILED'],
  })
  @IsOptional()
  @IsIn(['ALL', 'SENT', 'SENT_WITH_FALLBACK', 'FAILED'])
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
  @IsOptional()
  @IsEmail()
  targetEmail?: string;

  @IsString()
  @IsIn(['WEB_PUSH', 'EMAIL', 'IN_APP'])
  channel: string;

  @IsString()
  title: string;

  @IsString()
  body: string;

  @IsOptional()
  @IsString()
  actionUrl?: string;

  @IsOptional()
  @IsString()
  actionLabel?: string;
}
