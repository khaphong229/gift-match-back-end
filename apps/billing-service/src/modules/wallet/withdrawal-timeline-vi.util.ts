import type {
  WithdrawalPayoutMethod,
  WithdrawalStatus,
} from './dto/withdrawal.dto';

export const WITHDRAWAL_PAYOUT_METHOD_LABELS_VI: Record<
  WithdrawalPayoutMethod,
  string
> = {
  AUTO: 'Tự động (payOS)',
  MANUAL: 'Thủ công',
};

export function getWithdrawalPayoutMethodLabelVi(
  method: WithdrawalPayoutMethod | null | undefined,
): string | null {
  if (!method) {
    return null;
  }
  return WITHDRAWAL_PAYOUT_METHOD_LABELS_VI[method] ?? null;
}

export const WITHDRAWAL_STATUS_LABELS_VI: Record<WithdrawalStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  PROCESSING_PAYOUT: 'Đang chi trả',
  PAID: 'Đã chi trả',
  REJECTED: 'Đã từ chối',
  AUTO_REJECTED: 'Tự động từ chối',
  FAILED: 'Thất bại',
  CANCELLED: 'Đã hủy',
};

export const WITHDRAWAL_ACTION_LABELS_VI: Record<string, string> = {
  WITHDRAWAL_CREATED_AND_COIN_LOCKED: 'Tạo yêu cầu rút tiền & tạm giữ xu',
  ADMIN_APPROVED_WITHDRAWAL: 'Quản trị viên phê duyệt yêu cầu',
  ADMIN_REJECTED_WITHDRAWAL_AND_COIN_UNLOCKED:
    'Quản trị viên từ chối & hoàn xu',
  ADMIN_STARTED_PAYOUT: 'Bắt đầu xử lý chuyển khoản',
  ADMIN_PAYOUT_OUTCOME_UNCERTAIN_HOLD_FOR_RECONCILIATION:
    'Tạm giữ chờ đối soát ngân hàng',
  ADMIN_MARKED_WITHDRAWAL_PAID: 'Xác nhận đã chuyển khoản thành công',
  ADMIN_MANUAL_TRANSFER_PAID: 'Chuyển khoản thủ công thành công',
  PAYOS_AUTO_PAYOUT_DISPATCHED: 'Đã gửi lệnh chi hộ tự động payOS',
  PAYOS_AUTO_PAYOUT_SETTLED_PAID: 'Chi hộ tự động payOS thành công',
  PAYOS_AUTO_PAYOUT_HELD_FOR_RECONCILIATION:
    'Tạm giữ chờ đối soát chi hộ payOS',
  PAYOS_AUTO_PAYOUT_FAILED_AND_COIN_REFUNDED:
    'Chi hộ payOS thất bại & đã hoàn xu',
  SYSTEM_AUTO_REJECTED_EXPIRED_PENDING_WITHDRAWAL:
    'Tự động từ chối do quá hạn duyệt',
  STATUS_UPDATED: 'Cập nhật trạng thái đơn rút tiền',
};

export function formatViInteger(value: number | string): string {
  const num = Number(value);
  if (!Number.isFinite(num)) {
    return String(value);
  }
  return new Intl.NumberFormat('vi-VN').format(Math.trunc(num));
}

export function getWithdrawalStatusLabelVi(status: WithdrawalStatus): string {
  return WITHDRAWAL_STATUS_LABELS_VI[status] ?? status;
}

export function getWithdrawalActionLabelVi(actionCode: string): string {
  const normalized = actionCode.trim().toUpperCase();
  return (
    WITHDRAWAL_ACTION_LABELS_VI[normalized] ??
    (actionCode.trim().length > 0
      ? actionCode.trim()
      : WITHDRAWAL_ACTION_LABELS_VI.STATUS_UPDATED)
  );
}

/**
 * Chuẩn hóa ghi chú tiến trình đơn rút tiền (kể cả dữ liệu lịch sử đã lưu trong DB)
 * sang tiếng Việt thân thiện với người dùng, loại bỏ tên cột kỹ thuật và định dạng số chuẩn vi-VN.
 */
