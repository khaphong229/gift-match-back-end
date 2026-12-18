import { ApiProperty } from '@nestjs/swagger';
import {
  RECIPIENT_GIFT_SOURCES,
  RECIPIENT_GIFT_STATUSES,
} from '../entities/recipient-gift.entity';
import type {
  RecipientGiftSource,
  RecipientGiftStatus,
} from '../entities/recipient-gift.entity';

export class RecipientGiftResponseDto {
  @ApiProperty({ example: 12 })
  id: number;

  @ApiProperty({ example: 1 })
  recipientId: number;

  @ApiProperty({ enum: RECIPIENT_GIFT_STATUSES, example: 'SAVED' })
  status: RecipientGiftStatus;

  @ApiProperty({ enum: RECIPIENT_GIFT_SOURCES, example: 'CATALOG' })
  source: RecipientGiftSource;

  @ApiProperty({ example: 101 })
  productId: number;

  @ApiProperty({ example: 'Bộ quà Trà Thảo Mộc' })
  productName: string;

  @ApiProperty({ nullable: true, type: String })
  thumbnailUrl: string | null;

  @ApiProperty({ nullable: true, type: String })
  affiliateUrl: string | null;

  @ApiProperty({ nullable: true, type: String, example: 'SHOPEE' })
  merchantSource: string | null;

  @ApiProperty({
    example: 650000,
    description: 'Giá lúc lưu hoặc giá thực trả',
  })
  price: number;

  @ApiProperty({ nullable: true, type: String, example: 'Sinh nhật' })
  occasion: string | null;

  @ApiProperty({ nullable: true, type: String })
  matchingSessionId: string | null;

  @ApiProperty({ nullable: true, type: Number, example: 9.6 })
  matchScore: number | null;

  @ApiProperty({ type: [String] })
  matchReasons: string[];

  @ApiProperty({ nullable: true, type: String, example: '2026-12-08' })
  giftedDate: string | null;

  @ApiProperty({ nullable: true, type: String })
  notes: string | null;

  @ApiProperty({ example: '2026-12-08T08:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-12-08T08:00:00.000Z' })
  updatedAt: string;
}

export class DeleteRecipientGiftResponseDto {
  @ApiProperty({ example: true })
  deleted: boolean;

  @ApiProperty({ example: 12 })
  id: number;
}

/** Trạng thái một sản phẩm với các người nhận của tôi; khóa là `recipientId`. */
export class RecipientGiftSavedStatusResponseDto {
  @ApiProperty({ example: 101 })
  productId: number;

  @ApiProperty({
    example: { '1': 12 },
    description: 'recipientId → id dòng SAVED đang lưu sản phẩm này',
  })
  savedGiftIdByRecipient: Record<string, number>;

  @ApiProperty({
    example: { '2': '2025-12-25' },
    description: 'recipientId → ngày gần nhất đã tặng sản phẩm này',
  })
  lastGiftedDateByRecipient: Record<string, string>;
}
