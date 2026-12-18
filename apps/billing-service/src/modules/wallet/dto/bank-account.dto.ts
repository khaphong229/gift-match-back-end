import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

const parseOptionalBooleanFlag = (value: unknown): boolean | undefined => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1') {
      return true;
    }
    if (normalized === 'false' || normalized === '0') {
      return false;
    }
  }
  return Boolean(value);
};

export const BANK_ACCOUNT_DELETION_MODES = [
  'SOFT_DISABLED',
  'HARD_DELETED',
] as const;
export type BankAccountDeletionMode =
  (typeof BANK_ACCOUNT_DELETION_MODES)[number];

export const BANK_ACCOUNT_VERIFICATION_STATUSES = [
  'UNVERIFIED',
  'PENDING_PROVIDER',
  'VERIFIED',
  'FAILED',
] as const;
export type BankAccountVerificationStatus =
  (typeof BANK_ACCOUNT_VERIFICATION_STATUSES)[number];

export const BANK_ACCOUNT_STATUSES = ['ACTIVE', 'DISABLED'] as const;
export type BankAccountStatus = (typeof BANK_ACCOUNT_STATUSES)[number];

export const BANK_ACCOUNT_VERIFICATION_REASON_CODES = [
  'MATCHED',
  'ALREADY_VERIFIED',
  'ACCOUNT_NAME_MISMATCH',
  'BANK_ACCOUNT_NOT_FOUND',
  'PROVIDER_ACCOUNT_INVALID',
] as const;
export type BankAccountVerificationReasonCode =
  (typeof BANK_ACCOUNT_VERIFICATION_REASON_CODES)[number];

export class ListUserBankAccountsQueryDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: bỏ trống = lấy theo JWT của chủ ví; nếu gửi phải trùng với JWT sub (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: false,
    description:
      'Mặc định false (chỉ trả tài khoản ACTIVE); đặt true nếu muốn xem cả các tài khoản đã xóa mềm (DISABLED).',
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  includeDisabled?: boolean;
}

