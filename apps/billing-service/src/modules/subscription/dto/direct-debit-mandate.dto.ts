import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export type DirectDebitMandateStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'REVOKED'
  | 'EXPIRED'
  | 'FAILED'
  | 'UNLINK_UNKNOWN';

export type DirectDebitActivationSource =
  | 'SIGNED_REGISTER_WEBHOOK'
  | 'PROVIDER_STATUS_API'
  | 'SIGNED_WEBHOOK_AND_STATUS_API';

export type DirectDebitChargeConfirmationState =
  | 'AWAITING_ACCOUNT_CONFIRMATION'
  | 'PROVIDER_MANAGED'
  | 'CONFIRMED_FOR_CURRENT_CYCLE'
  | 'NOT_APPLICABLE';

export class AuthorizeDirectDebitMandateDto {
  @ApiProperty({
    example: '970436',
    description:
      'Mã BIN ngân hàng chuỗi chữ số (6–12 ký tự, giữ nguyên chữ số 0 ở đầu nếu có, ví dụ 01201001). Bắt buộc thuộc danh sách ngân hàng Direct Debit đã chứng nhận.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  bankBin!: string;

  @ApiProperty({
    example: '0912345678',
    description:
      'Số điện thoại đăng ký uỷ quyền Direct Debit của chủ tài khoản (sẽ được mã hoá AES-256-GCM khi lưu trữ và chỉ trả về dạng mask).',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(24)
  phone!: string;

  @ApiProperty({
    example: 'https://app.giftmatch.vn/billing/direct-debit/return',
    description:
      'URL điều hướng sau khi xác thực trên cổng ngân hàng/Tingee (bắt buộc thuộc BILLING_RETURN_URL_ALLOWED_HOSTS). Lưu ý: redirect không bao giờ kích hoạt mandate.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  returnUrl!: string;

  @ApiPropertyOptional({
    example: 'NGUYEN VAN A',
    description: 'Tên chủ tài khoản (tuỳ chọn, lưu metadata đối soát).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  accountHolderName?: string;

  @ApiPropertyOptional({
    example: 'dd-auth-user1-20261109',
    description:
      'Khóa chống trùng yêu cầu khởi tạo uỷ quyền (có thể truyền qua header Idempotency-Key).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class AuthorizeDirectDebitMandateResponseDto {
  @ApiProperty({ example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' })
  mandateId!: string;

  @ApiProperty({ example: 'TINGEE', enum: ['TINGEE'] })
  provider!: 'TINGEE';

  @ApiProperty({ example: 'GMDDR-20261109-AB12CD34' })
  providerRequestId!: string;

  @ApiProperty({
    example: 'PENDING',
    enum: [
      'PENDING',
      'ACTIVE',
      'REVOKED',
      'EXPIRED',
      'FAILED',
      'UNLINK_UNKNOWN',
    ],
  })
  status!: DirectDebitMandateStatus;

  @ApiProperty({ example: '970436' })
  bankBin!: string;

  @ApiProperty({ example: 'VCB' })
  bankCode!: string;

  @ApiProperty({
    example: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)',
  })
  bankName!: string;

  @ApiProperty({
    example: '******5678',
    description: 'Số điện thoại đã che, tuyệt đối không lộ số gốc.',
  })
  maskedPhone!: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description: 'Số tài khoản đã che (4 ký tự cuối) sau khi xác nhận.',
  })
  maskedAccount!: string | null;

  @ApiPropertyOptional({
    example: 'https://uat-open-api.tingee.vn/direct-debit/authorize/req-1',
    nullable: true,
    description: 'URL xác thực uỷ quyền Direct Debit từ Tingee.',
  })
  authorizationUrl!: string | null;

  @ApiProperty({
    example: true,
    description:
      'Phản ánh việc ngân hàng/provider yêu cầu xác nhận chủ tài khoản cho từng lần thu hộ (không hứa hẹn auto-debit 100% không tương tác nếu ngân hàng yêu cầu OTP/xác nhận).',
  })
  requiresAccountConfirmationPerCharge!: boolean;

  @ApiProperty({
    example: 'AWAITING_ACCOUNT_CONFIRMATION',
    enum: [
      'AWAITING_ACCOUNT_CONFIRMATION',
      'PROVIDER_MANAGED',
      'CONFIRMED_FOR_CURRENT_CYCLE',
      'NOT_APPLICABLE',
    ],
  })
  chargeConfirmationState!: DirectDebitChargeConfirmationState;

  @ApiProperty({ example: false })
  requiresReconciliation!: boolean;

  @ApiProperty({ example: '2026-11-09T10:00:00.000Z' })
  createdAt!: string;

  @ApiPropertyOptional({
    example: '2026-11-09T10:30:00.000Z',
    nullable: true,
  })
  expiresAt!: string | null;

  @ApiProperty({ example: false })
  replayed!: boolean;
}

export class GetDirectDebitMandateStatusQueryDto {
  @ApiPropertyOptional({
    example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    description:
      'UUID của mandate cần kiểm tra (nếu bỏ trống sẽ lấy mandate mới nhất của user).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  mandateId?: string;

  @ApiPropertyOptional({
    example: 'GMDDR-20261109-AB12CD34',
    description: 'Mã yêu cầu khởi tạo gửi sang provider (`providerRequestId`).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  providerRequestId?: string;

  @ApiPropertyOptional({
    example: 'true',
    description:
      'Nếu đặt `true`, hệ thống sẽ truy vấn thêm `get-subscription-status` chính thức từ Tingee khi mandate đang `PENDING` hoặc `UNLINK_UNKNOWN`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  refreshFromProvider?: string;

  /**
   * Các query param có thể bị trình duyệt đính kèm khi redirect về từ cổng ngân hàng (`status`, `code`, `tokenRef`, `subscriptionId`).
   * Khai báo optional để không văng lỗi 400 validation khi FE truyền nguyên query string redirect,
   * nhưng tầng Service TUYỆT ĐỐI BỎ QUA và KHÔNG BAO GIỜ kích hoạt mandate từ các tham số này.
   */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  tokenRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  subscriptionId?: string;
}

export class DirectDebitMandateStatusResponseDto {
  @ApiProperty({ example: true })
  hasMandate!: boolean;

  @ApiPropertyOptional({
    example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    nullable: true,
  })
  mandateId!: string | null;

  @ApiPropertyOptional({
    example: 'TINGEE',
    enum: ['TINGEE'],
    nullable: true,
  })
  provider!: 'TINGEE' | null;

  @ApiPropertyOptional({
    example: 'GMDDR-20261109-AB12CD34',
    nullable: true,
  })
  providerRequestId!: string | null;

  @ApiProperty({
    example: 'ACTIVE',
    enum: [
      'NONE',
      'PENDING',
      'ACTIVE',
      'REVOKED',
      'EXPIRED',
      'FAILED',
      'UNLINK_UNKNOWN',
    ],
  })
  status!: DirectDebitMandateStatus | 'NONE';

  @ApiPropertyOptional({
    example: 'SIGNED_WEBHOOK_AND_STATUS_API',
    enum: [
      'SIGNED_REGISTER_WEBHOOK',
      'PROVIDER_STATUS_API',
      'SIGNED_WEBHOOK_AND_STATUS_API',
    ],
    nullable: true,
  })
  activationSource!: DirectDebitActivationSource | null;

  @ApiPropertyOptional({ example: '970436', nullable: true })
  bankBin!: string | null;

  @ApiPropertyOptional({ example: 'VCB', nullable: true })
  bankCode!: string | null;

  @ApiPropertyOptional({
    example: 'Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)',
    nullable: true,
  })
  bankName!: string | null;

  @ApiPropertyOptional({ example: '******5678', nullable: true })
  maskedPhone!: string | null;

  @ApiPropertyOptional({ example: '****6789', nullable: true })
  maskedAccount!: string | null;

  @ApiPropertyOptional({
    example: 'https://uat-open-api.tingee.vn/direct-debit/authorize/req-1',
    nullable: true,
  })
  authorizationUrl!: string | null;

  @ApiProperty({ example: true })
  requiresAccountConfirmationPerCharge!: boolean;

  @ApiProperty({
    example: 'AWAITING_ACCOUNT_CONFIRMATION',
    enum: [
      'AWAITING_ACCOUNT_CONFIRMATION',
      'PROVIDER_MANAGED',
      'CONFIRMED_FOR_CURRENT_CYCLE',
      'NOT_APPLICABLE',
    ],
  })
  chargeConfirmationState!: DirectDebitChargeConfirmationState;

  @ApiProperty({ example: false })
  requiresReconciliation!: boolean;

  @ApiPropertyOptional({ example: null, nullable: true })
  lastReconciliationError!: string | null;

  @ApiPropertyOptional({
    example: '2026-11-09T10:05:00.000Z',
    nullable: true,
  })
  activatedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  revokedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  expiresAt!: string | null;

  @ApiPropertyOptional({
    example: '2026-11-09T10:05:00.000Z',
    nullable: true,
  })
  updatedAt!: string | null;
}

export class UnlinkDirectDebitMandateDto {
  @ApiPropertyOptional({
    example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    description:
      'UUID của mandate cần huỷ liên kết (nếu không truyền sẽ huỷ mandate đang hoạt động của chính chủ user).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  mandateId?: string;

  @ApiPropertyOptional({
    example: 'USER_REQUESTED_UNLINK',
    description: 'Lý do huỷ liên kết Direct Debit.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}

export class UnlinkDirectDebitMandateResponseDto {
  @ApiProperty({ example: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d' })
  mandateId!: string;

  @ApiProperty({
    example: 'REVOKED',
    enum: ['REVOKED', 'UNLINK_UNKNOWN'],
  })
  status!: 'REVOKED' | 'UNLINK_UNKNOWN';

  @ApiProperty({ example: false })
  requiresReconciliation!: boolean;

  @ApiPropertyOptional({
    example: '2026-11-09T11:00:00.000Z',
    nullable: true,
  })
  revokedAt!: string | null;

  @ApiProperty({
    example: true,
    description:
      'Đã tắt tự động gia hạn (`auto_renew = false`) cho gói thuê bao hiện tại.',
  })
  autoRenewDisabled!: boolean;

  @ApiProperty({
    example: true,
    description:
      'Cam kết KHÔNG xoá hoặc thu hồi thời hạn gói thuê bao đã thanh toán.',
  })
  paidSubscriptionPreserved!: boolean;

  @ApiPropertyOptional({
    example: '2026-12-09T10:00:00.000Z',
    nullable: true,
    description: 'Thời hạn hiệu lực còn lại của gói thuê bao đã thanh toán.',
  })
  subscriptionExpiresAt!: string | null;

  @ApiProperty({
    example:
      'Đã huỷ liên kết thu hộ tự động Direct Debit. Gói thuê bao đã thanh toán vẫn giữ nguyên hiệu lực đến hết kỳ.',
  })
  message!: string;
}

export class TingeeDirectDebitWebhookDto {
  @ApiPropertyOptional({
    example: 'register',
    description:
      'Loại sự kiện webhook Tingee (`register` cho đăng ký uỷ quyền Direct Debit hoặc `transaction` cho giao dịch thu tiền).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  type?: string;

  @ApiPropertyOptional({
    example: 'register',
    description: 'Trường thay thế loại sự kiện nếu provider gửi `eventType`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  eventType?: string;

  @ApiPropertyOptional({ example: '00' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  code?: string;

  @ApiPropertyOptional({ example: 'Success' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  message?: string;

  @ApiPropertyOptional({ example: 'GMDDR-20261109-AB12CD34' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  requestId?: string;

  @ApiPropertyOptional({ example: 'GMDDR-20261109-AB12CD34' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  providerRequestId?: string;

  @ApiPropertyOptional({ example: 'sub-tingee-001' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  subscriptionId?: string;

  @ApiPropertyOptional({ example: 'tok-tingee-ref-001' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  tokenRef?: string;

  @ApiPropertyOptional({ example: 'ACTIVE' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  status?: string;

  @ApiPropertyOptional({ example: '970436' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  bankBin?: string;

  @ApiPropertyOptional({ example: 'VCB' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  bankCode?: string;

  @ApiPropertyOptional({ example: '****6789' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  maskedAccount?: string;

  @ApiPropertyOptional({ example: '****6789' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  accountNumber?: string;

  @ApiPropertyOptional({ example: 'NGUYEN VAN A' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  accountHolderName?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  requiresAccountConfirmationPerCharge?: boolean;

  @ApiPropertyOptional({ example: 'merchant-uat-1' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  merchantId?: string;

  @ApiPropertyOptional({ example: 'client-uat-1' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  clientId?: string;

  @ApiPropertyOptional({ example: 'TXN-TINGEE-001' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  transactionId?: string;

  @ApiPropertyOptional({ example: 'BILL-001' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  billId?: string;

  @ApiPropertyOptional({ example: 'GM-20261109-ABCD1234' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  orderCode?: string;

  @ApiPropertyOptional({ example: 'REF-001' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  referenceCode?: string;

  @ApiPropertyOptional({ example: 99000 })
  @IsOptional()
  amount?: number | string;

  @ApiPropertyOptional({ example: 'VND' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @ApiPropertyOptional({ example: '2026-11-09T10:05:00.000Z' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  paidAt?: string;

  @ApiPropertyOptional({ example: '20261109170500' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  transactionDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  additionalData?:
    | Array<{ name?: string; value?: string }>
    | Record<string, unknown>;

  @ApiPropertyOptional({ example: 'one-pay' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  partnerCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  payload?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  data?: Record<string, unknown>;
}
