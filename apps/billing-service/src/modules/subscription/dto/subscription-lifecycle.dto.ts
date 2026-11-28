import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class TriggerSubscriptionLifecycleDto {
  @ApiPropertyOptional({
    example: 501,
    description: 'Lọc theo subscriptionId cụ thể (tùy chọn)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  subscriptionId?: number;

  @ApiPropertyOptional({
    example: 7,
    description: 'Lọc theo userId cụ thể (tùy chọn)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 100,
    description: 'Số lượng bản ghi tối đa xử lý mỗi chu kỳ (mặc định 100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;

  @ApiPropertyOptional({
    example: 3,
    description:
      'Số ngày trước khi hết hạn cần gửi email nhắc gia hạn (mặc định 3 ngày)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  reminderDaysBefore?: number;

  @ApiPropertyOptional({
    example: '2026-12-09T10:00:00.000Z',
    description: 'Mốc thời gian giả lập (chỉ dùng cho test ngoài Production)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  nowIso?: string;
}

export class SubscriptionRenewalReminderItemDto {
  @ApiProperty({ example: 501 })
  subscriptionId!: number;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode!: string;

  @ApiProperty({ example: '2026-12-12T10:00:00.000Z' })
  expiresAt!: string;

  @ApiProperty({ example: 3 })
  daysRemaining!: number;

  @ApiProperty({
    enum: ['SENT', 'SKIPPED_ALREADY_SENT', 'SKIPPED_NO_EMAIL', 'FAILED'],
    example: 'SENT',
  })
  outcome!: 'SENT' | 'SKIPPED_ALREADY_SENT' | 'SKIPPED_NO_EMAIL' | 'FAILED';

  @ApiPropertyOptional({ example: null, nullable: true })
  reason?: string | null;
}

export class SubscriptionRenewalReminderCycleResponseDto {
  @ApiProperty({ example: '2026-12-09T10:00:00.000Z' })
  executedAt!: string;

  @ApiProperty({ example: 3 })
  reminderDaysBefore!: number;

  @ApiProperty({ example: 2 })
  scannedCount!: number;

  @ApiProperty({ example: 2 })
  sentCount!: number;

  @ApiProperty({ example: 0 })
  skippedCount!: number;

  @ApiProperty({ example: 0 })
  failedCount!: number;

  @ApiProperty({ type: [SubscriptionRenewalReminderItemDto] })
  items!: SubscriptionRenewalReminderItemDto[];
}

export class SubscriptionExpiryDowngradeItemDto {
  @ApiProperty({ example: 501 })
  subscriptionId!: number;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  previousPlanCode!: string;

  @ApiProperty({ example: 'FREE' })
  newTier!: 'FREE';

  @ApiProperty({ example: '2026-12-09T09:00:00.000Z' })
  expiredAt!: string;

  @ApiProperty({
    enum: ['DOWNGRADED_TO_FREE', 'SKIPPED_NOT_EXPIRED', 'FAILED'],
    example: 'DOWNGRADED_TO_FREE',
  })
  outcome!: 'DOWNGRADED_TO_FREE' | 'SKIPPED_NOT_EXPIRED' | 'FAILED';

  @ApiProperty({
    enum: ['SYNCED', 'PENDING_SYNC', 'NOT_APPLICABLE'],
    example: 'SYNCED',
  })
  tierSyncStatus!: 'SYNCED' | 'PENDING_SYNC' | 'NOT_APPLICABLE';

  @ApiPropertyOptional({ example: null, nullable: true })
  reason?: string | null;
}

export class SubscriptionExpiryDowngradeCycleResponseDto {
  @ApiProperty({ example: '2026-12-09T10:00:00.000Z' })
  executedAt!: string;

  @ApiProperty({ example: 2 })
  scannedCount!: number;

  @ApiProperty({ example: 2 })
  downgradedCount!: number;

  @ApiProperty({ example: 0 })
  pendingSyncCount!: number;

  @ApiProperty({ example: 0 })
  skippedCount!: number;

  @ApiProperty({ example: 0 })
  failedCount!: number;

  @ApiProperty({ type: [SubscriptionExpiryDowngradeItemDto] })
  items!: SubscriptionExpiryDowngradeItemDto[];
}

export class SubscriptionLifecycleCycleResponseDto {
  @ApiProperty({ example: '2026-12-09T10:00:00.000Z' })
  executedAt!: string;

  @ApiProperty({ type: SubscriptionRenewalReminderCycleResponseDto })
  reminders!: SubscriptionRenewalReminderCycleResponseDto;

  @ApiProperty({ type: SubscriptionExpiryDowngradeCycleResponseDto })
  expirations!: SubscriptionExpiryDowngradeCycleResponseDto;
}