export class CreateUserBankAccountDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: nếu gửi phải trùng với userId trong JWT (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: '970422',
    description:
      'Mã BIN ngân hàng dạng chuỗi số (6-12 chữ số, bảo toàn chữ số 0 ở đầu).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  bankBIN?: string;

  @ApiPropertyOptional({
    example: '970422',
    description: 'Bí danh camelCase của bankBIN (dạng chuỗi số 6-12 chữ số).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  bankBin?: string;

  @ApiProperty({
    example: 'MB Bank',
    description: 'Tên ngân hàng thụ hưởng.',
  })
  @IsString()
  @MaxLength(120)
  bankName!: string;

  @ApiProperty({
    example: 'NGUYEN VAN A',
    description: 'Tên chủ tài khoản ngân hàng (viết hoa không dấu).',
  })
  @IsString()
  @MaxLength(120)
  accountName!: string;

  @ApiProperty({
    example: '00001234',
    description:
      'Số tài khoản ngân hàng thụ hưởng (sẽ được mã hóa AES-256-GCM at-rest ngay lập tức; không bao giờ ghi log hay trả lại dạng rõ).',
  })
  @IsString()
  @MaxLength(32)
  accountNumber!: string;

  @ApiPropertyOptional({
    example: 'bank-acc-create-01',
    description:
      'Khóa chống tạo trùng lặp tùy chọn (ngoài header Idempotency-Key).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class DeleteUserBankAccountQueryDto {
  @ApiPropertyOptional({
    example: false,
    description:
      'Đặt true để xóa hẳn bản ghi tài khoản ngân hàng khỏi danh sách của user (chỉ chặn khi còn lệnh rút tiền đang chờ xử lý; các snapshot lịch sử trên đơn rút tiền vẫn được bảo toàn).',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBooleanFlag(value))
  @IsBoolean()
  permanent?: boolean;
}

export class DeleteUserBankAccountBodyDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: nếu gửi phải trùng với userId trong JWT (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: 'Người dùng ngừng sử dụng tài khoản ngân hàng này',
    description:
      'Lý do vô hiệu hóa mềm hoặc xóa vĩnh viễn tài khoản ngân hàng.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  reason?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Đặt true để xóa hẳn bản ghi tài khoản ngân hàng (chỉ chặn khi còn lệnh rút tiền đang chờ xử lý; snapshot lịch sử trên đơn rút tiền vẫn được bảo toàn).',
  })
  @IsOptional()
  @Transform(({ value }) => parseOptionalBooleanFlag(value))
  @IsBoolean()
  permanent?: boolean;
}

export class VerifyUserBankAccountBodyDto {
  @ApiPropertyOptional({
    example: 7,
    description:
      'Tương thích ngược: nếu gửi phải trùng với userId trong JWT (chống IDOR).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiPropertyOptional({
    example: false,
    description:
      'Đặt true để buộc tra cứu lại với cổng ngân hàng ngay cả khi tài khoản đã ở trạng thái VERIFIED.',
  })
  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  forceRecheck?: boolean;
}

export class UserBankAccountItemDto {
  @ApiProperty({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description: 'UUID của bản ghi tài khoản ngân hàng.',
  })
  id!: string;

  @ApiProperty({
    example: 7,
    description: 'ID chủ sở hữu tài khoản ngân hàng.',
  })
  userId!: number;

  @ApiProperty({
    example: '970422',
    description: 'Mã BIN ngân hàng (bảo toàn chữ số 0 ở đầu).',
  })
  bankBIN!: string;

  @ApiProperty({
    example: '970422',
    description: 'Bí danh camelCase của bankBIN.',
  })
  bankBin!: string;

  @ApiProperty({
    example: 'MB Bank',
    description: 'Tên ngân hàng thụ hưởng.',
  })
  bankName!: string;

  @ApiPropertyOptional({
    example: 'MBBank',
    nullable: true,
    description: 'Tên viết tắt của ngân hàng thụ hưởng.',
  })
  shortName?: string | null;

  @ApiPropertyOptional({
    example: 'https://api.vietqr.io/img/MB.png',
    nullable: true,
    description: 'URL logo của ngân hàng thụ hưởng.',
  })
  logoUrl?: string | null;

  @ApiProperty({
    example: 'NGUYEN VAN A',
    description: 'Tên chủ tài khoản ngân hàng.',
  })
  accountName!: string;

  @ApiPropertyOptional({
    example: '00001234',
    description:
      'Số tài khoản ngân hàng đầy đủ trả về cho chính chủ sở hữu (bảo toàn chữ số 0 đầu; không bao giờ lộ bản mã hóa).',
  })
  accountNumber?: string;

  @ApiProperty({
    example: '****1234',
    description:
      'Số tài khoản đã che (4 chữ số cuối, giữ tương thích ngược với các luồng cũ).',
  })
  maskedAccount!: string;

  @ApiProperty({
    example: '1234',
    description: '4 chữ số cuối của tài khoản ngân hàng.',
  })
  last4!: string;

  @ApiProperty({
    example: '1234',
    description: 'Bí danh accountLast4 đồng bộ với withdrawal snapshot.',
  })
  accountLast4!: string;

  @ApiProperty({
    example: false,
    description:
      'Trạng thái đã xác minh chủ tài khoản bởi cổng thanh toán (mặc định FALSE; không tự gán TRUE khi provider chưa xác minh).',
  })
  isVerified!: boolean;

  @ApiProperty({
    example: 'UNVERIFIED',
    enum: BANK_ACCOUNT_VERIFICATION_STATUSES,
  })
  verificationStatus!: BankAccountVerificationStatus;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
  })
  verifiedAt!: string | null;

  @ApiProperty({
    example: 'ACTIVE',
    enum: BANK_ACCOUNT_STATUSES,
  })
  status!: BankAccountStatus;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description:
      'Thời điểm vô hiệu hóa mềm (soft disable); null nếu đang ACTIVE.',
  })
  disabledAt!: string | null;

  @ApiProperty({
    example: '2026-04-20T00:00:00.000Z',
  })
  createdAt!: string;

  @ApiProperty({
    example: '2026-04-20T00:00:00.000Z',
  })
  updatedAt!: string;
}

export class UserBankAccountListResponseDto {
  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: 1 })
  activeCount!: number;

  @ApiProperty({ example: 5 })
  maxAllowedActiveAccounts!: number;

  @ApiProperty({ type: () => [UserBankAccountItemDto] })
  items!: UserBankAccountItemDto[];
}

