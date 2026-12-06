import {
  formatWithdrawalTimelineNoteVi,
  getWithdrawalActionLabelVi,
  getWithdrawalStatusLabelVi,
} from '../../../src/modules/wallet/withdrawal-timeline-vi.util';

describe('Withdrawal timeline Vietnamese localization', () => {
  it('should translate all withdrawal action codes and statuses to readable Vietnamese', () => {
    expect(
      getWithdrawalActionLabelVi('WITHDRAWAL_CREATED_AND_COIN_LOCKED'),
    ).toBe('Tạo yêu cầu rút tiền & tạm giữ xu');
    expect(getWithdrawalActionLabelVi('ADMIN_APPROVED_WITHDRAWAL')).toBe(
      'Quản trị viên phê duyệt yêu cầu',
    );
    expect(getWithdrawalActionLabelVi('PAYOS_AUTO_PAYOUT_DISPATCHED')).toBe(
      'Đã gửi lệnh chi hộ tự động payOS',
    );
    expect(
      getWithdrawalActionLabelVi('PAYOS_AUTO_PAYOUT_FAILED_AND_COIN_REFUNDED'),
    ).toBe('Chi hộ payOS thất bại & đã hoàn xu');
    expect(
      getWithdrawalActionLabelVi(
        'SYSTEM_AUTO_REJECTED_EXPIRED_PENDING_WITHDRAWAL',
      ),
    ).toBe('Tự động từ chối do quá hạn duyệt');

    expect(getWithdrawalStatusLabelVi('PENDING')).toBe('Chờ duyệt');
    expect(getWithdrawalStatusLabelVi('APPROVED')).toBe('Đã duyệt');
    expect(getWithdrawalStatusLabelVi('PROCESSING_PAYOUT')).toBe(
      'Đang chi trả',
    );
    expect(getWithdrawalStatusLabelVi('PAID')).toBe('Đã chi trả');
    expect(getWithdrawalStatusLabelVi('FAILED')).toBe('Thất bại');
  });

  it('should format legacy and new withdrawal timeline notes into clean Vietnamese without internal column names', () => {
    expect(
      formatWithdrawalTimelineNoteVi(
        'Đã khóa 100000 Gift Coin sang locked_coin (reservation 24ce7538-13df-4274-b2cb-338f08e9852c); chờ Admin xét duyệt.',
      ),
    ).toBe('Đã tạm giữ 100.000 xu và chuyển sang chờ quản trị viên xét duyệt.');

    expect(
      formatWithdrawalTimelineNoteVi('Admin đã phê duyệt yêu cầu rút tiền.'),
    ).toBe('Quản trị viên đã phê duyệt yêu cầu rút tiền.');

    expect(
      formatWithdrawalTimelineNoteVi(
        'Đã gửi lệnh chi hộ tự động payOS (100000 VNĐ, mã đối soát WDHLTYFZK3).',
      ),
    ).toBe(
      'Đã gửi lệnh chi hộ tự động qua payOS (100.000đ, mã đối soát WDHLTYFZK3).',
    );

    expect(
      formatWithdrawalTimelineNoteVi(
        'Chi hộ tự động payOS xác nhận thất bại (624); đã hoàn lại 100000 Gift Coin về số dư khả dụng của người dùng.',
      ),
    ).toBe(
      'Chi hộ tự động qua payOS thất bại (mã lỗi 624); đã hoàn lại 100.000 xu về số dư khả dụng.',
    );

    expect(
      formatWithdrawalTimelineNoteVi(
        'Tự động từ chối yêu cầu rút tiền PENDING quá hạn sau 24 giờ (version=2); đã mở khóa 50000 Gift Coin về available_coin.',
      ),
    ).toBe(
      'Tự động từ chối yêu cầu rút tiền do chờ duyệt quá 24 giờ; đã hoàn lại 50.000 xu về số dư khả dụng.',
    );

    expect(
      formatWithdrawalTimelineNoteVi(
        'Admin kích hoạt chi hộ tự động qua payOS Payout.',
      ),
    ).toBe('Quản trị viên đã kích hoạt chi hộ tự động qua payOS.');

    expect(
      formatWithdrawalTimelineNoteVi(
        'Admin bắt đầu phiên chi trả ngân hàng thủ công (PROCESSING_PAYOUT).',
      ),
    ).toBe('Quản trị viên đã bắt đầu xử lý chuyển khoản ngân hàng thủ công.');

    expect(
      formatWithdrawalTimelineNoteVi(
        'Giao dịch chi hộ payOS đang được ngân hàng xử lý (PROCESSING); chờ đối soát nền hoặc webhook.',
      ),
    ).toBe(
      'Giao dịch chi hộ qua payOS đang được ngân hàng xử lý; hệ thống đang chờ xác nhận kết quả.',
    );

    expect(
      formatWithdrawalTimelineNoteVi(
        'Gặp lỗi mạng/timeout/5xx mơ hồ khi gọi payOS Payout; giữ nguyên PROCESSING_PAYOUT và giữ khóa Coin chờ đối soát GET /v1/payouts.',
      ),
    ).toBe(
      'Gặp sự cố kết nối khi gửi lệnh chi hộ qua payOS; đơn được giữ nguyên trạng thái đang chi trả và tạm giữ xu để chờ đối soát.',
    );

    expect(
      formatWithdrawalTimelineNoteVi(
        'Nhận webhook chi hộ payOS ở trạng thái đang xử lý; giữ PROCESSING_PAYOUT chờ xác nhận cuối.',
      ),
    ).toBe(
      'Đã nhận thông báo giao dịch chi hộ qua payOS đang xử lý; chờ xác nhận cuối cùng từ ngân hàng.',
    );
  });
});
