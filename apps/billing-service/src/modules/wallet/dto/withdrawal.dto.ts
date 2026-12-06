import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { AdminEnrichedUserSummaryDto } from '../../../common/utils/user-profile-enrichment.util';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const WITHDRAWAL_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'AUTO_REJECTED',
  'PROCESSING_PAYOUT',
  'PAID',
  'FAILED',
  'CANCELLED',
] as const;

export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];

export const WITHDRAWAL_PAYOUT_METHODS = ['AUTO', 'MANUAL'] as const;

export type WithdrawalPayoutMethod = (typeof WITHDRAWAL_PAYOUT_METHODS)[number];

export class CreateWithdrawalRequestDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'ID người dùng (tùy chọn cho tương thích ngược; nếu truyền phải khớp tuyệt đối với JWT sub)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  userId?: number;

  @ApiProperty({
    example: '77777777-7777-4777-8777-777777777771',
    description: 'UUID của báo giá quy đổi Coin sang VNĐ còn hiệu lực',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  quoteId!: string;

  @ApiProperty({
    example: '88888888-8888-4888-8888-888888888881',
    description:
      'UUID của tài khoản ngân hàng thụ hưởng đang ACTIVE của chính chủ ví',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  bankAccountId!: string;

  @ApiPropertyOptional({
    example: 'withdraw-req-20260420-001',
    description:
      'Khóa chống bấm đúp (Idempotency-Key) tùy chọn trong body hoặc truyền qua header Idempotency-Key',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class ListWithdrawalsQueryDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'ID người dùng (tùy chọn; bắt buộc khớp với JWT sub để chống IDOR)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  userId?: number;

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (bắt đầu từ 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (1..50)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    description: 'Lọc theo trạng thái yêu cầu rút tiền',
  })
  @IsOptional()
  @IsString()
  @IsIn(WITHDRAWAL_STATUSES)
  status?: WithdrawalStatus;
}

export class GetWithdrawalDetailQueryDto {
  @ApiPropertyOptional({
    example: 2,
    description:
      'ID người dùng (tùy chọn; bắt buộc khớp với JWT sub để chống IDOR)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  userId?: number;
}

export class WithdrawalBankSnapshotPublicDto {
  @ApiProperty({ example: '88888888-8888-4888-8888-888888888881' })
  bankAccountId!: string;

  @ApiProperty({ example: '970436' })
  bankBIN!: string;

  @ApiProperty({ example: '970436' })
  bankBin!: string;

  @ApiProperty({ example: 'Vietcombank' })
  bankName!: string;

  @ApiProperty({ example: 'NGUYEN VAN PHUC' })
  accountName!: string;

  @ApiProperty({
    example: '******6789',
    description: 'Số tài khoản đã che; tuyệt đối không trả số tài khoản đầy đủ',
  })
  maskedAccount!: string;

  @ApiProperty({ example: '6789' })
  last4!: string;

  @ApiProperty({ example: '6789' })
  accountLast4!: string;

  @ApiProperty({ example: false })
  isVerified!: boolean;

  @ApiProperty({ example: 'UNVERIFIED' })
  verificationStatus!: string;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  snapshotAt!: string;
}

export class WithdrawalTimelineEntryDto {
  @ApiProperty({ enum: WITHDRAWAL_STATUSES, example: 'PENDING' })
  status!: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 'Chờ duyệt',
    description: 'Nhãn trạng thái tiếng Việt hiển thị cho người dùng',
  })
  statusLabel?: string;

  @ApiProperty({
    example: 'Tạo yêu cầu rút tiền & tạm giữ xu',
    description: 'Tiêu đề tiếng Việt của mốc tiến trình xử lý',
  })
  action!: string;

  @ApiPropertyOptional({
    example: 'WITHDRAWAL_CREATED_AND_COIN_LOCKED',
    description: 'Mã sự kiện kỹ thuật gốc phục vụ đối soát',
  })
  actionCode?: string;

  @ApiPropertyOptional({
    example: 'Tạo yêu cầu rút tiền & tạm giữ xu',
    description: 'Nhãn tiếng Việt đầy đủ của sự kiện',
  })
  actionLabel?: string;

  @ApiPropertyOptional({
    example:
      'Đã tạm giữ 100.000 xu và chuyển sang chờ quản trị viên xét duyệt.',
    nullable: true,
  })
  note!: string | null;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  at!: string;
}

export class WithdrawalWalletBalanceSnapshotDto {
  @ApiProperty({ example: 200 })
  availableCoin!: number;

  @ApiProperty({ example: 100 })
  lockedCoin!: number;

  @ApiProperty({ example: 300 })
  totalCoin!: number;
}

export class WithdrawalItemDto {
  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  id!: string;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  withdrawalId!: string;

  @ApiProperty({ example: 2 })
  userId!: number;

  @ApiProperty({ example: '77777777-7777-4777-8777-777777777771' })
  quoteId!: string;

  @ApiProperty({ example: '88888888-8888-4888-8888-888888888881' })
  bankAccountId!: string;

  @ApiProperty({ example: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' })
  reservationId!: string;

  @ApiProperty({ example: 100 })
  coinAmount!: number;

  @ApiProperty({ example: 1 })
  rateVersion!: number;

  @ApiProperty({ example: 1 })
  coinUnit!: number;

  @ApiProperty({ example: 1000 })
  vndUnit!: number;

  @ApiProperty({ example: 100000 })
  grossVnd!: number;

  @ApiProperty({ example: 0 })
  feeVnd!: number;

  @ApiProperty({ example: 100000 })
  netVnd!: number;

  @ApiProperty({ enum: WITHDRAWAL_STATUSES, example: 'PENDING' })
  status!: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 'Chờ duyệt',
    description: 'Nhãn trạng thái tiếng Việt hiển thị cho người dùng',
  })
  statusLabel?: string;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_PAYOUT_METHODS,
    example: 'MANUAL',
    nullable: true,
    description:
      'Phương thức chuyển khoản chi trả: AUTO (chi hộ tự động payOS) hoặc MANUAL (Admin chuyển khoản thủ công); null nếu chưa phát sinh lệnh chi',
  })
  payoutMethod?: WithdrawalPayoutMethod | null;

  @ApiPropertyOptional({
    example: 'Thủ công',
    nullable: true,
    description:
      'Nhãn tiếng Việt của phương thức chuyển khoản (Tự động (payOS) / Thủ công)',
  })
  payoutMethodLabel?: string | null;

  @ApiProperty({ example: true })
  coinLocked!: boolean;

  @ApiProperty({ example: 100 })
  lockedCoinDelta!: number;

  @ApiProperty({ type: WithdrawalWalletBalanceSnapshotDto })
  walletBalance!: WithdrawalWalletBalanceSnapshotDto;

  @ApiProperty({ type: WithdrawalBankSnapshotPublicDto })
  bankAccountSnapshot!: WithdrawalBankSnapshotPublicDto;

  @ApiProperty({ type: [WithdrawalTimelineEntryDto] })
  timeline!: WithdrawalTimelineEntryDto[];

  @ApiPropertyOptional({ example: null, nullable: true })
  rejectReason!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  reviewedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  completedAt!: string | null;

  @ApiPropertyOptional({
    example: '2026-04-20T10:15:00.000Z',
    nullable: true,
    description: 'Thời điểm hoàn tất chuyển tiền thành công cho người dùng',
  })
  paidAt?: string | null;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description:
      'Mốc thời gian hết hạn chờ duyệt PENDING (nếu chính sách pendingAutoRejectAfterHours đã được Admin cấu hình)',
  })
  pendingExpireAt?: string | null;

  @ApiProperty({
    example: false,
    description:
      'Luôn false khi mới tạo yêu cầu (PENDING) — không tự động chuyển khoản ngân hàng thật khi chưa được Admin phê duyệt',
  })
  payoutExecuted!: boolean;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-04-20T09:00:00.000Z' })
  updatedAt!: string;
}

