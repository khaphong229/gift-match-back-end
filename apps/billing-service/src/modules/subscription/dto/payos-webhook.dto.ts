import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class PayosPaymentWebhookDto {
  @ApiPropertyOptional({
    example: '00',
    description: 'Mã trạng thái cấp envelope từ payOS ("00" = thành công)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @ApiPropertyOptional({
    example: 'success',
    description: 'Mô tả trạng thái từ payOS',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  desc?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Cờ thành công từ payOS webhook v2',
  })
  @IsOptional()
  @IsBoolean()
  success?: boolean;

  @ApiPropertyOptional({
    description:
      'Dữ liệu giao dịch payOS (orderCode, amount, description, reference, paymentLinkId, transactionDateTime, currency, ...)',
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: '412e915d2871504ed31be63c8f62a149a4410d34c4c42affc9006ef9917eaa03',
    description: 'Chữ ký HMAC-SHA256 tính trên object data bởi payOS',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  signature?: string;

  /** Các trường phẳng hỗ trợ legacy mock webhook ở môi trường local/test khi bật cờ. */
  @ApiPropertyOptional({ example: 'GM7123456' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  orderCode?: string;

  @ApiPropertyOptional({ example: 'PAYOS-TX-001' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  providerTxId?: string;

  @ApiPropertyOptional({ example: 49000 })
  @IsOptional()
  amount?: number;

  @ApiPropertyOptional({ example: 'SUCCESS' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;
}

export class PayosPaymentWebhookResponseDto {
  @ApiProperty({
    enum: ['00', '02'],
    example: '00',
    description:
      '"00" = ghi nhận thành công hoặc xác nhận webhook; "02" = giao dịch đã xử lý trước đó (idempotent)',
  })
  code!: '00' | '02';

  @ApiProperty({ example: 'success' })
  desc!: string;

  @ApiProperty({ example: 'Success' })
  message!: string;

  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({
    enum: [
      'PROCESSED',
      'ALREADY_PROCESSED_IDEMPOTENT',
      'IGNORED_LATE_CALLBACK',
      'TERMINAL_STATUS_RECORDED',
      'PENDING_ACKNOWLEDGED',
      'WEBHOOK_PING_ACKNOWLEDGED',
    ],
    example: 'PROCESSED',
  })
  status!:
    | 'PROCESSED'
    | 'ALREADY_PROCESSED_IDEMPOTENT'
    | 'IGNORED_LATE_CALLBACK'
    | 'TERMINAL_STATUS_RECORDED'
    | 'PENDING_ACKNOWLEDGED'
    | 'WEBHOOK_PING_ACKNOWLEDGED';

  @ApiProperty({ example: 'GM7123456' })
  orderCode!: string;

  @ApiPropertyOptional({ example: 1732700001234, nullable: true })
  payosOrderCode?: number | null;

  @ApiPropertyOptional({ example: 7 })
  userId?: number;

  @ApiPropertyOptional({ example: 'FT263130001', nullable: true })
  providerTxId!: string | null;

  @ApiPropertyOptional({ example: 'ACTIVE' })
  subscriptionStatus?: string;

  @ApiPropertyOptional({ example: 'PAID' })
  paymentStatus?: string;

  @ApiPropertyOptional({ example: '2026-12-27T03:00:00.000Z' })
  expiresAt?: string;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiPropertyOptional({ example: false })
  reconciliationRequired?: boolean;

  @ApiPropertyOptional({
    example: '00000000-0000-4000-8000-000000000001',
    nullable: true,
  })
  outboxEventId?: string | null;
}
