/** Hằng số nghiệp vụ của reminder-service — gom về 1 chỗ để dễ tra cứu khi bảo vệ */

export const DEFAULT_CHECKIN_REMIND_TIME = '21:00';
export const DEFAULT_EVENT_REMIND_TIME = '08:00';
export const DEFAULT_REMIND_DAYS_BEFORE = [7, 3, 1];
export const DEFAULT_NOTIFY_CHANNELS = ['WEB_PUSH', 'EMAIL'];

/** userId mặc định khi request không truyền userId (giữ tương thích với Frontend demo) */
export const DEFAULT_DEMO_USER_ID = 5;

/** Danh bạ người dùng đồng bộ từ user-service: 5 phút / lần, phân trang */
export const USER_DIRECTORY_TTL_MS = 5 * 60 * 1000;
export const USER_DIRECTORY_PAGE_SIZE = 500;
export const USER_DIRECTORY_MAX_PAGES = 200;

/** Hỏi billing-service trạng thái điểm danh theo lô */
export const CHECKIN_STATUS_BATCH_SIZE = 500;
/** Lịch sử nhắc điểm danh giữ 3 ngày gần nhất (hôm nay + 2 ngày trước) */
export const CHECKIN_HISTORY_DAYS = 3;
/** Ngày lễ diễn ra 1 lần/năm → giữ lịch sử 1 năm */
export const HOLIDAY_HISTORY_DAYS = 365;
/** Dùng lại gợi ý quà ngày lễ trong 10 phút, không gọi catalog cho từng người dùng */
export const HOLIDAY_GIFT_CACHE_TTL_MS = 10 * 60 * 1000;

export const ADMIN_BROADCAST_CHANNELS = [
  'IN_APP',
  'EMAIL',
  'WEB_PUSH',
] as const;
/** Người dùng mới xuất hiện sau giờ hẹn quá lâu sẽ không nhận bù thông báo cũ */
export const ADMIN_BROADCAST_CATCH_UP_MS = 24 * 60 * 60 * 1000;
/** Cho phép chọn giờ hiện tại (phút đang chạy) — trễ tối đa 5 phút vẫn gửi ngay */
export const ADMIN_BROADCAST_PAST_GRACE_MS = 5 * 60 * 1000;
/** Số lượt gửi song song mỗi lô khi phát broadcast */
export const ADMIN_BROADCAST_BATCH_SIZE = 30;

/** Ngân sách mặc định khi xin gợi ý quà */
export const GIFT_SUGGESTION_BUDGET_MAX = 1_500_000;
export const GIFT_SUGGESTION_LIMIT = 3;

/**
 * Timeout / retry cho từng lời gọi liên service (ResilientHttpService).
 * Mỗi lời gọi có ngân sách riêng tùy mức quan trọng — xem docs mục "Resilience".
 */
export const HTTP_POLICY = {
  /** user-service: kiểm tra hồ sơ người nhận khi tạo/sửa sự kiện (người dùng đang chờ → ngắn, không retry) */
  recipientLookup: { timeoutMs: 1500, maxRetries: 0 },
  /** user-service: danh bạ email người dùng (chạy nền) */
  userDirectory: { timeoutMs: 3000, maxRetries: 1 },
  /** billing-service: trạng thái điểm danh (chạy nền) */
  checkinStatus: { timeoutMs: 3000, maxRetries: 1 },
  /** catalog-service: gợi ý quà khi gửi nhắc (có fallback) — catalog trả toàn bộ ứng viên (~1MB), lần đầu khi cache nguội mất 1–3s */
  catalogCandidates: { timeoutMs: 4000, maxRetries: 1 },
  /** matching-service: gợi ý quà theo ngữ cảnh người nhận (có fallback, không retry vì tạo session) */
  matchingSession: { timeoutMs: 10000, maxRetries: 0 },
} as const;

export const CATALOG_FALLBACK_REASON =
  'Catalog-service không phản hồi hoặc timeout (vẫn gửi nhắc nhưng không kèm gợi ý)';
export const HOLIDAY_CATALOG_FALLBACK_REASON =
  'Catalog-service không phản hồi hoặc timeout (vẫn gửi nhắc ngày lễ nhưng không kèm gợi ý)';
export const BILLING_FALLBACK_REASON =
  'Billing-service không phản hồi — chưa xác định được trạng thái điểm danh, vẫn gửi nhắc';

export const WEB_PUSH_GONE_ERROR =
  'Web push subscription đã hết hạn (410 Gone)';
export const WEB_PUSH_NO_DEVICE_ERROR =
  'Chưa có thiết bị nào đăng ký nhận Web Push';
export const SMTP_FAILED_ERROR = 'Gửi email qua SMTP thất bại';