export class WithdrawalListMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({ example: false })
  hasNext!: boolean;

  @ApiProperty({ example: false })
  hasPrev!: boolean;
}

export class WithdrawalListResponseDto {
  @ApiProperty({ example: 2 })
  userId!: number;

  @ApiProperty({ type: [WithdrawalItemDto] })
  items!: WithdrawalItemDto[];

  @ApiProperty({ type: WithdrawalListMetaDto })
  meta!: WithdrawalListMetaDto;
}

export class AdminListWithdrawalsQueryDto {
  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Trang hiện tại (bắt đầu từ 1)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({
    example: 20,
    default: 20,
    description: 'Số bản ghi mỗi trang (1..100)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    description: 'Lọc theo trạng thái yêu cầu rút tiền',
  })
  @IsOptional()
  @IsString()
  @IsIn(WITHDRAWAL_STATUSES)
  status?: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 2,
    description: 'Lọc theo ID người dùng',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  userId?: number;

  @ApiPropertyOptional({
    example: '99999999',
    description:
      'Từ khóa tìm kiếm theo mã rút tiền (id) hoặc mã tham chiếu chuyển khoản (bankTransferReference)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class AdminApproveWithdrawalDto {
  @ApiPropertyOptional({
    example: 'Hợp lệ, đã kiểm tra nguồn Coin và tài khoản thụ hưởng.',
    description: 'Ghi chú/lý do duyệt yêu cầu rút tiền',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: 'Hợp lệ, chuyển sang hàng đợi chi trả.',
    description: 'Ghi chú bổ sung (bí danh của reason)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    example: 'PENDING',
    description:
      'Trạng thái kỳ vọng trước khi chuyển (optimistic check; bắt buộc là PENDING)',
  })
  @IsOptional()
  @IsString()
  @IsIn(WITHDRAWAL_STATUSES)
  expectedStatus?: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản bản ghi kỳ vọng (optimistic locking chống ghi đè đồng thời)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;

  @ApiPropertyOptional({
    example: false,
    description:
      'Nếu đặt true, chỉ chuyển PENDING -> APPROVED mà không tự động kích hoạt chi hộ payOS Payout ngay lập tức (chỉ dùng cho ngoại lệ kiểm toán).',
  })
  @IsOptional()
  @IsBoolean()
  skipAutoPayout?: boolean;
}

export class AdminRejectWithdrawalDto {
  @ApiProperty({
    example:
      'Thông tin tên chủ tài khoản ngân hàng không khớp với hồ sơ xác minh.',
    description:
      'Lý do từ chối yêu cầu rút tiền (bắt buộc khi chuyển PENDING -> REJECTED)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({
    example: 'Đã hoàn khóa Coin về số dư khả dụng.',
    description: 'Ghi chú bổ sung khi từ chối',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    example: 'PENDING',
    description:
      'Trạng thái kỳ vọng trước khi từ chối (chỉ hợp lệ khi đang PENDING)',
  })
  @IsOptional()
  @IsString()
  @IsIn(WITHDRAWAL_STATUSES)
  expectedStatus?: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Phiên bản bản ghi kỳ vọng (optimistic locking chống ghi đè đồng thời)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class AdminStartPayoutWithdrawalDto {
  @ApiPropertyOptional({
    example: 'Bắt đầu phiên chuyển khoản ngân hàng thủ công.',
    description:
      'Ghi chú/lý do bắt đầu chi trả (APPROVED -> PROCESSING_PAYOUT)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: 'Admin mở app ngân hàng để chuyển khoản theo snapshot.',
    description: 'Ghi chú bổ sung',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    example: 'PAYOS',
    description:
      'Kênh chi trả (ưu tiên PAYOS chi hộ tự động khi đã cấu hình; hỗ trợ MANUAL_BANK_TRANSFER cho ngoại lệ kiểm toán)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  payoutChannel?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Nếu đặt true, buộc chuyển sang phiên chi trả thủ công có kiểm toán thay vì gọi chi hộ tự động payOS Payout.',
  })
  @IsOptional()
  @IsBoolean()
  manualFallback?: boolean;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    example: 'APPROVED',
    description:
      'Trạng thái kỳ vọng trước khi bắt đầu chi trả (bắt buộc là APPROVED)',
  })
  @IsOptional()
  @IsString()
  @IsIn(WITHDRAWAL_STATUSES)
  expectedStatus?: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 2,
    description:
      'Phiên bản bản ghi kỳ vọng (optimistic locking chống ghi đè đồng thời)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class AdminMarkPaidWithdrawalDto {
  @ApiProperty({
    example: 'VCB-FT2611099887766',
    description:
      'Mã tham chiếu giao dịch chuyển khoản ngân hàng duy nhất (unique bankTransferReference)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  bankTransferReference!: string;

  @ApiProperty({
    example: '2026-04-20T10:15:00.000Z',
    description:
      'Thời điểm thực tế Admin đã chuyển khoản thành công ngoài hệ thống (ISO 8601)',
  })
  @IsDateString()
  @IsNotEmpty()
  paidAt!: string;

  @ApiProperty({
    example: {
      receiptUrl: 'https://cdn.giftmatch.vn/payouts/vcb-ft2611099887766.png',
      adminBankName: 'Vietcombank',
      confirmedManualBankTransfer: true,
    },
    description:
      'Bằng chứng đã chuyển khoản ngoài hệ thống từ ngân hàng của Admin sang ngân hàng của User (chuỗi UNC/URL hoặc object metadata)',
  })
  @IsNotEmpty()
  evidence!: string | Record<string, unknown>;

  @ApiPropertyOptional({
    example: 'Đã chuyển khoản 100.000đ qua Vietcombank Digibank.',
    description: 'Lý do/ghi chú xác nhận hoàn tất chi trả',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: 'Khớp số tiền netVnd và tên chủ tài khoản.',
    description: 'Ghi chú bổ sung',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    example: true,
    default: true,
    description:
      'Xác nhận tường minh rằng Admin đã chuyển khoản thủ công ngoài hệ thống (nếu truyền false sẽ bị từ chối)',
  })
  @IsOptional()
  @IsBoolean()
  confirmedManualBankTransfer?: boolean;

  @ApiPropertyOptional({
    enum: ['SUCCEEDED', 'UNCERTAIN'],
    example: 'SUCCEEDED',
    description:
      'Kết quả sau khi thao tác chuyển khoản; nếu UNCERTAIN (lỗi mơ hồ sau bước chuyển tiền) hệ thống giữ trạng thái PROCESSING_PAYOUT chờ đối soát, tuyệt đối không giả lập PAID và không unlock Coin',
  })
  @IsOptional()
  @IsString()
  @IsIn(['SUCCEEDED', 'UNCERTAIN'])
  transferOutcome?: 'SUCCEEDED' | 'UNCERTAIN';

  @ApiPropertyOptional({
    example: false,
    description:
      'Cờ báo hiệu trạng thái chuyển tiền ngân hàng đang mơ hồ/chưa chắc chắn sau khi gửi lệnh; giữ nguyên PROCESSING_PAYOUT để đối soát',
  })
  @IsOptional()
  @IsBoolean()
  ambiguousAfterTransfer?: boolean;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    example: 'PROCESSING_PAYOUT',
    description:
      'Trạng thái kỳ vọng trước khi đánh dấu đã chi trả (bắt buộc là PROCESSING_PAYOUT)',
  })
  @IsOptional()
  @IsString()
  @IsIn(WITHDRAWAL_STATUSES)
  expectedStatus?: WithdrawalStatus;

  @ApiPropertyOptional({
    example: 3,
    description:
      'Phiên bản bản ghi kỳ vọng (optimistic locking chống ghi đè đồng thời)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class AdminPayoutTransactionSnapshotDto {
  @ApiProperty({ example: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1' })
  id!: string;

  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  withdrawalId!: string;

  @ApiProperty({ example: 'MANUAL_BANK_TRANSFER' })
  provider!: string;

  @ApiPropertyOptional({ example: 'VCB-FT2611099887766', nullable: true })
  providerTxId!: string | null;

  @ApiPropertyOptional({ example: 'VCB-FT2611099887766', nullable: true })
  bankTransferReference!: string | null;

  @ApiProperty({ example: 100000 })
  amountVnd!: number;

  @ApiProperty({ example: 'SUCCEEDED' })
  status!: string;

  @ApiProperty({ type: WithdrawalBankSnapshotPublicDto })
  beneficiarySnapshot!: WithdrawalBankSnapshotPublicDto;

  @ApiPropertyOptional({ example: null, nullable: true })
  errorCode!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  errorMessage!: string | null;

  @ApiPropertyOptional({ example: '2026-04-20T10:10:00.000Z', nullable: true })
  initiatedAt!: string | null;

  @ApiPropertyOptional({ example: '2026-04-20T10:15:00.000Z', nullable: true })
  completedAt!: string | null;
}

export class AdminWithdrawalAuditEntryDto {
  @ApiProperty({ enum: WITHDRAWAL_STATUSES, example: 'APPROVED' })
  status!: WithdrawalStatus;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    example: 'PENDING',
    nullable: true,
  })
  fromStatus!: WithdrawalStatus | null;

  @ApiProperty({ enum: WITHDRAWAL_STATUSES, example: 'APPROVED' })
  toStatus!: WithdrawalStatus;

  @ApiProperty({ example: 'ADMIN_APPROVED_WITHDRAWAL' })
  action!: string;

  @ApiPropertyOptional({
    example: 'Quản trị viên phê duyệt yêu cầu',
    description: 'Nhãn tiếng Việt của hành động đối soát',
  })
  actionLabel?: string;

  @ApiPropertyOptional({
    example: 'Đã duyệt',
    description: 'Nhãn trạng thái tiếng Việt',
  })
  statusLabel?: string;

  @ApiPropertyOptional({ example: 1, nullable: true })
  actorAdminId!: number | null;

  @ApiPropertyOptional({
    example: 'ADMIN',
    nullable: true,
    description: 'Loại tác nhân thực hiện (ADMIN hoặc SYSTEM_JOB)',
  })
  actorType?: string | null;

  @ApiPropertyOptional({
    example: 'SYSTEM:WITHDRAWAL_AUTO_REJECT_JOB',
    nullable: true,
    description: 'Định danh tác nhân hệ thống hoặc Admin',
  })
  actorId?: string | null;

  @ApiPropertyOptional({
    example: 'Hợp lệ, đã kiểm tra nguồn Coin và tài khoản thụ hưởng.',
    nullable: true,
  })
  reason!: string | null;

  @ApiPropertyOptional({
    example: 'Hợp lệ, đã kiểm tra nguồn Coin và tài khoản thụ hưởng.',
    nullable: true,
  })
  note!: string | null;

  @ApiProperty({ example: '2026-04-20T10:00:00.000Z' })
  at!: string;
}

export class AdminWithdrawalItemDto extends WithdrawalItemDto {
  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Phúc Mai', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiPropertyOptional({ example: 1, nullable: true })
  reviewedByAdminId!: number | null;

  @ApiPropertyOptional({ example: '2026-04-20T10:15:00.000Z', nullable: true })
  paidAt!: string | null;

  @ApiPropertyOptional({ example: 'VCB-FT2611099887766', nullable: true })
  bankTransferReference!: string | null;

  @ApiPropertyOptional({ nullable: true })
  payoutEvidence!: Record<string, unknown> | null;

  @ApiPropertyOptional({
    example:
      'https://res.cloudinary.com/demo/image/upload/v1796446184/giftmatch/withdrawal-bills/bill.png',
    nullable: true,
    description:
      'URL hình ảnh bill/chứng từ đã chuyển khoản thủ công (CHỈ lưu và trả về cho Admin, tuyệt đối không trả cho người dùng)',
  })
  billImageUrl?: string | null;

  @ApiPropertyOptional({ example: '501', nullable: true })
  captureLedgerId!: string | null;

  @ApiProperty({
    example: false,
    description:
      'Lệnh đã được Admin APPROVED sẽ không bao giờ bị auto-reject bởi tiến trình tự động',
  })
  autoRejectEligible!: boolean;

  @ApiPropertyOptional({
    type: AdminPayoutTransactionSnapshotDto,
    nullable: true,
  })
  payoutTransaction!: AdminPayoutTransactionSnapshotDto | null;

  @ApiProperty({ type: [AdminWithdrawalAuditEntryDto] })
  auditTrail!: AdminWithdrawalAuditEntryDto[];

  @ApiPropertyOptional({
    example: 'billing_db.coin_withdrawal_request',
    description:
      'Bảng dữ liệu nguồn sự thật (Source of Truth) trong billing_db',
  })
  sourceOfTruth?: string;
}

export class AdminWithdrawalListResponseDto {
  @ApiProperty({ type: [AdminWithdrawalItemDto] })
  items!: AdminWithdrawalItemDto[];

  @ApiProperty({ type: WithdrawalListMetaDto })
  meta!: WithdrawalListMetaDto;
}

export class AdminManualTransferInfoResponseDto {
  @ApiProperty({ example: '99999999-9999-4999-8999-999999999991' })
  withdrawalId!: string;

  @ApiProperty({ example: 2 })
  userId!: number;

  @ApiPropertyOptional({ type: AdminEnrichedUserSummaryDto, nullable: true })
  user?: AdminEnrichedUserSummaryDto | null;

  @ApiPropertyOptional({ example: 'Admin Phong', nullable: true })
  userFullName?: string | null;

  @ApiPropertyOptional({ example: 'admin@giftmatch.vn', nullable: true })
  userEmail?: string | null;

  @ApiProperty({ enum: WITHDRAWAL_STATUSES, example: 'PENDING' })
  status!: WithdrawalStatus;

  @ApiProperty({ example: 'Chờ duyệt' })
  statusLabel!: string;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ example: 100000 })
  coinAmount!: number;

  @ApiProperty({ example: 100000 })
  grossVnd!: number;

  @ApiProperty({ example: 0 })
  feeVnd!: number;

  @ApiProperty({ example: 100000 })
  netVnd!: number;

  @ApiProperty({ example: '970422' })
  bankBIN!: string;

  @ApiPropertyOptional({ example: 'MB', nullable: true })
  bankCode!: string | null;

  @ApiProperty({ example: 'Ngân hàng TMCP Quân Đội' })
  bankName!: string;

  @ApiProperty({
    example: '09876547777',
    description:
      'Số tài khoản thụ hưởng thực tế (chỉ trả cho Admin khi mở luồng chuyển khoản thủ công VietQR và có ghi audit log)',
  })
  accountNumber!: string;

  @ApiProperty({ example: '****7777' })
  maskedAccount!: string;

  @ApiProperty({ example: 'MAI DINH PHUC' })
  accountName!: string;

  @ApiProperty({ example: 'GIFTMATCH RUTCOIN WDE8BAE457C0' })
  transferContent!: string;

  @ApiProperty({ example: 'MANUAL-E8BAE457C0' })
  suggestedBankTransferReference!: string;

  @ApiProperty({
    example:
      'https://img.vietqr.io/image/970422-09876547777-compact2.png?amount=100000&addInfo=GIFTMATCH+RUTCOIN+WDE8BAE457C0&accountName=MAI+DINH+PHUC',
    description:
      'Đường dẫn ảnh VietQR chuẩn NAPAS 247 đã gắn sẵn số tài khoản, đúng số tiền thực nhận và nội dung chuyển khoản',
  })
  vietQrImageUrl!: string;

  @ApiProperty({ enum: WITHDRAWAL_PAYOUT_METHODS, example: 'MANUAL' })
  payoutMethod!: 'MANUAL';

  @ApiProperty({ example: 'Thủ công' })
  payoutMethodLabel!: string;
}

export class AdminConfirmManualTransferDto {
  @ApiPropertyOptional({
    example: 'MB-FT2612050001',
    description:
      'Mã giao dịch / mã tham chiếu ngân hàng sau khi Admin chuyển khoản (nếu bỏ trống hệ thống sẽ tự sinh mã duy nhất)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsString()
  @MaxLength(120)
  bankTransferReference?: string;

  @ApiPropertyOptional({
    example: '2026-12-05T11:55:00.000Z',
    description:
      'Thời điểm chuyển khoản thành công (ISO 8601; nếu bỏ trống mặc định là thời điểm xác nhận)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsDateString()
  paidAt?: string;

  @ApiPropertyOptional({
    example: 'Đã chuyển khoản thủ công qua VietQR MB Bank.',
    description: 'Ghi chú nội bộ / lý do xác nhận của Admin',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    example: 'Đã chuyển khoản thủ công qua VietQR MB Bank.',
    description: 'Alias cho note (tương thích ngược)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsString()
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({
    example: 1,
    description:
      'Version kỳ vọng của đơn rút để kiểm tra optimistic concurrency',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion?: number;
}

export class RunWithdrawalAutoRejectJobDto {
  @ApiPropertyOptional({
    example: '2026-04-21T10:00:00.000Z',
    description:
      'Mốc thời gian đánh giá quá hạn (ISO 8601; mặc định thời điểm hiện tại)',
  })
  @IsOptional()
  @IsDateString()
  asOf?: string;

  @ApiPropertyOptional({
    example: 50,
    default: 50,
    description: 'Số lượng tối đa lệnh PENDING quá hạn xử lý mỗi lượt (1..200)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  batchSize?: number;

  @ApiPropertyOptional({
    example: 'billing-worker-1',
    description:
      'Định danh instance worker để giữ lease DB chống chạy trùng giữa nhiều instance',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  workerId?: string;

  @ApiPropertyOptional({
    example: 60,
    default: 60,
    description: 'Thời gian giữ lease DB tính bằng giây (5..600)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(5)
  @Max(600)
  leaseDurationSeconds?: number;
}

export class WithdrawalAutoRejectAlertDto {
  @ApiProperty({ enum: ['CRITICAL', 'WARNING'], example: 'CRITICAL' })
  severity!: 'CRITICAL' | 'WARNING';

  @ApiProperty({ example: 'AUTO_REJECT_UNLOCK_FAILED' })
  code!: string;

  @ApiPropertyOptional({
    example: '99999999-9999-4999-8999-999999999991',
    nullable: true,
  })
  withdrawalId!: string | null;

  @ApiProperty({
    example:
      'Không thể mở khóa Coin cho lệnh rút tiền quá hạn; cần kiểm tra đối soát.',
  })
  message!: string;

  @ApiProperty({ example: '2026-04-21T10:00:00.000Z' })
  occurredAt!: string;
}

export class WithdrawalAutoRejectJobResponseDto {
  @ApiProperty({
    enum: [
      'COMPLETED',
      'COMPLETED_WITH_ERRORS',
      'SKIPPED_POLICY_NOT_CONFIGURED',
      'SKIPPED_LEASE_HELD_BY_ANOTHER_WORKER',
    ],
    example: 'COMPLETED',
  })
  status!:
    | 'COMPLETED'
    | 'COMPLETED_WITH_ERRORS'
    | 'SKIPPED_POLICY_NOT_CONFIGURED'
    | 'SKIPPED_LEASE_HELD_BY_ANOTHER_WORKER';

  @ApiProperty({ example: 'WITHDRAWAL_PENDING_AUTO_REJECT' })
  jobName!: string;

  @ApiProperty({ example: 'billing-worker-1' })
  workerId!: string;

  @ApiProperty({ example: true })
  leaseAcquired!: boolean;

  @ApiProperty({ example: true })
  policyConfigured!: boolean;

  @ApiProperty({ example: 1 })
  configVersion!: number;

  @ApiPropertyOptional({ example: 24, nullable: true })
  pendingAutoRejectAfterHours!: number | null;

  @ApiProperty({ example: '2026-04-21T10:00:00.000Z' })
  evaluatedAt!: string;

  @ApiPropertyOptional({ example: '2026-04-20T10:00:00.000Z', nullable: true })
  cutoffAt!: string | null;

  @ApiProperty({ example: 1 })
  candidateCount!: number;

  @ApiProperty({ example: 1 })
  updatedCount!: number;

  @ApiProperty({
    type: [String],
    example: ['99999999-9999-4999-8999-999999999991'],
  })
  autoRejectedIds!: string[];

  @ApiProperty({ example: 0 })
  skippedRaceOrAlreadyProcessedCount!: number;

  @ApiProperty({ example: 0 })
  errorCount!: number;

  @ApiProperty({ type: [WithdrawalAutoRejectAlertDto] })
  alerts!: WithdrawalAutoRejectAlertDto[];
}

export class PayosPayoutWebhookDto {
  @ApiPropertyOptional({
    example: '00',
    description: 'Mã kết quả payOS ("00" = thành công).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @ApiPropertyOptional({
    example: 'success',
    description: 'Mô tả kết quả từ payOS.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  desc?: string;

  @ApiPropertyOptional({
    example: true,
    description: 'Cờ thành công từ payOS.',
  })
  @IsOptional()
  @IsBoolean()
  success?: boolean;

  @ApiPropertyOptional({
    example: 'po_123456789',
    description: 'ID giao dịch chi hộ trên payOS.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  id?: string;

  @ApiPropertyOptional({
    example: 'wd_payout_99999999999949998999999999999991',
    description: 'Mã referenceId đối chiếu lệnh rút tiền nội bộ.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  referenceId?: string;

  @ApiPropertyOptional({
    example: '99999999-9999-4999-8999-999999999991',
    description: 'UUID lệnh rút tiền nội bộ nếu đối tác truyền kèm.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  withdrawalId?: string;

  @ApiPropertyOptional({
    example: 'SUCCEEDED',
    description:
      'Trạng thái chi hộ từ payOS Payout (SUCCEEDED / COMPLETED / PROCESSING / FAILED / CANCELLED).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  status?: string;

  @ApiPropertyOptional({
    example: 'SUCCEEDED',
    description: 'Trạng thái giao dịch (state) từ payOS Payout.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  state?: string;

  @ApiPropertyOptional({
    example: 100000,
    description:
      'Số tiền chi hộ thực tế (VND) để đối chiếu khớp tuyệt đối với netVnd.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({
    example: 'RUTCOIN WD8K4P9X2A',
    description: 'Nội dung chuyển khoản chứa mã đối soát WD<8 ký tự>.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiPropertyOptional({
    example: 'FT26111299887766',
    description: 'Mã tham chiếu ngân hàng từ payOS.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  reference?: string;

  @ApiPropertyOptional({
    example: '2026-11-27T10:15:00+07:00',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  transactionDatetime?: string;

  @ApiPropertyOptional({
    example: 'a1b2c3d4...',
    description: 'Chữ ký HMAC-SHA256 từ payOS.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(256)
  signature?: string;

  @ApiPropertyOptional({
    description: 'Payload lồng trong trường data của payOS webhook.',
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class PayosPayoutWebhookResponseDto {
  @ApiProperty({ example: '00' })
  code!: string;

  @ApiProperty({
    example: 'Đã đối soát hoàn tất giao dịch chi hộ payOS.',
  })
  message!: string;

  @ApiProperty({
    enum: [
      'PROCESSED',
      'IGNORED',
      'HELD_FOR_RECONCILIATION',
      'FAILED_COIN_REFUNDED',
    ],
    example: 'PROCESSED',
  })
  status!:
    | 'PROCESSED'
    | 'IGNORED'
    | 'HELD_FOR_RECONCILIATION'
    | 'FAILED_COIN_REFUNDED';

  @ApiPropertyOptional({
    example: '99999999-9999-4999-8999-999999999991',
    nullable: true,
  })
  withdrawalId!: string | null;

  @ApiPropertyOptional({
    enum: WITHDRAWAL_STATUSES,
    example: 'PAID',
    nullable: true,
  })
  withdrawalStatus!: WithdrawalStatus | null;

  @ApiPropertyOptional({
    example: 'po_123456789',
    nullable: true,
  })
  providerTxId!: string | null;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ example: false })
  reconciliationRequired!: boolean;

  @ApiProperty({ example: false })
  coinRefunded!: boolean;
}

export interface PayoutReconciliationRunResult {
  evaluatedAt: string;
  configured: boolean;
  inquiredCount: number;
  settledPaidCount: number;
  failedRefundedCount: number;
  stillProcessingCount: number;
  dispatchedApprovedCount: number;
  errorCount: number;
}