export class DeleteUserBankAccountResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  id!: string;

  @ApiProperty({ example: 7 })
  userId!: number;

  @ApiProperty({ example: '970422' })
  bankBIN!: string;

  @ApiProperty({ example: '970422' })
  bankBin!: string;

  @ApiProperty({ example: 'MB Bank' })
  bankName!: string;

  @ApiProperty({ example: 'NGUYEN VAN A' })
  accountName!: string;

  @ApiProperty({ example: '****1234' })
  maskedAccount!: string;

  @ApiProperty({ example: '1234' })
  last4!: string;

  @ApiProperty({ example: '1234' })
  accountLast4!: string;

  @ApiProperty({ example: 'DISABLED', enum: BANK_ACCOUNT_STATUSES })
  status!: BankAccountStatus;

  @ApiProperty({ example: '2026-04-20T01:00:00.000Z' })
  disabledAt!: string;

  @ApiProperty({
    example: 'SOFT_DISABLED',
    enum: BANK_ACCOUNT_DELETION_MODES,
    description:
      'Chế độ xóa thực tế đã áp dụng: SOFT_DISABLED (ngừng dùng) hoặc HARD_DELETED (xóa hẳn khỏi danh sách user).',
  })
  deletionMode!: BankAccountDeletionMode;

  @ApiProperty({
    example: false,
    description: 'True khi bản ghi đã bị xóa vĩnh viễn khỏi user_bank_account.',
  })
  deleted!: boolean;

  @ApiProperty({
    example: true,
    description:
      'Xác nhận toàn bộ snapshot rút tiền lịch sử trên coin_withdrawal_request vẫn được bảo toàn nguyên vẹn.',
  })
  historicalSnapshotsPreserved!: boolean;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class VerifyUserBankAccountResponseDto extends UserBankAccountItemDto {
  @ApiProperty({
    example: true,
    description:
      'True nếu tên chủ tài khoản khớp hoàn toàn với kết quả tra cứu từ cổng ngân hàng (verificationStatus = VERIFIED).',
  })
  verified!: boolean;

  @ApiPropertyOptional({
    example: 'VIETQR_NAPAS',
    nullable: true,
    description:
      'Cổng tra cứu tài khoản ngân hàng đã thực hiện đối chiếu (VIETQR_NAPAS).',
  })
  verificationProvider!: string | null;

  @ApiProperty({
    example: 'MATCHED',
    enum: BANK_ACCOUNT_VERIFICATION_REASON_CODES,
    description: 'Mã lý do kết quả xác minh từ nhà cung cấp.',
  })
  verificationReasonCode!: BankAccountVerificationReasonCode;

  @ApiProperty({
    example: 'Xác minh thành công chủ tài khoản ngân hàng qua cổng thanh toán.',
    description:
      'Thông báo thân thiện cho người dùng (không chứa số tài khoản gốc).',
  })
  verificationMessage!: string;

  @ApiProperty({
    example: '2026-11-19T09:00:00.000Z',
    description: 'Thời điểm hoàn tất kiểm tra với cổng ngân hàng.',
  })
  checkedAt!: string;
}

export class WalletSupportedBankItemDto {
  @ApiProperty({
    example: '970422',
    description:
      'Mã BIN ngân hàng được Admin cấu hình cho phép (giữ nguyên chữ số 0 đầu).',
  })
  bankBIN!: string;

  @ApiProperty({
    example: '970422',
    description: 'Bí danh camelCase của bankBIN.',
  })
  bankBin!: string;

  @ApiProperty({
    example: 'MB',
    description: 'Mã viết tắt ngân hàng.',
  })
  bankCode!: string;

  @ApiProperty({
    example: 'Ngân hàng TMCP Quân Đội',
    description: 'Tên đầy đủ của ngân hàng.',
  })
  bankName!: string;

  @ApiPropertyOptional({
    example: 'MB Bank',
    nullable: true,
    description: 'Tên thương hiệu ngắn gọn hiển thị cho người dùng.',
  })
  shortName!: string | null;

  @ApiPropertyOptional({
    example: 'https://cdn.giftmatch.vn/banks/mb.png',
    nullable: true,
    description: 'Logo ngân hàng (HTTPS URL an toàn nếu có).',
  })
  logoUrl!: string | null;