export function formatWithdrawalTimelineNoteVi(
  note: string | null | undefined,
): string | null {
  if (note === null || note === undefined) {
    return null;
  }
  const trimmed = note.trim();
  if (!trimmed) {
    return null;
  }

  let result = trimmed;

  // 1. Tạo lệnh & khóa xu (bản ghi cũ chứa locked_coin / reservation UUID)
  result = result.replace(
    /^Đã khóa\s+(\d+)\s+Gift Coin sang locked_coin\s*\(reservation\s+[^)]+\);\s*chờ Admin xét duyệt\.?$/i,
    (_m, amount: string) =>
      `Đã tạm giữ ${formatViInteger(amount)} xu và chuyển sang chờ quản trị viên xét duyệt.`,
  );

  // 2. Admin phê duyệt mặc định
  result = result.replace(
    /^Admin đã phê duyệt yêu cầu rút tiền\.?$/i,
    'Quản trị viên đã phê duyệt yêu cầu rút tiền.',
  );

  // 3. Gửi lệnh chi hộ tự động payOS
  result = result.replace(
    /^Đã gửi lệnh chi hộ tự động payOS\s*\((\d+)\s*VNĐ,\s*mã đối soát\s+([^)]+)\)\.?$/i,
    (_m, vnd: string, ref: string) =>
      `Đã gửi lệnh chi hộ tự động qua payOS (${formatViInteger(vnd)}đ, mã đối soát ${ref.trim()}).`,
  );

  // 4. Chi hộ tự động payOS thất bại & hoàn xu
  result = result.replace(
    /^Chi hộ tự động payOS xác nhận thất bại\s*\(([^)]+)\);\s*đã hoàn lại\s+(\d+)\s+Gift Coin về số dư khả dụng của người dùng\.?$/i,
    (_m, code: string, coins: string) =>
      `Chi hộ tự động qua payOS thất bại (mã lỗi ${code.trim()}); đã hoàn lại ${formatViInteger(coins)} xu về số dư khả dụng.`,
  );

  // 5. Chi hộ tự động payOS thành công
  result = result.replace(
    /^Đã chi hộ tự động\s+(\d+)\s*VNĐ qua payOS\s*\(mã GD:\s*([^,]+),\s*nội dung:\s*([^)]+)\)\s*và trừ dứt điểm\s+(\d+)\s+Gift Coin\.?$/i,
    (_m, vnd: string, txRef: string, content: string, coins: string) =>
      `Đã chuyển khoản tự động ${formatViInteger(vnd)}đ qua payOS (mã giao dịch: ${txRef.trim()}, nội dung: ${content.trim()}) và trừ ${formatViInteger(coins)} xu.`,
  );

  // 6. Admin xác nhận chuyển khoản thủ công
  result = result.replace(
    /^Đã xác nhận chuyển khoản\s+(\d+)\s*VNĐ\s*\(mã tham chiếu:\s*([^)]+)\)\s*và trừ dứt điểm\s+(\d+)\s+Gift Coin khỏi locked_coin \+ total_coin\.?$/i,
    (_m, vnd: string, ref: string, coins: string) =>
      `Đã xác nhận chuyển khoản ${formatViInteger(vnd)}đ (mã tham chiếu: ${ref.trim()}) và trừ ${formatViInteger(coins)} xu.`,
  );

  // 7. Tự động từ chối đơn PENDING quá hạn
  result = result.replace(
    /^Tự động từ chối yêu cầu rút tiền PENDING quá hạn sau\s+(\d+)\s+giờ\s*\([^)]*\);\s*đã mở khóa\s+(\d+)\s+Gift Coin về available_coin\.?$/i,
    (_m, hours: string, coins: string) =>
      `Tự động từ chối yêu cầu rút tiền do chờ duyệt quá ${hours} giờ; đã hoàn lại ${formatViInteger(coins)} xu về số dư khả dụng.`,
  );

  // 8. Lỗi mơ hồ sau bước chuyển tiền
  result = result.replace(
    /^Lỗi mơ hồ sau bước chuyển tiền;\s*giữ nguyên PROCESSING_PAYOUT để đối soát ngân hàng,\s*không giả lập PAID và không mở khóa Coin\.?$/i,
    'Chưa xác định được kết quả chuyển tiền; đơn được tạm giữ ở trạng thái đang chi trả để đối soát với ngân hàng.',
  );

  // 9. Các ghi chú vận hành chi trả thủ công / payOS đang xử lý / lỗi kết nối
  result = result.replace(
    /^Admin kích hoạt chi hộ tự động qua payOS Payout\.?$/i,
    'Quản trị viên đã kích hoạt chi hộ tự động qua payOS.',
  );
  result = result.replace(
    /^Admin bắt đầu phiên chi trả ngân hàng thủ công\s*\(PROCESSING_PAYOUT\)\.?$/i,
    'Quản trị viên đã bắt đầu xử lý chuyển khoản ngân hàng thủ công.',
  );
  result = result.replace(
    /^Giao dịch chi hộ payOS đang được ngân hàng xử lý\s*\(PROCESSING\);\s*chờ đối soát nền hoặc webhook\.?$/i,
    'Giao dịch chi hộ qua payOS đang được ngân hàng xử lý; hệ thống đang chờ xác nhận kết quả.',
  );
  result = result.replace(
    /^Gặp lỗi mạng\/timeout\/5xx mơ hồ khi gọi payOS Payout;\s*giữ nguyên PROCESSING_PAYOUT và giữ khóa Coin chờ đối soát GET \/v1\/payouts\.?$/i,
    'Gặp sự cố kết nối khi gửi lệnh chi hộ qua payOS; đơn được giữ nguyên trạng thái đang chi trả và tạm giữ xu để chờ đối soát.',
  );
  result = result.replace(
    /^Nhận webhook chi hộ payOS ở trạng thái đang xử lý;\s*giữ PROCESSING_PAYOUT chờ xác nhận cuối\.?$/i,
    'Đã nhận thông báo giao dịch chi hộ qua payOS đang xử lý; chờ xác nhận cuối cùng từ ngân hàng.',
  );

  // 10. Chuẩn hóa các thuật ngữ kỹ thuật còn sót nếu có ở ghi chú tùy chỉnh
  result = result
    .replace(/\s*\(reservation\s+[^)]+\)/gi, '')
    .replace(/\blocked_coin\b/g, 'số dư tạm giữ')
    .replace(/\bavailable_coin\b/g, 'số dư khả dụng')
    .replace(/\btotal_coin\b/g, 'tổng số xu')
    .replace(/\bPROCESSING_PAYOUT\b/g, 'Đang chi trả')
    .replace(/\bAUTO_REJECTED\b/g, 'Tự động từ chối')
    .replace(/\bPENDING\b/g, 'Chờ duyệt')
    .replace(/\bAPPROVED\b/g, 'Đã duyệt')
    .replace(/\bREJECTED\b/g, 'Đã từ chối')
    .replace(/\bCANCELLED\b/g, 'Đã hủy')
    .replace(/\bPROCESSING\b/g, 'Đang xử lý')
    .replace(/\bPAID\b/g, 'Đã chi trả')
    .replace(/\bFAILED\b/g, 'Thất bại')
    .replace(/\bpayOS\s+Payout\b/gi, 'payOS')
    .replace(/\bchờ Admin xét duyệt\b/gi, 'chờ quản trị viên xét duyệt')
    .replace(/\bAdmin đã\b/g, 'Quản trị viên đã')
    .replace(/\bAdmin bắt đầu\b/g, 'Quản trị viên bắt đầu')
    .replace(/\bAdmin kích hoạt\b/g, 'Quản trị viên kích hoạt')
    .replace(/\b(\d+)\s*(?:Gift Coin|Coin)\b/gi, (_m, amount: string) => {
      return `${formatViInteger(amount)} xu`;
    })
    .replace(/\b(\d{4,})\s*xu\b/gi, (_m, amount: string) => {
      return `${formatViInteger(amount)} xu`;
    })
    .replace(/\b(\d+)\s*VNĐ\b/gi, (_m, amount: string) => {
      return `${formatViInteger(amount)}đ`;
    });

  return result;
}
