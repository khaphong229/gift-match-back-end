import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString } from 'class-validator';

/**
 * Payload webhook LEGACY `{ orderCode, amountPaid, providerTxId }` (giữ nguyên hợp đồng cũ).
 * Request chỉ tới được handler sau khi WebhookSignatureGuard đã xác minh chữ ký provider.
 * Mapping payload gốc SePay/PayOS -> đơn hàng sẽ làm ở prompt thanh toán.
 */
export class LegacyPaymentWebhookDto {
  @ApiPropertyOptional({
    example: 'GM7123456',
    description: 'Nội dung chuyển khoản / mã đơn',
  })
  @IsOptional()
  @IsString()
  orderCode?: string;

  @ApiPropertyOptional({
    example: 49000,
    description: 'Số tiền đã thanh toán (VND)',
  })
  @IsOptional()
  @IsNumber()
  amountPaid?: number;

  @ApiPropertyOptional({
    example: 'FT26312000001',
    description: 'Mã giao dịch phía provider',
  })
  @IsOptional()
  @IsString()
  providerTxId?: string;

  @ApiPropertyOptional({
    example: 'GM7123456',
    description: 'Bí danh orderId khi nhận callback tương thích Tingee',
  })
  @IsOptional()
  @IsString()
  orderId?: string;

  @ApiPropertyOptional({
    example: 'TG-TX-001',
    description: 'Bí danh transactionId khi nhận callback tương thích Tingee',
  })
  @IsOptional()
  @IsString()
  transactionId?: string;

  @ApiPropertyOptional({
    example: 49000,
    description: 'Bí danh amount khi nhận callback tương thích Tingee/PayOS',
  })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({
    example: 'VND',
    description: 'Loại tiền tệ (mặc định VND)',
  })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    example: 'SUCCESS',
    description:
      'Trạng thái thanh toán (SUCCESS | EXPIRED | CANCELLED | FAILED)',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    example: 'evt-001',
    description: 'Mã sự kiện định danh inbox',
  })
  @IsOptional()
  @IsString()
  eventId?: string;
}
