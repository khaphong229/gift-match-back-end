import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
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

  @ApiProperty({ example: 'WITHDRAWAL_CREATED_AND_COIN_LOCKED' })
  action!: string;

  @ApiPropertyOptional({
    example: 'Đã khóa 100 Gift Coin sang locked_coin và chờ Admin xét duyệt.',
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
      'Nếu đặt true, chỉ chuyển PENDING -> APPROVED mà không tự động kích hoạt chi hộ Tingee Direct Link ngay lập tức (chỉ dùng cho ngoại lệ kiểm toán).',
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
    example: 'TINGEE',
    description:
      'Kênh chi trả (ưu tiên TINGEE chi hộ tự động Direct Link khi đã cấu hình; hỗ trợ MANUAL_BANK_TRANSFER cho ngoại lệ kiểm toán)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  payoutChannel?: string;

  @ApiPropertyOptional({
    example: false,
    description:
      'Nếu đặt true, buộc chuyển sang phiên chi trả thủ công có kiểm toán thay vì gọi chi hộ tự động Tingee Direct Link.',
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

export class TingeePayoutWebhookDto {
  @ApiPropertyOptional({
    example: 'wd_payout_99999999999949998999999999999991',
    description: 'Mã requestId của giao dịch chi hộ Direct Link.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  requestId?: string;

  @ApiPropertyOptional({
    example: 'wd_payout_99999999999949998999999999999991',
    description: 'Mã originalRequestId đối chiếu giao dịch gốc.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  originalRequestId?: string;

  @ApiPropertyOptional({
    example: '99999999-9999-4999-8999-999999999991',
    description: 'UUID lệnh rút tiền nội bộ nếu đối tác truyền kèm.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  withdrawalId?: string;

  @ApiPropertyOptional({
    example: 'TG-DL-202611120001',
    description: 'Mã giao dịch chi hộ trên hệ thống Tingee.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  transactionId?: string;

  @ApiPropertyOptional({
    example: 'FT26111299887766',
    description: 'Mã giao dịch tham chiếu ngân hàng NAPAS 247.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  refTransactionId?: string;

  @ApiPropertyOptional({
    example: 'SUCCEEDED',
    description:
      'Trạng thái chi hộ từ Tingee Direct Link (SUCCEEDED / SUCCESS / PROCESSING / FAILED).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  status?: string;

  @ApiPropertyOptional({
    example: '00',
    description: 'Mã kết quả phản hồi của Tingee ("00" = thành công).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  code?: string;

  @ApiPropertyOptional({
    example: 'Thành công',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  message?: string;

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
    example: 'VND',
  })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  currency?: string;

  @ApiPropertyOptional({
    example: 'GIFTMATCH RUTCOIN WD8K4P9X2A',
    description: 'Nội dung chuyển khoản chứa mã đối soát WD<8 ký tự>.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  content?: string;

  @ApiPropertyOptional({
    example: '970422',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  bankBin?: string;

  @ApiPropertyOptional({
    example: '970436',
  })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  beneficiaryBankBin?: string;

  @ApiPropertyOptional({
    example: '2026-11-12T10:15:00+07:00',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  transactionDate?: string;

  @ApiPropertyOptional({
    description: 'Payload lồng trong trường data của Tingee webhook nếu có.',
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;
}

export class TingeePayoutWebhookResponseDto {
  @ApiProperty({ example: '00' })
  code!: string;

  @ApiProperty({
    example: 'Đã đối soát hoàn tất giao dịch chi hộ Tingee Direct Link.',
  })
  message!: string;

  @ApiProperty({
    enum: [
      'PROCESSED',
      'IGNORED',
      'HELD_FOR_RECONCILIATION',
      'REVERTED_TO_APPROVED',
    ],
    example: 'PROCESSED',
  })
  status!:
    | 'PROCESSED'
    | 'IGNORED'
    | 'HELD_FOR_RECONCILIATION'
    | 'REVERTED_TO_APPROVED';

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
    example: 'TG-DL-202611120001',
    nullable: true,
  })
  providerTxId!: string | null;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ example: false })
  reconciliationRequired!: boolean;
}

export interface PayoutReconciliationRunResult {
  evaluatedAt: string;
  configured: boolean;
  inquiredCount: number;
  settledPaidCount: number;
  revertedApprovedCount: number;
  stillProcessingCount: number;
  dispatchedApprovedCount: number;
  errorCount: number;
}
