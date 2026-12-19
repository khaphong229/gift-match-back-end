/**
 * Kiểu dữ liệu nghiệp vụ dùng chung trong reminder-service.
 * Đây là "domain model" mà các service thao tác trong bộ nhớ (ReminderStore);
 * lớp database/ chịu trách nhiệm map qua lại với entity TypeORM của reminder_db.
 */

export type CalendarType = 'SOLAR' | 'LUNAR';

export type NotificationChannel = 'IN_APP' | 'EMAIL' | 'WEB_PUSH';

export type SendStatus =
  | 'PENDING'
  | 'SENT'
  | 'SENT_WITH_FALLBACK'
  | 'FAILED'
  | 'MISSED';

export interface SuggestedProduct {
  id: number;
  name: string;
  price: number;
}

/** Sự kiện tặng quà của người dùng (bảng recipient_event) */
export interface ReminderEventRecord {
  id: number;
  userId: number;
  userEmail?: string | null;
  recipientId: number;
  recipientNameSnapshot: string;
  recipientRelationship?: string | null;
  title: string;
  eventType: string;
  calendarType: CalendarType;
  eventDay: number;
  eventMonth: number;
  eventYear?: number | null;
  isLeapLunarMonth?: boolean;
  repeatYearly: boolean;
  nextOccurrenceSolar: string;
  remindDaysBefore: number[];
  remindTime: string;
  notifyChannels: string[];
  isActive: boolean;
  giftPrepared?: boolean;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Lần cuối đổi lịch nhắc (ngày / giờ / mốc). Mốc có giờ hẹn trước thời điểm này không gửi bù */
  scheduleChangedAt?: string;
  /** Trường tính toán khi trả về API, không lưu DB */
  daysLeft?: number;
}

/** Loại thông báo gửi hàng loạt cho toàn bộ người dùng (hiển thị gom nhóm trên Admin) */
export type BroadcastCampaign =
  | 'DAILY_CHECKIN'
  | 'NATIONAL_HOLIDAY'
  | 'ADMIN_CUSTOM';

/** Thông báo hàng loạt Admin tạo: tiêu đề, mô tả, ngày & giờ nhắc (giờ VN) — bảng admin_broadcast */
export interface AdminBroadcastRecord {
  id: string;
  title: string;
  body: string;
  /** YYYY-MM-DD (giờ VN) */
  date: string;
  /** HH:mm (giờ VN) */
  remindTime: string;
  scheduledAt: string;
  createdAt: string;
}

/** 1 lượt gửi thông báo qua 1 kênh (bảng notification_log) */
export interface NotificationRecord {
  id: number;
  userId: number;
  eventId?: number | null;
  eventTitle?: string | null;
  recipientName?: string | null;
  targetEmail?: string | null;
  title: string;
  body: string;
  category: 'REMINDER' | 'COIN' | 'SYSTEM';
  iconType:
    | 'GIGI_REMINDER'
    | 'GIGI_COIN'
    | 'GIGI_HAPPY'
    | 'GIGI_THINKING'
    | 'GIGI_EMPTY';
  actionUrl?: string | null;
  actionLabel?: string | null;
  isMandatory: boolean;
  suggestedProducts?: SuggestedProduct[];
  userNote?: string | null;
  sendStatus: SendStatus;
  channel: string;
  retryCount?: number;
  lastError?: string | null;
  fallbackReason?: string | null;
  isRead: boolean;
  readAt?: string | null;
  scheduledAt?: string | null;
  eventDate?: string | null;
  remindMilestones?: string | null;
  remindersRemaining?: number | null;
  totalReminders?: number | null;
  nextReminderAt?: string | null;
  /** Thông báo hàng loạt (điểm danh / ngày lễ); null với nhắc sự kiện cá nhân */
  campaign?: BroadcastCampaign | null;
  /** ID riêng cho mỗi đợt broadcast do Admin tạo */
  broadcastId?: string | null;
  /** Mã ngày lễ cả nước khi đây là nhắc ngày lễ (eventId = null) */
  holidayKey?: string | null;
  /** Ngày diễn ra sự kiện (YYYY-MM-DD) của chu kỳ nhắc mà log này thuộc về */
  occurrenceDate?: string | null;
  /** Mốc nhắc (số ngày trước sự kiện) của lần gửi này */
  daysBefore?: number | null;
  sentAt?: string | null;
  createdAt: string;
}

/** Thiết bị đăng ký nhận Web Push (bảng push_subscription) */
export interface PushSubscriptionRecord {
  id: number;
  userId: number;
  userEmail?: string | null;
  endpoint: string;
  p256dhKey: string;
  authKey: string;
  userAgent?: string | null;
  isActive: boolean;
  /** Thời điểm push service trả 404/410/403 → endpoint chết vĩnh viễn, không cho kích hoạt lại */
  goneAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Cấu hình nhận thông báo của 1 người dùng (bảng user_notification_setting) */
export interface UserNotificationSettingValues {
  accountSecurity: boolean;
  criticalTransactions: boolean;
  remindEvent7Days: boolean;
  remindEvent3Days: boolean;
  remindEvent1Day: boolean;
  remindEventSameDay: boolean;
  giftRecommendations: boolean;
  priceDropAlerts: boolean;
  promotionsAndVouchers: boolean;
  dailyCheckinReminder: boolean;
  dailyCheckinRemindTime: string;
  luckySpinReminder: boolean;
  remindSpecialHolidays: boolean;
  specialHolidayRemindTime: string;
  specialHolidayDaysBefore: number;
  channelWebPush: boolean;
  channelEmail: boolean;
  channelInApp: boolean;
}

/** Thời điểm người dùng đổi giờ nhắc điểm danh / lịch nhắc ngày lễ gần nhất (epoch ms) */
export interface BroadcastScheduleChange {
  checkin?: number;
  holiday?: number;
}

/** Kết quả tính các mốc nhắc của 1 sự kiện cho 1 chu kỳ */
export interface EventMilestoneInfo {
  eventDate: string;
  remindMilestones: string;
  remindersRemaining: number;
  totalReminders: number;
  nextReminderAt: string;
  nextMilestone: {
    daysBefore: number;
    scheduledDate: Date;
    scheduledIso: string;
    isUpcoming: boolean;
  } | null;
}

/** Kết quả gửi 1 kênh */
export interface ChannelDispatchResult {
  status: 'SENT' | 'FAILED';
  lastError: string | null;
}
