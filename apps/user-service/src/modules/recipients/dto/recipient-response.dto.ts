import { ApiProperty } from '@nestjs/swagger';

export type RecipientRewardSyncStatus =
  | 'NOT_ELIGIBLE'
  | 'ALREADY_REWARDED'
  | 'REWARDED_50_COINS'
  | 'PENDING_ASYNC_SYNC';

export class RecipientResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 1 })
  userId: number;

  @ApiProperty({ example: 'Mẹ' })
  name: string;

  @ApiProperty({ example: 'MOTHER' })
  relationship: string;

  @ApiProperty({ example: 'FEMALE', nullable: true, type: String })
  gender: string | null;

  @ApiProperty({ example: '1972-10-15', nullable: true, type: String })
  birthday: string | null;

  @ApiProperty({ example: true })
  isLunarBirthDate: boolean;

  @ApiProperty({ example: '46_60', nullable: true, type: String })
  ageGroup: string | null;

  @ApiProperty({ example: ['cham-soc-suc-khoe', 'tra-thao-moc'] })
  interestSlugs: string[];

  @ApiProperty({ example: ['nuoc-hoa-nong'] })
  avoidSlugs: string[];

  @ApiProperty({ example: ['Bảo Lộc Silk'] })
  favoriteBrands: string[];

  @ApiProperty({
    example: { shirt: 'L', shoe: '37' },
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  sizes: Record<string, string>;

  @ApiProperty({ example: 300000, nullable: true, type: Number })
  budgetMin: number | null;

  @ApiProperty({ example: 1500000, nullable: true, type: Number })
  budgetMax: number | null;

  @ApiProperty({ example: 'Thích trà', nullable: true, type: String })
  notes: string | null;

  @ApiProperty({
    example: 'Tránh nước hoa mùi nồng',
    nullable: true,
    type: String,
  })
  avoidNotes: string | null;

  @ApiProperty({ example: 85 })
  completenessScore: number;

  @ApiProperty({ example: true })
  isCompletionRewarded: boolean;

  @ApiProperty({
    example: [101],
    description: 'productId đã tặng (các dòng GIFTED trong recipient_gift)',
  })
  giftedProductIds: number[];

  @ApiProperty({ example: '2026-12-05T08:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-12-05T08:00:00.000Z' })
  updatedAt: string;
}

export class CreateRecipientResponseDto extends RecipientResponseDto {
  @ApiProperty({
    enum: [
      'NOT_ELIGIBLE',
      'ALREADY_REWARDED',
      'REWARDED_50_COINS',
      'PENDING_ASYNC_SYNC',
    ],
    example: 'REWARDED_50_COINS',
  })
  rewardSyncStatus: RecipientRewardSyncStatus;
}

export class DeleteRecipientResponseDto {
  @ApiProperty({ example: true })
  deleted: boolean;

  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({
    enum: ['REMINDER_CLEANED', 'REMINDER_CLEANUP_PENDING'],
    example: 'REMINDER_CLEANED',
  })
  reminderCleanup: 'REMINDER_CLEANED' | 'REMINDER_CLEANUP_PENDING';
}
