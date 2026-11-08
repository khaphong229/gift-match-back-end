import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  COIN_REASON_CODE_PATTERN,
  MAX_COIN_CHANGE,
} from '../coin-ledger.service';

/** Body SVC-3 (matching-service) gửi khi trừ Coin cho Coin Boost — giữ nguyên hợp đồng cũ. */
export class WalletDeductDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 10, description: 'Số Coin cần trừ (số nguyên > 0)' })
  @IsInt()
  @Min(1)
  @Max(MAX_COIN_CHANGE)
  amount: number;

  @ApiProperty({
    example: 'MATCHING_DEDUCT',
    description: 'A-Z, 0-9, _ (tối đa 40 ký tự)',
  })
  @IsString()
  @Matches(COIN_REASON_CODE_PATTERN)
  reasonCode: string;

  @ApiProperty({ example: 'ms-12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  refId: string;

  @ApiProperty({ example: 'idem-key-001' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey: string;
}

/** Body SVC-3 gửi khi hoàn Coin (Saga compensation): `{ userId, amount, refId, idempotencyKey }`. */
export class WalletRefundDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 10, description: 'Số Coin hoàn lại (> 0)' })
  @IsInt()
  @Min(1)
  @Max(MAX_COIN_CHANGE)
  amount: number;

  @ApiProperty({ example: 'ms-12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  refId: string;

  @ApiProperty({ example: 'refund-saga-match-ms-12345' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey: string;
}

/** Body điểm danh: `userId` chỉ để tương thích ngược, nếu gửi phải trùng JWT. */
export class WalletCheckinDto {
  @ApiPropertyOptional({
    example: 1,
    description: 'Tương thích ngược: nếu gửi thì PHẢI trùng userId trong JWT.',
  })
  @IsOptional()
  @IsInt()
  userId?: number;
}

/** Sự kiện SVC-1 (user-service) khi hồ sơ người nhận đạt độ hoàn thiện >= 80%. */
export class RecipientCompletedEventDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 10 })
  @IsInt()
  @Min(1)
  recipientId: number;

  @ApiProperty({ example: 'recipient-complete-1-10' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  idempotencyKey: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Cờ demo: đẩy message vào DLQ thay vì xử lý.',
  })
  @IsOptional()
  @IsBoolean()
  simulatePoisonMessage?: boolean;
}