  @ApiProperty({
    example: 'VIETQR',
    description: 'Nguồn danh bạ ngân hàng (VIETQR / PAYOS).',
  })
  provider!: string;

  @ApiProperty({
    example: 1,
    description: 'Thứ tự ưu tiên hiển thị do Admin cấu hình.',
  })
  displayOrder!: number;
}

export class LookupUserBankAccountDto {
  @ApiPropertyOptional({
    example: '970422',
    description:
      'Mã BIN ngân hàng dạng chuỗi số (6-12 chữ số, bảo toàn chữ số 0 ở đầu).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  bankBIN?: string;

  @ApiPropertyOptional({
    example: '970422',
    description: 'Bí danh camelCase của bankBIN.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  bankBin?: string;

  @ApiProperty({
    example: '0000123456',
    description:
      'Số tài khoản ngân hàng cần tra cứu tên chủ tài khoản qua VietQR.',
  })
  @IsString()
  @MaxLength(32)
  accountNumber!: string;

  @ApiProperty({
    example: 'NGUYEN VAN A',
    description:
      'Tên chủ tài khoản ngân hàng (in hoa không dấu, bắt buộc nhập đầy đủ để đối chiếu khi tra cứu).',
  })
  @IsString()
  @MaxLength(120)
  accountName!: string;
}

export class LookupUserBankAccountResponseDto {
  @ApiProperty({ example: true })
  found!: boolean;

  @ApiProperty({
    example: true,
    description:
      'True khi số tài khoản tồn tại tại ngân hàng đã chọn và tên chủ tài khoản trùng khớp hoàn toàn.',
  })
  matched!: boolean;

  @ApiProperty({ example: '970422' })
  bankBIN!: string;

  @ApiProperty({ example: '970422' })
  bankBin!: string;

  @ApiPropertyOptional({ example: 'MB Bank', nullable: true })
  bankName!: string | null;

  @ApiPropertyOptional({ example: 'NGUYEN VAN A', nullable: true })
  accountName!: string | null;

  @ApiProperty({ example: 'VIETQR_NAPAS' })
  provider!: 'VIETQR_NAPAS';

  @ApiProperty({
    enum: ['FOUND', 'BANK_ACCOUNT_NOT_FOUND', 'ACCOUNT_NAME_MISMATCH'],
    example: 'FOUND',
  })
  reasonCode!: 'FOUND' | 'BANK_ACCOUNT_NOT_FOUND' | 'ACCOUNT_NAME_MISMATCH';

  @ApiProperty({
    example: 'Đã tra cứu được tên chủ tài khoản ngân hàng qua VietQR.',
  })
  message!: string;

  @ApiProperty({ example: '2026-11-27T09:00:00.000Z' })
  checkedAt!: string;
}

export class WalletSupportedBankListResponseDto {
  @ApiProperty({
    example: true,
    description:
      'Cho biết danh sách ngân hàng Admin cấu hình đang được bắt buộc kiểm tra khi khách hàng thêm tài khoản ngân hàng thụ hưởng.',
  })
  enforced!: boolean;

  @ApiProperty({
    example: 2,
    description: 'Tổng số ngân hàng đang được Admin bật cho phép liên kết.',
  })
  total!: number;

  @ApiProperty({ type: () => [WalletSupportedBankItemDto] })
  items!: WalletSupportedBankItemDto[];
}

/**
 * Snapshot bất biến của tài khoản ngân hàng thụ hưởng được chụp khi tạo lệnh rút tiền (`withdrawal_request`).
 * Lưu `account_number_encrypted` (`enc:v1:...`) và `account_last4` để phục vụ đối soát/chi hộ nội bộ,
 * tuyệt đối không lưu số tài khoản rõ (plaintext) và không bị mất khi user xóa mềm tài khoản ngân hàng.
 */
export interface WithdrawalBankRecipientSnapshot {
  bankAccountId: string;
  ownerUserId: number;
  bankBIN: string;
  bankBin: string;
  bankName: string;
  accountName: string;
  accountNumberEncrypted: string;
  accountLast4: string;
  last4: string;
  maskedAccount: string;
  isVerified: boolean;
  verificationStatus: BankAccountVerificationStatus;
  snapshotAt: string;
}
