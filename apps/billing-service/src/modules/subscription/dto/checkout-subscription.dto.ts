import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  CHECKOUT_PAYMENT_METHODS,
  CheckoutPaymentMethod,
  SUPPORTED_PAYMENT_PROVIDERS,
  SupportedPaymentProvider,
} from '../payment-provider.adapter';
import {
  SUBSCRIPTION_TIERS,
  SubscriptionEntitlementSnapshot,
  SubscriptionTier,
} from '../subscription-entitlement.policy';
import { MaskedMandateDto } from './subscription.dto';

export class CheckoutSubscriptionDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Chỉ để tương thích ngược: nếu gửi thì PHẢI trùng userId trong JWT (403 nếu khác).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: 'PLUS_MONTHLY',
    description: 'Mã gói dịch vụ cần đăng ký (PLUS_MONTHLY | PRO_YEARLY)',
  })
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @ApiPropertyOptional({
    enum: SUPPORTED_PAYMENT_PROVIDERS,
    example: 'TINGEE',
    description:
      'Cổng thanh toán độc quyền (TINGEE). Mặc định TINGEE nếu bỏ trống.',
  })
  @IsOptional()
  @IsString()
  provider?: SupportedPaymentProvider | string;

  @ApiPropertyOptional({
    enum: CHECKOUT_PAYMENT_METHODS,
    example: 'BANK_TRANSFER',
    description:
      'Phương thức thanh toán duy nhất được phép: BANK_TRANSFER (chuyển khoản QR/payment-link) hoặc DIRECT_DEBIT (uỷ nhiệm thu trên mandate ACTIVE). Mặc định BANK_TRANSFER cho client legacy.',
  })
  @IsOptional()
  @IsString()
  paymentMethod?: CheckoutPaymentMethod | string;

  @ApiPropertyOptional({
    enum: CHECKOUT_PAYMENT_METHODS,
    example: 'BANK_TRANSFER',
    description:
      'Bí danh tương thích cho paymentMethod (BANK_TRANSFER | DIRECT_DEBIT)',
  })
  @IsOptional()
  @IsString()
  method?: CheckoutPaymentMethod | string;

  @ApiPropertyOptional({
    example: 'chk-plus-user7-20261108-01',
    description:
      'Khoá chống tạo trùng lệnh checkout (có thể truyền qua header Idempotency-Key hoặc trường này)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({
    example: 'MDT-ACTIVE-7001',
    description:
      'Mã uỷ nhiệm thu (bắt buộc trạng thái ACTIVE và thuộc chủ tài khoản khi chọn DIRECT_DEBIT)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  mandateId?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Sự đồng ý gia hạn tự động (auto-renew consent). Với DIRECT_DEBIT, mặc định là false nếu người dùng chưa đồng ý tường minh.',
  })
  @IsOptional()
  @IsBoolean()
  autoRenewConsent?: boolean;

  @ApiPropertyOptional({
    example: 'https://app.giftmatch.vn/billing/return',
    description:
      'URL điều hướng sau thanh toán (bắt buộc https và nằm trong BILLING_RETURN_URL_ALLOWED_HOSTS)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  returnUrl?: string;

  @ApiPropertyOptional({
    example: 'https://app.giftmatch.vn/billing/cancel',
    description:
      'URL điều hướng khi huỷ thanh toán (bắt buộc https và nằm trong BILLING_RETURN_URL_ALLOWED_HOSTS)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  cancelUrl?: string;
}

export class GetCheckoutOrderQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: nếu truyền vào thì PHẢI trùng userId trong JWT của chủ đơn hàng (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: true,
    description:
      'Cho phép đối soát an toàn trạng thái với provider nếu đơn đang PENDING (mặc định true)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'false' || value === false || value === '0') {
      return false;
    }
    if (value === 'true' || value === true || value === '1') {
      return true;
    }
    return value;
  })
  @IsBoolean()
  reconcile?: boolean;

  @ApiPropertyOptional({
    example: 'https://app.giftmatch.vn/billing/return',
    description:
      'Nếu truyền returnUrl để kiểm tra điều hướng tiếp, bắt buộc khớp allowlist host',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  returnUrl?: string;
}

export class CheckoutPaymentLinkDto {
  @ApiProperty({ example: 'TINGEE' })
  provider: SupportedPaymentProvider;

  @ApiProperty({ example: 'tingee-uat-link-GM8K4P9X2A' })
  providerOrderRef: string;

  @ApiPropertyOptional({
    example: 'https://uat-checkout.tingee.vn/pay/GM8K4P9X2A',
    nullable: true,
  })
  checkoutUrl: string | null;

  @ApiProperty({
    example: 'https://uat-qr.tingee.vn/vietqr/GM8K4P9X2A.png',
  })
  qrCodeUrl: string;

  @ApiPropertyOptional({
    example: '00020101021238570010A000000727...',
    nullable: true,
    description: 'Chuỗi dữ liệu EMVCo Dynamic VietQR từ Tingee',
  })
  qrCode?: string | null;

  @ApiPropertyOptional({
    example: 'https://uat-qr.tingee.vn/vietqr/GM8K4P9X2A.png',
    nullable: true,
    description: 'Ảnh mã VietQR (HTTPS URL hoặc data:image/png;base64,...)',
  })
  qrCodeImage?: string | null;

  @ApiPropertyOptional({
    example: 'VQRGM8K4P9X2A',
    nullable: true,
    description: 'Tài khoản định danh VA VietQR động do Tingee sinh',
  })
  qrAccount?: string | null;

  @ApiPropertyOptional({
    example: 'MB',
    nullable: true,
    description: 'Mã ngân hàng thụ hưởng VietQR',
  })
  bankName?: string | null;

  @ApiPropertyOptional({
    example: 'GM8K4P9X2A',
    nullable: true,
    description: 'Mã tham chiếu định danh VietQR động (referenceLabelCode)',
  })
  referenceLabelCode?: string | null;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PLUS GM8K4P9X2A',
    nullable: true,
    description:
      'Nội dung chuyển khoản chuẩn hoá: tiền tố cố định + tên gói + mã đối soát chữ và số',
  })
  transferContent?: string | null;

  @ApiProperty({ example: '2026-11-08T06:15:00.000Z' })
  expiresAt: string;

  @ApiProperty({ enum: ['LIVE', 'UAT_FIXTURE'], example: 'UAT_FIXTURE' })
  mode: 'LIVE' | 'UAT_FIXTURE';
}

