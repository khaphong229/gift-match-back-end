import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export type TingeeGatewayPaymentStatus =
  | 'SUCCESS'
  | 'EXPIRED'
  | 'CANCELLED'
  | 'FAILED'
  | 'PENDING';

/**
 * Payload callback từ Tingee Payment Gateway (`POST /api/v1/payments/tingee/gateway-webhook`).
 * Hỗ trợ cả cấu trúc phẳng lẫn cấu trúc bọc trong `{ code, message, data }`.
 * Request bắt buộc đi qua `WebhookSignatureGuard` (`@SignedWebhook('TINGEE')`) xác minh HMAC-SHA512 trên raw body.
 */
export class TingeeGatewayWebhookDto {
  @ApiPropertyOptional({
    example: 'evt-tingee-20261109-001',
    description: 'Mã sự kiện/requestId duy nhất của webhook từ Tingee',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  eventId?: string;

  @ApiPropertyOptional({
    example: 'req-tingee-20261109-001',
    description: 'Mã request đối soát của Tingee',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  requestId?: string;

  @ApiPropertyOptional({
    example: 'tingee-client-id-01',
    description: 'Mã định danh đối tác (clientId) trên Tingee',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  clientId?: string;

  @ApiPropertyOptional({
    example: 'tingee-client-id-01',
    description: 'Mã định danh merchant (merchantId) nếu gửi trong body',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  merchantId?: string;

  @ApiPropertyOptional({
    example: 'GIFTMATCH',
    description: 'Mã đối tác phụ trợ (partnerCode)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  partnerCode?: string;

  @ApiPropertyOptional({
    example: 'GM7123456',
    description: 'Mã đơn thanh toán trên hệ thống GiftMatch (orderCode)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  orderCode?: string;

  @ApiPropertyOptional({
    example: 'GM7123456',
    description: 'Mã đơn thanh toán theo tên trường Tingee Gateway (orderId)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  orderId?: string;

  @ApiPropertyOptional({
    example: 'TG-TX-202611090001',
    description: 'Mã giao dịch duy nhất phía cổng thanh toán (providerTxId)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  providerTxId?: string;

  @ApiPropertyOptional({
    example: 'TG-TX-202611090001',
    description: 'Mã giao dịch duy nhất phía Tingee (transactionId)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  transactionId?: string;

  @ApiPropertyOptional({
    example: 'TG-TX-202611090001',
    description: 'Mã giao dịch thay thế (transactionCode)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  transactionCode?: string;

  @ApiPropertyOptional({
    example: 'FT263130001',
    description: 'Mã tham chiếu ngân hàng (reference)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  reference?: string;

  @ApiPropertyOptional({
    example: 49000,
    description: 'Số tiền thanh toán (VND)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({
    example: 49000,
    description: 'Số tiền thực nhận (amountPaid, VND)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amountPaid?: number;

  @ApiPropertyOptional({
    example: 49000,
    description: 'Số tiền khách đã trả theo trường paidAmount (VND)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  paidAmount?: number;

  @ApiPropertyOptional({
    example: 49000,
    description: 'Số tiền chuyển khoản (transferAmount, VND)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  transferAmount?: number;

  @ApiPropertyOptional({
    example: 'VND',
    description: 'Loại tiền tệ (bắt buộc là VND)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @ApiPropertyOptional({
    example: 'SUCCESS',
    description:
      'Trạng thái giao dịch (SUCCESS | PAID | EXPIRED | CANCELLED | FAILED | PENDING)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional({
    example: 'SUCCESS',
    description: 'Trạng thái thanh toán (paymentStatus)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  paymentStatus?: string;

  @ApiPropertyOptional({
    example: 'SUCCESS',
    description: 'Trạng thái giao dịch (transactionStatus)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  transactionStatus?: string;

  @ApiPropertyOptional({
    example: '00',
    description: 'Mã phản hồi nghiệp vụ của Tingee ("00" = thành công)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  code?: string;

  @ApiPropertyOptional({
    example: 'Success',
    description: 'Thông điệp đi kèm từ Tingee',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  message?: string;

  @ApiPropertyOptional({
    example: '2026-11-09T03:00:00.000Z',
    description: 'Thời điểm thanh toán thành công phía provider',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  paidAt?: string;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PLUS GM8K4P9X2A',
    description:
      'Nội dung chuyển khoản từ Tingee VietQR / biến động số dư (tự động bóc tách mã GM... ngay cả khi ngân hàng xoá khoảng trắng)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(512)
  content?: string;

  @ApiPropertyOptional({
    example: 'MB',
    description: 'Mã ngân hàng gửi từ Tingee VietQR IPN',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  bank?: string;

  @ApiPropertyOptional({
    example: '0987654321',
    description: 'Số tài khoản thụ hưởng thực từ Tingee VietQR IPN',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  accountNumber?: string;

  @ApiPropertyOptional({
    example: 'VQRGM8K4P9X2A',
    description: 'Số tài khoản định danh VA VietQR động',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  vaAccountNumber?: string;

  @ApiPropertyOptional({
    example: '20261109100000000',
    description: 'Thời điểm giao dịch theo định dạng ngân hàng/Tingee',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  transactionDate?: string;

  @ApiPropertyOptional({
    description: 'Dữ liệu mở rộng từ Tingee VietQR IPN (additionalData)',
  })
  @IsOptional()
  additionalData?: unknown;

  @ApiPropertyOptional({
    description: 'Dữ liệu lồng bên trong envelope Tingee (nếu có)',
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class TingeeGatewayWebhookResponseDto {
  @ApiProperty({
    enum: ['00', '02'],
    example: '00',
    description:
      'Mã phản hồi chuẩn Tingee Open API: "00" (ghi nhận thành công lần đầu), "02" (đã xử lý trước đó / idempotent)',
  })
  code: '00' | '02';

  @ApiProperty({ example: 'Success' })
  message: string;

  @ApiProperty({
    enum: [
      'PROCESSED',
      'ALREADY_PROCESSED_IDEMPOTENT',
      'IGNORED_LATE_CALLBACK',
      'TERMINAL_STATUS_RECORDED',
      'PENDING_ACKNOWLEDGED',
    ],
    example: 'PROCESSED',
  })
  status:
    | 'PROCESSED'
    | 'ALREADY_PROCESSED_IDEMPOTENT'
    | 'IGNORED_LATE_CALLBACK'
    | 'TERMINAL_STATUS_RECORDED'
    | 'PENDING_ACKNOWLEDGED';

  @ApiProperty({ example: 'GM7123456' })
  orderCode: string;

  @ApiPropertyOptional({ example: 7 })
  userId?: number;

  @ApiPropertyOptional({ example: 'TG-TX-202611090001', nullable: true })
  providerTxId: string | null;

  @ApiPropertyOptional({
    example: 'PAID',
  })
  subscriptionStatus?: string;

  @ApiPropertyOptional({
    example: 'PAID',
  })
  paymentStatus?: string;

  @ApiPropertyOptional({ example: '2026-12-09T03:00:00.000Z' })
  expiresAt?: string;

  @ApiProperty({ example: false })
  idempotentReplay: boolean;

  @ApiPropertyOptional({ example: false })
  reconciliationRequired?: boolean;

  @ApiPropertyOptional({
    example: '00000000-0000-4000-8000-000000000001',
    nullable: true,
  })
  outboxEventId?: string | null;
}
