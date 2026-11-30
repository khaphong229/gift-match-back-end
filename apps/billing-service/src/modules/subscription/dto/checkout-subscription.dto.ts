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
    example: 'PRO_MONTHLY',
    description:
      'Mã gói dịch vụ cần đăng ký hoặc gia hạn (vd. PRO_MONTHLY | PRO_YEARLY)',
  })
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @ApiPropertyOptional({
    enum: SUPPORTED_PAYMENT_PROVIDERS,
    example: 'PAYOS',
    description: 'Cổng thanh toán QR (PAYOS). Mặc định PAYOS nếu bỏ trống.',
  })
  @IsOptional()
  @IsString()
  provider?: SupportedPaymentProvider | string;

  @ApiPropertyOptional({
    enum: CHECKOUT_PAYMENT_METHODS,
    example: 'BANK_TRANSFER',
    description:
      'Phương thức thanh toán duy nhất: BANK_TRANSFER (chuyển khoản QR payOS).',
  })
  @IsOptional()
  @IsString()
  paymentMethod?: CheckoutPaymentMethod | string;

  @ApiPropertyOptional({
    enum: CHECKOUT_PAYMENT_METHODS,
    example: 'BANK_TRANSFER',
    description: 'Bí danh tương thích cho paymentMethod (BANK_TRANSFER)',
  })
  @IsOptional()
  @IsString()
  method?: CheckoutPaymentMethod | string;

  @ApiPropertyOptional({
    example: 'chk-pro-user7-20261127-01',
    description:
      'Khoá chống tạo trùng lệnh checkout (có thể truyền qua header Idempotency-Key hoặc trường này)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  idempotencyKey?: string;

  @ApiPropertyOptional({
    example: 'https://app.giftmatch.vn/thanh-toan',
    description:
      'URL điều hướng sau thanh toán (bắt buộc https và nằm trong BILLING_RETURN_URL_ALLOWED_HOSTS)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  returnUrl?: string;

  @ApiPropertyOptional({
    example: 'https://app.giftmatch.vn/thanh-toan',
    description:
      'URL điều hướng khi huỷ thanh toán (bắt buộc https và nằm trong BILLING_RETURN_URL_ALLOWED_HOSTS)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  cancelUrl?: string;

  @ApiPropertyOptional({
    example: 'GMV-2026-CHAOMUNG',
    description:
      'Mã giảm giá / voucher thuộc Kho voucher của người dùng (bí danh của voucherCode)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  couponCode?: string;

  @ApiPropertyOptional({
    example: 'GMV-2026-CHAOMUNG',
    description:
      'Mã voucher thuộc Kho voucher của người dùng (được xác thực quyền sở hữu, hiệu lực và điều kiện ở server)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  voucherCode?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Đặt true khi người dùng chủ động thanh toán QR để gia hạn thêm chu kỳ cho gói hiện tại.',
  })
  @IsOptional()
  @IsBoolean()
  isRenewal?: boolean;
}

export class PreviewCheckoutVoucherDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @ApiPropertyOptional({ example: 'GMV-2026-CHAOMUNG' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  couponCode?: string;

  @ApiPropertyOptional({ example: 'GMV-2026-CHAOMUNG' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  voucherCode?: string;
}

export class AppliedCheckoutVoucherDto {
  @ApiProperty({ example: 'f8fdc19c-7bbc-4d30-803d-ebde2f32f8bf' })
  userVoucherId: string;

  @ApiProperty({ example: '90bcc041-a75d-4076-b9f9-d0a93886193d' })
  voucherId: string;

  @ApiProperty({ example: '172a7b04-9b7d-4618-873f-6dbf547d980c' })
  voucherCodeId: string;

  @ApiProperty({ example: 'GMV-2026-CHAOMUNG' })
  code: string;

  @ApiProperty({ example: '********MUNG' })
  maskedCode: string;

  @ApiProperty({ example: 'Chào mừng 2026' })
  title: string;

  @ApiProperty({ enum: ['PERCENT', 'FIXED_VND'], example: 'PERCENT' })
  discountType: 'PERCENT' | 'FIXED_VND';

  @ApiProperty({ example: 10 })
  discountValue: number;

  @ApiPropertyOptional({ example: 20000, nullable: true })
  maxDiscountVnd: number | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  minOrderVnd: number | null;

  @ApiProperty({ example: 49000 })
  originalAmount: number;

  @ApiProperty({ example: 4900 })
  discountAmount: number;

  @ApiPropertyOptional({ example: 44100 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4410 })
  vatAmount?: number;

  @ApiProperty({ example: 48510 })
  finalAmount: number;

  @ApiProperty({ example: '2026-12-18T02:00:00.000Z' })
  validUntil: string;
}

export class PreviewCheckoutVoucherResponseDto {
  @ApiProperty({ example: true })
  valid: true;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Pro (Tháng)' })
  planName: string;

  @ApiProperty({ example: 49000 })
  originalAmount: number;

  @ApiProperty({ example: 4900 })
  discountAmount: number;

  @ApiProperty({ example: 44100 })
  subtotalAmount: number;

  @ApiProperty({ example: 0.1 })
  vatRate: number;

  @ApiProperty({ example: 4410 })
  vatAmount: number;

  @ApiProperty({ example: 48510 })
  finalAmount: number;

  @ApiProperty({ example: 'VND' })
  currency: 'VND';

  @ApiProperty({ example: false })
  isFreeAfterDiscount: boolean;

  @ApiProperty({ type: AppliedCheckoutVoucherDto })
  voucher: AppliedCheckoutVoucherDto;
}

export class GetCheckoutOrderQueryDto {
  @ApiPropertyOptional({ example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({ example: true })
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

  @ApiPropertyOptional({ example: 'https://app.giftmatch.vn/thanh-toan' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  returnUrl?: string;
}

export class CheckoutPaymentLinkDto {
  @ApiProperty({ example: 'PAYOS' })
  provider: string;

  @ApiPropertyOptional({ example: 1732700001234, nullable: true })
  payosOrderCode?: number | null;

  @ApiProperty({ example: '124c33293c43417ab7879e14c8d9eb18' })
  providerOrderRef: string;

  @ApiPropertyOptional({
    example: 'https://pay.payos.vn/web/124c33293c43417ab7879e14c8d9eb18',
    nullable: true,
  })
  checkoutUrl: string | null;

  @ApiProperty({
    example:
      'https://img.vietqr.io/image/970422-0000123456789-compact2.png?amount=49000',
  })
  qrCodeUrl: string;

  @ApiPropertyOptional({
    example: '00020101021238570010A000000727...',
    nullable: true,
    description: 'Chuỗi dữ liệu EMVCo QR từ payOS',
  })
  qrCode?: string | null;

  @ApiPropertyOptional({
    example:
      'https://img.vietqr.io/image/970422-0000123456789-compact2.png?amount=49000',
    nullable: true,
  })
  qrCodeImage?: string | null;

  @ApiPropertyOptional({ example: '0000123456789', nullable: true })
  qrAccount?: string | null;

  @ApiPropertyOptional({ example: 'GIFTMATCH PAYOS', nullable: true })
  accountName?: string | null;

  @ApiPropertyOptional({ example: '970422', nullable: true })
  bankName?: string | null;

  @ApiPropertyOptional({ example: '970422', nullable: true })
  bankBin?: string | null;

  @ApiPropertyOptional({ example: 'GM8K4P9X2A', nullable: true })
  referenceLabelCode?: string | null;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PRO GM8K4P9X2A',
    nullable: true,
  })
  transferContent?: string | null;

  @ApiProperty({ example: '2026-11-27T06:15:00.000Z' })
  expiresAt: string;

  @ApiProperty({ enum: ['LIVE', 'UAT_FIXTURE'], example: 'LIVE' })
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

  @ApiPropertyOptional({ example: 1732700001234, nullable: true })
  payosOrderCode?: number | null;

  @ApiProperty({ example: 7 })
  userId: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 'INITIAL', enum: ['INITIAL', 'RENEWAL'] })
  transactionType?: string;

  @ApiProperty({ example: 53900 })
  amount: number;

  @ApiPropertyOptional({ example: 49000 })
  originalAmount?: number;

  @ApiPropertyOptional({ example: 4900 })
  discountAmount?: number;

  @ApiPropertyOptional({ example: 49000 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4900 })
  vatAmount?: number;

  @ApiPropertyOptional({ type: AppliedCheckoutVoucherDto, nullable: true })
  appliedVoucher?: AppliedCheckoutVoucherDto | null;

  @ApiProperty({ example: 'VND' })
  currency: 'VND';

  @ApiProperty({ enum: SUPPORTED_PAYMENT_PROVIDERS, example: 'PAYOS' })
  provider: string;

  @ApiProperty({ enum: CHECKOUT_PAYMENT_METHODS, example: 'BANK_TRANSFER' })
  paymentMethod: CheckoutPaymentMethod;

  @ApiProperty({
    enum: ['PENDING', 'PAID', 'PAID_PENDING_SYNC'],
    example: 'PENDING',
  })
  status: 'PENDING' | 'PAID' | 'PAID_PENDING_SYNC';

  @ApiProperty({
    example: 'https://img.vietqr.io/image/970422-0000123456789-compact2.png',
  })
  qrCodeUrl: string;

  @ApiPropertyOptional({ example: '000201010212...', nullable: true })
  qrCode?: string | null;

  @ApiPropertyOptional({
    example: 'https://img.vietqr.io/image/970422-0000123456789-compact2.png',
    nullable: true,
  })
  qrCodeImage?: string | null;

  @ApiPropertyOptional({ example: '0000123456789', nullable: true })
  qrAccount?: string | null;

  @ApiPropertyOptional({ example: 'GIFTMATCH', nullable: true })
  accountName?: string | null;

  @ApiPropertyOptional({ example: '970422', nullable: true })
  bankName?: string | null;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PRO GM8K4P9X2A',
    nullable: true,
  })
  transferContent?: string | null;

  @ApiProperty({
    example: 'https://pay.payos.vn/web/124c33293c43417ab7879e14c8d9eb18',
    nullable: true,
  })
  checkoutUrl: string | null;

  @ApiProperty({ example: '2026-11-27T06:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-27T06:15:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: 'chk-pro-user7-20261127-01', nullable: true })
  idempotencyKey: string | null;

  @ApiProperty({
    example: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
  })
  requestFingerprint: string;

  @ApiProperty({ example: false })
  idempotentReplay: boolean;

  @ApiProperty({ example: false })
  autoRenew: boolean;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/thanh-toan',
    nullable: true,
  })
  returnUrl: string | null;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/thanh-toan',
    nullable: true,
  })
  cancelUrl: string | null;

  @ApiProperty({ description: 'Snapshot giá, gói, chu kỳ và version từ DB' })
  planSnapshot: SubscriptionEntitlementSnapshot;

  @ApiProperty({ type: CheckoutPaymentLinkDto, nullable: true })
  paymentLink: CheckoutPaymentLinkDto | null;
}

export class CheckoutOrderDetailResponseDto {
  @ApiProperty({ example: '00000000-0000-4000-8000-000000000001' })
  orderId: string;

  @ApiProperty({ example: 'GM7123456' })
  orderCode: string;

  @ApiPropertyOptional({ example: 1732700001234, nullable: true })
  payosOrderCode?: number | null;

  @ApiProperty({ example: 7 })
  userId: number;

  @ApiProperty({ example: 1, nullable: true })
  subscriptionId: number | null;

  @ApiProperty({ example: 2 })
  planId: number;

  @ApiProperty({ example: 'PRO_MONTHLY' })
  planCode: string;

  @ApiProperty({ example: 'Gói GiftMatch Pro (Tháng)' })
  planName: string;

  @ApiProperty({ enum: SUBSCRIPTION_TIERS, example: 'PRO' })
  tier: SubscriptionTier;

  @ApiProperty({ example: 'BANK_TRANSFER' })
  paymentMethod: string;

  @ApiProperty({ example: 'PAYOS' })
  provider: string;

  @ApiProperty({ example: 'INITIAL' })
  transactionType: string;

  @ApiProperty({ example: 53900 })
  amount: number;

  @ApiPropertyOptional({ example: 49000 })
  originalAmount?: number;

  @ApiPropertyOptional({ example: 4900 })
  discountAmount?: number;

  @ApiPropertyOptional({ example: 49000 })
  subtotalAmount?: number;

  @ApiPropertyOptional({ example: 0.1 })
  vatRate?: number;

  @ApiPropertyOptional({ example: 4900 })
  vatAmount?: number;

  @ApiPropertyOptional({ type: AppliedCheckoutVoucherDto, nullable: true })
  appliedVoucher?: AppliedCheckoutVoucherDto | null;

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

  @ApiProperty({ example: false })
  isVerifiedPaid: boolean;

  @ApiProperty({ example: false })
  subscriptionActivated: boolean;

  @ApiProperty({ example: false })
  autoRenew: boolean;

  @ApiProperty({
    example: 'https://img.vietqr.io/image/970422-0000123456789-compact2.png',
  })
  qrCodeUrl: string;

  @ApiPropertyOptional({ example: '000201010212...', nullable: true })
  qrCode?: string | null;

  @ApiPropertyOptional({
    example: 'https://img.vietqr.io/image/970422-0000123456789-compact2.png',
    nullable: true,
  })
  qrCodeImage?: string | null;

  @ApiPropertyOptional({ example: '0000123456789', nullable: true })
  qrAccount?: string | null;

  @ApiPropertyOptional({ example: 'GIFTMATCH', nullable: true })
  accountName?: string | null;

  @ApiPropertyOptional({ example: '970422', nullable: true })
  bankName?: string | null;

  @ApiPropertyOptional({
    example: 'GIFTMATCH PRO GM8K4P9X2A',
    nullable: true,
  })
  transferContent?: string | null;

  @ApiProperty({
    example: 'https://pay.payos.vn/web/124c33293c43417ab7879e14c8d9eb18',
    nullable: true,
  })
  checkoutUrl: string | null;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/thanh-toan',
    nullable: true,
  })
  returnUrl: string | null;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/thanh-toan',
    nullable: true,
  })
  cancelUrl: string | null;

  @ApiProperty({ example: 'chk-pro-user7-20261127-01', nullable: true })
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

  @ApiProperty({ type: CheckoutReconciliationInfoDto })
  reconciliation: CheckoutReconciliationInfoDto;

  @ApiProperty({ example: '2026-11-27T06:00:00.000Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-11-27T06:15:00.000Z', nullable: true })
  expiresAt: string | null;

  @ApiProperty({ example: null, nullable: true })
  paidAt: string | null;
}