export class DirectDebitAttemptDto {
  @ApiProperty({ example: 'tingee-uat-dd-GM8K4P9X2A-1' })
  attemptId: string;

  @ApiProperty({ example: '********7001' })
  mandateIdMasked: string;

  @ApiProperty({ example: 1 })
  attemptNumber: number;

  @ApiProperty({ enum: ['PENDING', 'SUCCEEDED'], example: 'PENDING' })
  status: 'PENDING' | 'SUCCEEDED';

  @ApiProperty({ example: false })
  autoRenew: boolean;

  @ApiProperty({ enum: ['LIVE', 'UAT_FIXTURE'], example: 'UAT_FIXTURE' })
  mode: 'LIVE' | 'UAT_FIXTURE';
}

export class CheckoutReconciliationInfoDto {
  @ApiProperty({ example: true })
  checked: boolean;

  @ApiProperty({
    enum: ['PENDING', 'SUCCESS', 'FAILED', 'EXPIRED', 'UNAVAILABLE', 'SKIPPED'],
    example: 'PENDING',
  })
  providerStatus:
    | 'PENDING'
    | 'SUCCESS'
    | 'FAILED'
    | 'EXPIRED'
    | 'UNAVAILABLE'
    | 'SKIPPED';

  @ApiProperty({ example: false })
  verified: boolean;
}

export class CheckoutSubscriptionResponseDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  orderId: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode: string;

  @ApiProperty({ example: 7 })
  userId: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 49000 })
  amount: number;

  @ApiProperty({ example: 'VND' })
  currency: 'VND';

  @ApiProperty({ enum: SUPPORTED_PAYMENT_PROVIDERS, example: 'TINGEE' })
  provider: string;

  @ApiProperty({ enum: CHECKOUT_PAYMENT_METHODS, example: 'BANK_TRANSFER' })
  paymentMethod: CheckoutPaymentMethod;

  @ApiProperty({
    enum: ['PENDING', 'PAID', 'PAID_PENDING_SYNC'],
    example: 'PENDING',
  })
  status: 'PENDING' | 'PAID' | 'PAID_PENDING_SYNC';

  @ApiProperty({
    example: 'https://uat-qr.tingee.vn/vietqr/GM8K4P9X2A.png',
  })
  qrCodeUrl: string;

  @ApiPropertyOptional({
    example: '00020101021238570010A000000727...',
    nullable: true,
  })
  qrCode?: string | null;

  @ApiPropertyOptional({
    example: 'https://uat-qr.tingee.vn/vietqr/GM8K4P9X2A.png',
    nullable: true,
  })
  qrCodeImage?: string | null;

  @ApiPropertyOptional({
    example: 'VQRGM8K4P9X2A',
    nullable: true,
  })
  qrAccount?: string | null;

  @ApiPropertyOptional({
    example: 'MB',
    nullable: true,
  })
  bankName?: string | null;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PLUS GM8K4P9X2A',
    nullable: true,
  })
  transferContent?: string | null;

  @ApiProperty({
    example: 'https://uat-checkout.tingee.vn/pay/GM8K4P9X2A',
    nullable: true,
  })
  checkoutUrl: string | null;

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-08T06:15:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: 'chk-plus-user7-20261108-01', nullable: true })
  idempotencyKey: string | null;

  @ApiProperty({
    example: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
  })
  requestFingerprint: string;

  @ApiProperty({ example: false })
  idempotentReplay: boolean;

  @ApiProperty({ example: false })
  autoRenew: boolean;

  @ApiProperty({ example: false })
  autoRenewConsent: boolean;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/billing/return',
    nullable: true,
  })
  returnUrl: string | null;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/billing/cancel',
    nullable: true,
  })
  cancelUrl: string | null;

  @ApiProperty({ description: 'Snapshot giá, gói, chu kỳ và version từ DB' })
  planSnapshot: SubscriptionEntitlementSnapshot;

  @ApiProperty({ type: CheckoutPaymentLinkDto, nullable: true })
  paymentLink: CheckoutPaymentLinkDto | null;

  @ApiProperty({ type: DirectDebitAttemptDto, nullable: true })
  directDebitAttempt: DirectDebitAttemptDto | null;

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate: MaskedMandateDto | null;
}

export class CheckoutOrderDetailResponseDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  orderId: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode: string;

  @ApiProperty({ example: 7 })
  userId: number;

  @ApiProperty({ example: 1, nullable: true })
  subscriptionId: number | null;

  @ApiProperty({ example: 2 })
  planId: number;

  @ApiProperty({ example: 'PLUS_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Plus (Tháng)' })
  planName: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PLUS' })
  tier: SubscriptionTier;

  @ApiProperty({ enum: CHECKOUT_PAYMENT_METHODS, example: 'BANK_TRANSFER' })
  paymentMethod: CheckoutPaymentMethod;

  @ApiProperty({ enum: SUPPORTED_PAYMENT_PROVIDERS, example: 'TINGEE' })
  provider: string;

  @ApiProperty({ example: 'INITIAL' })
  transactionType: string;

  @ApiProperty({ example: 49000 })
  amount: number;

  @ApiProperty({ example: 0 })
  amountPaid: number;

  @ApiProperty({ example: 'VND' })
  currency: 'VND';

  @ApiProperty({
    enum: [
      'PENDING',
      'PAID',
      'PAID_PENDING_SYNC',
      'FAILED',
      'EXPIRED',
      'CANCELLED',
    ],
    example: 'PENDING',
  })
  status: string;

  @ApiProperty({
    example: false,
    description:
      'Chỉ true khi giao dịch đã được xác minh thanh toán thành công từ provider (PAID / PAID_PENDING_SYNC)',
  })
  isVerifiedPaid: boolean;

  @ApiProperty({
    example: false,
    description:
      'Chỉ true khi gói dịch vụ đã được kích hoạt sau xác minh thanh toán thành công',
  })
  subscriptionActivated: boolean;

  @ApiProperty({ example: false })
  autoRenew: boolean;

  @ApiProperty({ example: false })
  autoRenewConsent: boolean;

  @ApiProperty({
    example: 'https://uat-qr.tingee.vn/vietqr/GM8K4P9X2A.png',
  })
  qrCodeUrl: string;

  @ApiPropertyOptional({
    example: '00020101021238570010A000000727...',
    nullable: true,
  })
  qrCode?: string | null;

  @ApiPropertyOptional({
    example: 'data:image/png;base64,iVBORw0KGgo...',
    nullable: true,
  })
  qrCodeImage?: string | null;

  @ApiPropertyOptional({
    example: '101020057777',
    nullable: true,
  })
  qrAccount?: string | null;

  @ApiPropertyOptional({
    example: 'MBB',
    nullable: true,
  })
  bankName?: string | null;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PLUS GM8K4P9X2A',
    nullable: true,
  })
  transferContent?: string | null;

  @ApiProperty({
    example: 'https://uat-checkout.tingee.vn/pay/GM8K4P9X2A',
    nullable: true,
  })
  checkoutUrl: string | null;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/billing/return',
    nullable: true,
  })
  returnUrl: string | null;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/billing/cancel',
    nullable: true,
  })
  cancelUrl: string | null;

  @ApiProperty({ example: 'chk-plus-user7-20261108-01', nullable: true })
  idempotencyKey: string | null;

  @ApiProperty({
    example: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
    nullable: true,
  })
  requestFingerprint: string | null;

  @ApiProperty({ description: 'Snapshot giá, gói, chu kỳ và version từ DB' })
  planSnapshot: SubscriptionEntitlementSnapshot;

  @ApiProperty({ type: CheckoutPaymentLinkDto, nullable: true })
  paymentLink: CheckoutPaymentLinkDto | null;

  @ApiProperty({ type: DirectDebitAttemptDto, nullable: true })
  directDebitAttempt: DirectDebitAttemptDto | null;

  @ApiProperty({ type: MaskedMandateDto, nullable: true })
  mandate: MaskedMandateDto | null;

  @ApiProperty({ type: CheckoutReconciliationInfoDto })
  reconciliation: CheckoutReconciliationInfoDto;

  @ApiProperty({ example: '2026-11-08T06:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-08T06:15:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: null, nullable: true })
  paidAt: string | null;
}
