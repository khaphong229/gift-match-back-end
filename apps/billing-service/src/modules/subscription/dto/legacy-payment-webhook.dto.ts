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
}
