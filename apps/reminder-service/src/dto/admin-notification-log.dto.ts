import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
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
