import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  Param,
  Patch,
  Post,
  Put,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as webpush from 'web-push';
import * as nodemailer from 'nodemailer';
import { RabbitMqClientService, ResilientHttpService } from '@app/common';
import { CreateEventDto } from './dto/create-event.dto';
import { UpdateEventDto } from './dto/update-event.dto';
import {
  NotificationCategoryFilter,
  QueryNotificationDto,
} from './dto/query-notification.dto';
import { UpdateNotificationSettingDto } from './dto/update-notification-setting.dto';
import {
  SubscribePushDto,
  UnsubscribePushDto,
} from './dto/push-subscription.dto';
import {
  QueryAdminNotificationLogDto,
  QueryBroadcastRecipientsDto,
  CreateAdminBroadcastDto,
  ResendNotificationDto,
  TestDispatchNotificationDto,
} from './dto/admin-notification-log.dto';
import {
  calculateNextOccurrenceSolar,
  isValidSolarDate,
  validateLunarDate,
} from './utils/vietnamese-lunar.util';
import { generateReminderEmailHtml } from './utils/email-template.util';
import {
  DEFAULT_HOLIDAY_DAYS_BEFORE,
  DEFAULT_HOLIDAY_REMIND_TIME,
  findNationalHoliday,
  getNextHolidayOccurrence,
  NATIONAL_HOLIDAYS,
  type NationalHoliday,
} from './utils/national-holidays.util';
import { ReminderPersistenceService } from './reminder-persistence.service';

type SuggestedProduct = { id: number; name: string; price: number };

export const DEFAULT_CHECKIN_REMIND_TIME = '21:00';
const USER_DIRECTORY_TTL_MS = 5 * 60 * 1000;
const USER_DIRECTORY_PAGE_SIZE = 500;
const USER_DIRECTORY_MAX_PAGES = 200;
const CHECKIN_STATUS_BATCH_SIZE = 500;
/** Lịch sử nhắc điểm danh giữ 3 ngày gần nhất (hôm nay + 2 ngày trước) */
const CHECKIN_HISTORY_DAYS = 3;
/** Ngày lễ diễn ra 1 lần/năm → giữ lịch sử 1 năm */
const HOLIDAY_HISTORY_DAYS = 365;

/** Header xác thực service-to-service (api-gateway không chuyển tiếp các header này từ bên ngoài) */
function internalServiceHeaders(): Record<string, string> {
  const token = process.env.INTERNAL_SERVICE_TOKEN;
  return {
    'x-internal-service-name': 'reminder-service',
    ...(token ? { 'x-internal-service-token': token } : {}),
  };
}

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

function createDefaultNotificationSettings(): UserNotificationSettingValues {
  return {
    accountSecurity: true,
    criticalTransactions: true,
    remindEvent7Days: true,
    remindEvent3Days: true,
    remindEvent1Day: true,
    remindEventSameDay: true,
    giftRecommendations: true,
    priceDropAlerts: true,
    promotionsAndVouchers: false,
    dailyCheckinReminder: true,
    dailyCheckinRemindTime: DEFAULT_CHECKIN_REMIND_TIME,
    luckySpinReminder: true,
    remindSpecialHolidays: true,
    specialHolidayRemindTime: DEFAULT_HOLIDAY_REMIND_TIME,
    specialHolidayDaysBefore: DEFAULT_HOLIDAY_DAYS_BEFORE,
    channelWebPush: true,
    channelEmail: true,
    channelInApp: true,
  };
}

/** Thu gọn sản phẩm từ catalog-service về dạng gợi ý; bỏ qua phần tử sai kiểu */
function toSuggestedProduct(item: unknown): SuggestedProduct | null {
  if (typeof item !== 'object' || item === null) return null;
  const { id, name, price } = item as Record<string, unknown>;
  if (
    typeof id !== 'number' ||
    typeof name !== 'string' ||
    typeof price !== 'number'
  ) {
    return null;
  }
  return { id, name, price };
}

/** Sản phẩm có tag hoặc ý nghĩa khớp với dịp lễ hay không */
function matchesHolidayTags(item: unknown, tags: string[]): boolean {
  if (typeof item !== 'object' || item === null) return false;
  const { tagSlugs, meaningSlugs } = item as Record<string, unknown>;
  const slugs = [
    ...(Array.isArray(tagSlugs) ? tagSlugs : []),
    ...(Array.isArray(meaningSlugs) ? meaningSlugs : []),
  ];
  return slugs.some((s) => typeof s === 'string' && tags.includes(s));
}

function productScore(item: unknown): number {
  if (typeof item !== 'object' || item === null) return 0;
  const { rating, clickCount } = item as Record<string, unknown>;
  return (
    (typeof rating === 'number' ? rating * 100 : 0) +
    (typeof clickCount === 'number' ? clickCount : 0)
  );
}

export interface ReminderEventRecord {
  id: number;
  userId: number;
  userEmail?: string | null;
  recipientId: number;
  recipientNameSnapshot: string;
  recipientRelationship?: string | null;
  title: string;
  eventType: string;
  calendarType: 'SOLAR' | 'LUNAR';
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
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Lần cuối đổi lịch nhắc (ngày / giờ / mốc). Mốc có giờ hẹn trước thời điểm này không gửi bù */
  scheduleChangedAt?: string;
  daysLeft?: number;
}

/** Loại thông báo gửi hàng loạt cho toàn bộ người dùng (hiển thị gom nhóm trên Admin) */
export type BroadcastCampaign =
  | 'DAILY_CHECKIN'
  | 'NATIONAL_HOLIDAY'
  | 'ADMIN_CUSTOM';

/** Thông báo hàng loạt Admin tạo: tiêu đề, mô tả, ngày & giờ nhắc (giờ VN) */
interface AdminBroadcastRecord {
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

const ADMIN_BROADCAST_CHANNELS = ['IN_APP', 'EMAIL', 'WEB_PUSH'] as const;
/** Người dùng mới xuất hiện sau giờ hẹn quá lâu sẽ không nhận bù thông báo cũ */
const ADMIN_BROADCAST_CATCH_UP_MS = 24 * 60 * 60 * 1000;
/** Cho phép chọn giờ hiện tại (phút đang chạy) — trễ tối đa 5 phút vẫn gửi ngay */
const ADMIN_BROADCAST_PAST_GRACE_MS = 5 * 60 * 1000;

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ENTITIES[ch] ?? ch);
}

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
  suggestedProducts?: Array<{ id: number; name: string; price: number }>;
  userNote?: string | null;
  sendStatus: 'PENDING' | 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED';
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

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Lấy các thành phần ngày giờ theo múi giờ Việt Nam (UTC+7), không phụ thuộc TZ của server */
function getVnParts(date: Date = new Date()) {
  const d = new Date(date.getTime() + VN_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hours: d.getUTCHours(),
    minutes: d.getUTCMinutes(),
  };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Ngày hôm nay theo giờ Việt Nam dạng YYYY-MM-DD */
function getVnDateStr(date: Date = new Date()): string {
  const p = getVnParts(date);
  return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`;
}

/** Tạo thời điểm tuyệt đối từ ngày YYYY-MM-DD + giờ HH:mm (giờ Việt Nam), lùi `daysBefore` ngày */
function vnDateTime(dateStr: string, time: string, daysBefore = 0): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(
    Date.UTC(y, (m ?? 1) - 1, (d ?? 1) - daysBefore, hh ?? 8, mm ?? 0) -
      VN_OFFSET_MS,
  );
}

export interface PushSubscriptionRecord {
  id: number;
  userId: number;
  userEmail?: string | null;
  endpoint: string;
  p256dhKey: string;
  authKey: string;
  userAgent?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

@Controller()
export class ReminderHealthController {
  constructor(@Optional() private readonly rabbitMq?: RabbitMqClientService) {}

  @Get('health')
  @ApiTags('Health')
  @ApiOperation({
    summary: 'Healthcheck chuẩn cho SVC-4 (Reminder & Notification Service)',
  })
  health() {
    return {
      status: 'ok',
      service: 'reminder-service (SVC-4)',
      owner: 'Hòa',
      database: process.env.REMINDER_DATABASE_NAME ?? 'reminder_db',
      ...(this.rabbitMq ? { rabbitMq: this.rabbitMq.getStatus() } : {}),
      timestamp: new Date().toISOString(),
    };
  }
}

@ApiTags('Events & Reminders (M06)')
@Controller({ version: '1' })
export class ReminderController implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReminderController.name);
  private cronIntervalTimer: NodeJS.Timeout | null = null;
  private readonly events: ReminderEventRecord[] = [
    {
      id: 1,
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Chị Lan',
      recipientRelationship: 'Sếp',
      title: 'Sinh nhật chị Lan',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 3,
      eventMonth: 10,
      eventYear: 1985,
      isLeapLunarMonth: false,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-03',
      remindDaysBefore: [7, 3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Chị thích trà thảo mộc, tránh nước hoa',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 2,
      userId: 1,
      recipientId: 2,
      recipientNameSnapshot: 'Mẹ, chị Hà, cô Mai',
      recipientRelationship: 'Gia đình',
      title: '20/10 · Phụ nữ Việt Nam',
      eventType: 'HOLIDAY',
      calendarType: 'SOLAR',
      eventDay: 20,
      eventMonth: 10,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-20',
      remindDaysBefore: [7, 3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Tặng hoa hoặc khăn lụa',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 3,
      userId: 1,
      recipientId: 3,
      recipientNameSnapshot: 'Thu Hà (Người yêu)',
      recipientRelationship: 'Người yêu',
      title: 'Kỷ niệm 2 năm yêu',
      eventType: 'ANNIVERSARY',
      calendarType: 'SOLAR',
      eventDay: 25,
      eventMonth: 10,
      eventYear: 2024,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-25',
      remindDaysBefore: [7, 3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Quà trang sức hoặc bữa tối lãng mạn',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 4,
      userId: 1,
      recipientId: 1,
      recipientNameSnapshot: 'Gia đình',
      recipientRelationship: 'Gia đình',
      title: 'Rằm tháng 9 (Âm lịch)',
      eventType: 'HOLIDAY',
      calendarType: 'LUNAR',
      eventDay: 15,
      eventMonth: 9,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-10-24',
      remindDaysBefore: [3, 1],
      remindTime: '08:00',
      notifyChannels: ['WEB_PUSH'],
      isActive: true,
      notes: 'Chuẩn bị trà sen và bánh',
      createdAt: '2026-09-01T08:00:00.000Z',
      updatedAt: '2026-09-01T08:00:00.000Z',
    },
    {
      id: 5,
      userId: 5,
      userEmail: 'tranghz2003@gmail.com',
      recipientId: 10,
      recipientNameSnapshot: 'Mẹ',
      recipientRelationship: 'Gia đình',
      title: 'Sinh nhật Mẹ (Test Web Push 13:00)',
      eventType: 'BIRTHDAY',
      calendarType: 'SOLAR',
      eventDay: 28,
      eventMonth: 11,
      eventYear: 1968,
      isLeapLunarMonth: false,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-11-28',
      remindDaysBefore: [7, 3, 1, 0],
      remindTime: '13:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Mẹ thích khăn lụa hoặc máy đo huyết áp',
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-01T08:00:00.000Z',
    },
    {
      id: 6,
      userId: 5,
      userEmail: 'tranghz2003@gmail.com',
      recipientId: 11,
      recipientNameSnapshot: 'Bạn gái Linh',
      recipientRelationship: 'Người yêu',
      title: 'Kỷ niệm yêu nhau',
      eventType: 'ANNIVERSARY',
      calendarType: 'SOLAR',
      eventDay: 15,
      eventMonth: 12,
      eventYear: 2023,
      isLeapLunarMonth: false,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-12-15',
      remindDaysBefore: [7, 3, 1],
      remindTime: '09:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Quà trang sức hoặc son dưỡng môi',
      createdAt: '2026-11-01T08:00:00.000Z',
      updatedAt: '2026-11-01T08:00:00.000Z',
    },
    {
      id: 7,
      userId: 5,
      userEmail: 'tranghz2003@gmail.com',
      recipientId: 10,
      recipientNameSnapshot: 'Mẹ yêu',
      recipientRelationship: 'Gia đình',
      title: 'Nhắc hẹn kiểm tra Web Push 13:00',
      eventType: 'OTHER',
      calendarType: 'SOLAR',
      eventDay: 28,
      eventMonth: 11,
      eventYear: 2026,
      isLeapLunarMonth: false,
      repeatYearly: true,
      nextOccurrenceSolar: '2026-11-28',
      remindDaysBefore: [7, 3, 1, 0],
      remindTime: '13:00',
      notifyChannels: ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: 'Test gửi thông báo Web Push và Email lúc 13:00',
      createdAt: '2026-11-28T05:00:00.000Z',
      updatedAt: '2026-11-28T05:00:00.000Z',
    },
  ];

  private notificationLogs: NotificationRecord[] = [
    {
      id: 1,
      userId: 1,
      eventId: 1,
      targetEmail: 'tu.user@giftmatch.vn',
      title: 'Còn 3 ngày: sinh nhật chị Lan',
      body: 'GiGi đã chọn sẵn 5 món hợp gu chị ấy.',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: '/trang-chu?recipientId=1',
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      suggestedProducts: [
        { id: 101, name: 'Bộ quà Trà Thảo Mộc', price: 650000 },
        { id: 102, name: 'Khăn Lụa Tơ Tằm Bảo Lộc', price: 890000 },
      ],
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: false,
      createdAt: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
    },
    {
      id: 2,
      userId: 1,
      eventId: 2,
      targetEmail: 'tu.user@giftmatch.vn',
      title: 'Flash sale hợp gu Mẹ: khăn lụa -20%',
      body: 'Còn 2 giờ · dựa trên hồ sơ "Mẹ yêu".',
      category: 'REMINDER',
      iconType: 'GIGI_COIN',
      actionUrl: '/trang-chu?recipientId=2',
      actionLabel: 'Xem ngay',
      isMandatory: false,
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: false,
      createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    },
    {
      id: 3,
      userId: 1,
      targetEmail: 'tu.user@giftmatch.vn',
      title: '+15 Gift Coin',
      body: 'Bạn đã hoàn thiện hồ sơ Hà đạt 90%.',
      category: 'COIN',
      iconType: 'GIGI_HAPPY',
      actionUrl: '/vi-xu',
      actionLabel: 'Xem ví',
      isMandatory: false,
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: true,
      readAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 4,
      userId: 1,
      targetEmail: 'tu.user@giftmatch.vn',
      title: 'Chuỗi điểm danh sắp mất!',
      body: 'Điểm danh trước 23:59 để giữ chuỗi 4 ngày.',
      category: 'COIN',
      iconType: 'GIGI_EMPTY',
      actionUrl: '/vi-xu',
      actionLabel: 'Điểm danh',
      isMandatory: false,
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: true,
      readAt: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 5,
      userId: 1,
      targetEmail: 'tu.user@giftmatch.vn',
      title: 'Bảo mật tài khoản: Cập nhật thông tin',
      body: 'Thông tin bảo mật và tài khoản của bạn đã được cập nhật thành công.',
      category: 'SYSTEM',
      iconType: 'GIGI_THINKING',
      actionUrl: '/dashboard/user-profile',
      actionLabel: 'Kiểm tra',
      isMandatory: true,
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: false,
      createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
    },
    {
      id: 6,
      userId: 1,
      eventId: 1,
      targetEmail: 'tu.user@giftmatch.vn',
      title: 'Còn 7 ngày: sinh nhật chị Lan',
      body: 'GiGi nhắc bạn chuẩn bị quà cho Chị Lan trước 7 ngày.',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: '/trang-chu?recipientId=1',
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      sendStatus: 'FAILED',
      channel: 'EMAIL',
      retryCount: 1,
      lastError: 'SMTP Connection timeout to mx.giftmatch.vn',
      fallbackReason: null,
      isRead: false,
      createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    },
    // User 5 (tranghz2003@gmail.com) notifications:
    {
      id: 101,
      userId: 5,
      eventId: 5,
      targetEmail: 'tranghz2003@gmail.com',
      title: 'Còn 3 ngày: Sinh nhật Mẹ',
      body: 'GiGi đã chọn sẵn gợi ý quà tặng dành riêng cho Mẹ.',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: '/trang-chu?recipientId=10',
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      suggestedProducts: [
        { id: 101, name: 'Bộ quà Trà Thảo Mộc Thượng Hạng', price: 650000 },
        { id: 102, name: 'Khăn Lụa Tơ Tằm Bảo Lộc', price: 890000 },
      ],
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: false,
      createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
    },
    {
      id: 102,
      userId: 5,
      targetEmail: 'tranghz2003@gmail.com',
      title: '+20 Gift Coin',
      body: 'Bạn đã đăng nhập điểm danh ngày mới thành công.',
      category: 'COIN',
      iconType: 'GIGI_COIN',
      actionUrl: '/vi-xu',
      actionLabel: 'Xem ví',
      isMandatory: false,
      sendStatus: 'SENT',
      channel: 'IN_APP',
      retryCount: 0,
      isRead: false,
      createdAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    },
    {
      id: 104,
      userId: 5,
      eventId: 6,
      targetEmail: 'tranghz2003@gmail.com',
      title: 'Đang chờ gửi: Kỷ niệm yêu nhau với Bạn gái Linh',
      body: 'Lịch nhắc đã lên lịch và sẽ tự động gửi qua Web Push & Email vào lúc 09:00 ngày 08/12/2026 (trước 7 ngày).',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: '/trang-chu?recipientId=11',
      actionLabel: 'Xem chi tiết',
      isMandatory: false,
      sendStatus: 'PENDING',
      channel: 'EMAIL',
      retryCount: 0,
      isRead: false,
      scheduledAt: '2026-12-08T02:00:00.000Z',
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    },
    {
      id: 105,
      userId: 5,
      eventId: 7,
      targetEmail: 'tranghz2003@gmail.com',
      title: 'Đúng ngày 13:00: Test Web Push 13:00 (Mẹ yêu)',
      body: 'Lịch nhắc đã lên lịch và sẽ tự động gửi qua Web Push lúc 13:00 hôm nay.',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: '/trang-chu?recipientId=10',
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      suggestedProducts: [
        { id: 101, name: 'Khăn lụa tơ tằm Bảo Lộc', price: 890000 },
        { id: 102, name: 'Máy ngâm chân massage thảo dược', price: 1250000 },
      ],
      sendStatus: 'PENDING',
      channel: 'WEB_PUSH',
      retryCount: 0,
      isRead: false,
      scheduledAt: '2026-11-28T06:00:00.000Z',
      createdAt: new Date().toISOString(),
    },
    {
      id: 106,
      userId: 5,
      eventId: 7,
      targetEmail: 'tranghz2003@gmail.com',
      title: 'Đúng ngày 13:00: Test Web Push 13:00 (Mẹ yêu)',
      body: 'Lịch nhắc đã lên lịch và sẽ tự động gửi qua Email lúc 13:00 hôm nay.',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: '/trang-chu?recipientId=10',
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      suggestedProducts: [
        { id: 101, name: 'Khăn lụa tơ tằm Bảo Lộc', price: 890000 },
        { id: 102, name: 'Máy ngâm chân massage thảo dược', price: 1250000 },
      ],
      sendStatus: 'PENDING',
      channel: 'EMAIL',
      retryCount: 0,
      isRead: false,
      scheduledAt: '2026-11-28T06:00:00.000Z',
      createdAt: new Date().toISOString(),
    },
  ];

  private readonly pushSubscriptions: PushSubscriptionRecord[] = [];
  /** Endpoint bị push service từ chối vĩnh viễn (404/410 hết hạn, 403 sai VAPID) */
  private readonly goneEndpoints = new Set<string>();
  private readonly mailTransporter: nodemailer.Transporter;

  private readonly vapidPublicKey =
    process.env.VAPID_PUBLIC_KEY ||
    'BH6CVOmx0bQF4eGzlO0OMjAUGg_Ei1blrpY0m2H9VguiSBwEkz9Bb7PV00ycqkI_N87eTkpNGHlQxiH57GOohs4';
  private readonly vapidPrivateKey =
    process.env.VAPID_PRIVATE_KEY ||
    'LdT6xrYFPYlaD6Iss10-c0uT3WfIEN6Ne_-3yIv7X7M';
  private readonly vapidSubject =
    process.env.VAPID_SUBJECT || 'mailto:admin@giftmatch.vn';

  private readonly userSettings = new Map<
    number,
    UserNotificationSettingValues
  >([
    [1, { ...createDefaultNotificationSettings(), channelWebPush: false }],
    [5, { ...createDefaultNotificationSettings(), channelWebPush: false }],
  ]);
  private customBroadcastSequence = 0;

  /** Thông báo hàng loạt do Admin lên lịch (gửi cho mọi người dùng qua 3 kênh đúng giờ hẹn) */
  private readonly adminBroadcasts = new Map<string, AdminBroadcastRecord>();

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    @Optional() private readonly persistence?: ReminderPersistenceService,
  ) {
    try {
      webpush.setVapidDetails(
        this.vapidSubject,
        this.vapidPublicKey,
        this.vapidPrivateKey,
      );
    } catch {
      // Bỏ qua lỗi VAPID nếu dùng khóa thử nghiệm
    }

    if (process.env.SMTP_HOST && process.env.NODE_ENV !== 'test') {
      this.mailTransporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === 'true',
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 8000,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
    } else {
      this.mailTransporter = nodemailer.createTransport({
        jsonTransport: true,
      } as unknown as nodemailer.TransportOptions);
    }

    for (const event of this.events) {
      event.nextOccurrenceSolar = calculateNextOccurrenceSolar(
        event.calendarType,
        event.eventDay,
        event.eventMonth,
        event.eventYear ?? undefined,
        event.isLeapLunarMonth ?? false,
        event.repeatYearly,
      );
    }

    this.logIdSeq = Math.max(0, ...this.notificationLogs.map((l) => l.id));
    this.eventIdSeq = Math.max(0, ...this.events.map((e) => e.id));
  }

  private logIdSeq = 0;
  private eventIdSeq = 0;

  /**
   * Sổ ghi các lượt đã gửi theo lịch (độc lập với nhật ký) → Admin xóa nhật ký
   * không làm bộ quét hiểu nhầm là "chưa gửi" và gửi lại.
   */
  private readonly deliveredKeys = new Set<string>();

  /** Người dùng được bỏ qua nhắc điểm danh vì đã điểm danh — theo ngày (YYYY-MM-DD) */
  private readonly checkinSkippedByDate = new Map<string, Set<number>>();

  /**
   * Dọn lịch sử gửi hàng loạt quá hạn: điểm danh giữ 3 ngày, ngày lễ giữ 1 năm.
   */
  private pruneBroadcastHistory() {
    const todayVn = getVnDateStr();
    const oldestCheckin = this.addDaysToDateStr(
      todayVn,
      -(CHECKIN_HISTORY_DAYS - 1),
    );
    const oldestHoliday = this.addDaysToDateStr(todayVn, -HOLIDAY_HISTORY_DAYS);
    this.notificationLogs = this.notificationLogs.filter((log) => {
      if (!log.occurrenceDate) return true;
      if (log.campaign === 'DAILY_CHECKIN') {
        return log.occurrenceDate >= oldestCheckin;
      }
      if (log.campaign === 'NATIONAL_HOLIDAY') {
        return log.occurrenceDate >= oldestHoliday;
      }
      return true;
    });
    for (const date of this.checkinSkippedByDate.keys()) {
      if (date < oldestCheckin) this.checkinSkippedByDate.delete(date);
    }
  }

  /** Cấp id tăng dần, không bao giờ trùng (tránh `length + 1` gây trùng khi đã xóa / seed id lớn) */
  private nextLogId(): number {
    this.logIdSeq += 1;
    return this.logIdSeq;
  }

  private nextEventIdValue(): number {
    this.eventIdSeq += 1;
    return this.eventIdSeq;
  }

  /** Ngày diễn ra của năm kế tiếp (sau `occurrence`) cho sự kiện lặp hằng năm */
  private computeFollowingOccurrence(
    event: ReminderEventRecord,
    occurrence: string,
  ): string {
    const [y, m, d] = occurrence.split('-').map(Number);
    const dayAfter = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + 1, 12));
    return calculateNextOccurrenceSolar(
      event.calendarType,
      event.eventDay,
      event.eventMonth,
      undefined,
      event.isLeapLunarMonth ?? false,
      true,
      dayAfter,
    );
  }

  /**
   * Chu kỳ nhắc hiện hành của sự kiện:
   * - Nếu năm nay còn mốc chưa gửi → dùng năm nay.
   * - Nếu đã nhắc hết mốc và sự kiện lặp hằng năm → cộng năm, lên lịch nhắc cho năm sau.
   */
  public getReminderCycle(event: ReminderEventRecord) {
    const current = this.computeEventMilestones(event);
    if (current.nextMilestone || !event.repeatYearly) {
      return current;
    }
    const following = this.computeFollowingOccurrence(
      event,
      event.nextOccurrenceSolar,
    );
    return this.computeEventMilestones(event, following);
  }

  /** Lấy thời điểm "đại diện" của log để so sánh / phân nhóm */
  private getLogReferenceTime(log: NotificationRecord): string {
    if (log.sendStatus === 'PENDING') {
      return log.scheduledAt ?? log.createdAt;
    }
    return log.sentAt ?? log.scheduledAt ?? log.createdAt;
  }

  async onModuleInit() {
    if (this.persistence && process.env.NODE_ENV !== 'test') {
      const loaded = await this.persistence.initAndLoad();
      if (loaded) {
        this.events.splice(0, this.events.length, ...loaded.events);
        this.pushSubscriptions.splice(
          0,
          this.pushSubscriptions.length,
          ...loaded.pushSubscriptions,
        );
        this.notificationLogs = [...loaded.notificationLogs];
        this.userSettings.clear();
        for (const [uid, setting] of loaded.userSettings.entries()) {
          this.userSettings.set(uid, setting);
        }
        this.eventIdSeq = loaded.maxEventId;
        this.logIdSeq = loaded.maxLogId;
        this.deliveredKeys.clear();
        for (const event of this.events) {
          event.nextOccurrenceSolar = calculateNextOccurrenceSolar(
            event.calendarType,
            event.eventDay,
            event.eventMonth,
            event.eventYear ?? undefined,
            event.isLeapLunarMonth ?? false,
            event.repeatYearly,
          );
        }
      }
    }

    this.logger.log(
      'ReminderService: Khởi động cron scheduler quét nhắc hẹn định kỳ (M06 Background Worker)',
    );
    void this.runCronTick();

    const intervalMs = Number(process.env.REMINDER_CRON_INTERVAL_MS) || 15000;
    this.cronIntervalTimer = setInterval(() => {
      void this.runCronTick();
    }, intervalMs);
  }

  private isCronRunning = false;

  /**
   * Một nhịp cron: đồng bộ danh bạ người dùng, quét nhắc sự kiện / ngày lễ, nhắc điểm danh.
   * Bỏ qua nếu nhịp trước chưa chạy xong (gửi hàng loạt cho nhiều người dùng có thể lâu hơn 15s).
   */
  private async runCronTick() {
    if (this.isCronRunning) return;
    this.isCronRunning = true;
    try {
      await this.refreshUserDirectory();
      await this.runScheduledReminderScan();
      await this.runDailyCheckinReminder();
      await this.runAdminBroadcasts();
      this.pruneBroadcastHistory();
    } catch (err: unknown) {
      this.logger.error(
        `[Cron] Lỗi khi quét nhắc hẹn: ${(err as Error)?.message ?? String(err)}`,
      );
    } finally {
      this.isCronRunning = false;
    }
  }

  // -------------------------------------------------------------
  // Danh bạ người dùng (SVC-1) & trạng thái điểm danh (SVC-5)
  // -------------------------------------------------------------

  /** userId → email của toàn bộ người dùng trong hệ thống (đồng bộ từ user-service) */
  private readonly userDirectory = new Map<number, string | null>();
  private userDirectoryFetchedAt = 0;

  /**
   * Đồng bộ danh sách người dùng từ user-service (5 phút / lần, phân trang).
   * user-service tắt → giữ danh bạ cũ + người dùng đã biết (Graceful Degradation).
   */
  public async refreshUserDirectory(force = false) {
    if (
      !force &&
      Date.now() - this.userDirectoryFetchedAt < USER_DIRECTORY_TTL_MS
    ) {
      return;
    }
    this.userDirectoryFetchedAt = Date.now();
    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    try {
      for (let page = 1; page <= USER_DIRECTORY_MAX_PAGES; page++) {
        const res = await this.resilientHttp.request<unknown>({
          serviceName: 'user-service',
          url: `${userServiceUrl}/api/v1/internal/users/notification-targets?page=${page}&limit=${USER_DIRECTORY_PAGE_SIZE}`,
          method: 'GET',
          headers: internalServiceHeaders(),
          timeoutMs: 3000,
          maxRetries: 1,
        });
        const payload = res.data as
          | {
              data?: { items?: unknown[]; hasNextPage?: boolean };
              items?: unknown[];
              hasNextPage?: boolean;
            }
          | undefined;
        const body = payload?.data ?? payload;
        const items = body?.items ?? [];
        for (const item of items) {
          if (typeof item !== 'object' || item === null) continue;
          const { id, email } = item as Record<string, unknown>;
          if (typeof id !== 'number') continue;
          this.userDirectory.set(id, typeof email === 'string' ? email : null);
        }
        if (!body?.hasNextPage || items.length === 0) break;
      }
    } catch (err: unknown) {
      this.logger.warn(
        `[UserDirectory] Không đồng bộ được danh sách người dùng từ user-service: ${(err as Error)?.message ?? String(err)}`,
      );
    }
  }

  /**
   * Lấy danh sách userId đã điểm danh hôm nay từ billing-service (theo lô).
   * Trả `null` nếu billing-service không phản hồi (không xác định được).
   */
  private async fetchCheckedInUserIds(
    userIds: number[],
  ): Promise<Set<number> | null> {
    const billingServiceUrl =
      process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005';
    const result = new Set<number>();
    try {
      for (let i = 0; i < userIds.length; i += CHECKIN_STATUS_BATCH_SIZE) {
        const batch = userIds.slice(i, i + CHECKIN_STATUS_BATCH_SIZE);
        const res = await this.resilientHttp.request<unknown>({
          serviceName: 'billing-service',
          url: `${billingServiceUrl}/api/v1/wallet/checkin/today-status`,
          method: 'POST',
          headers: internalServiceHeaders(),
          body: { userIds: batch },
          timeoutMs: 3000,
          maxRetries: 1,
        });
        const payload = res.data as
          | {
              data?: { checkedInUserIds?: unknown[] };
              checkedInUserIds?: unknown[];
            }
          | undefined;
        const ids =
          payload?.data?.checkedInUserIds ?? payload?.checkedInUserIds ?? [];
        for (const id of ids) {
          if (typeof id === 'number') result.add(id);
        }
      }
      return result;
    } catch (err: unknown) {
      this.logger.warn(
        `[Checkin] Không lấy được trạng thái điểm danh từ billing-service: ${(err as Error)?.message ?? String(err)}`,
      );
      return null;
    }
  }

  /** Đã có thiết bị đăng ký Web Push còn hoạt động hay chưa */
  private hasActivePushSubscription(userId: number): boolean {
    return this.pushSubscriptions.some(
      (s) => s.userId === userId && s.isActive,
    );
  }

  /**
   * Kênh Web Push có hiệu lực: bật trong cài đặt hoặc đã đăng ký thiết bị nhận
   * (khớp với giá trị `channelWebPush` mà màn Cấu hình thông báo hiển thị).
   */
  private isWebPushEnabled(userId: number): boolean {
    const setting = this.userSettings.get(userId);
    return setting?.channelWebPush ?? this.hasActivePushSubscription(userId);
  }

  /** Các kênh nhận thông báo hàng loạt (điểm danh / ngày lễ) đang bật của người dùng */
  private getBroadcastChannels(userId: number): string[] {
    const setting = this.userSettings.get(userId);
    const channels: string[] = [];
    if (setting?.channelInApp !== false) channels.push('IN_APP');
    if (setting?.channelEmail !== false) channels.push('EMAIL');
    // Web Push là 1 kênh chính (không phải dự phòng): luôn gửi trừ khi người dùng tắt hẳn
    if (setting?.channelWebPush !== false) channels.push('WEB_PUSH');
    return channels;
  }

  /** Thời điểm người dùng đổi giờ nhắc điểm danh / lịch nhắc ngày lễ gần nhất (ms) */
  private readonly broadcastScheduleChangedAt = new Map<
    number,
    { checkin?: number; holiday?: number }
  >();

  /**
   * Mốc nhắc có giờ hẹn trước lần đổi cấu hình gần nhất → coi như đã qua, không gửi bù.
   */
  private isChangedAfter(
    userId: number,
    kind: 'checkin' | 'holiday',
    scheduledAt: Date,
  ): boolean {
    const changedAt = this.broadcastScheduleChangedAt.get(userId)?.[kind];
    return changedAt !== undefined && changedAt > scheduledAt.getTime();
  }

  /**
   * Gửi 1 thông báo hàng loạt cho 1 người dùng qua 1 kênh; trả về trạng thái gửi.
   * In-app luôn thành công vì chỉ ghi vào trung tâm thông báo.
   */
  private async dispatchBroadcastChannel(params: {
    userId: number;
    channel: string;
    targetEmail: string;
    title: string;
    body: string;
    actionUrl: string;
    emailSubject: string;
    emailHtml: string;
  }): Promise<{ status: 'SENT' | 'FAILED'; lastError: string | null }> {
    if (params.channel === 'EMAIL') {
      const res = await this.dispatchEmail({
        to: params.targetEmail,
        subject: params.emailSubject,
        html: params.emailHtml,
      });
      return res.success
        ? { status: 'SENT', lastError: null }
        : {
            status: 'FAILED',
            lastError: res.error ?? 'Gửi email qua SMTP thất bại',
          };
    }
    if (params.channel === 'WEB_PUSH') {
      const res = await this.dispatchWebPush(
        { userId: params.userId, email: params.targetEmail },
        { title: params.title, body: params.body, url: params.actionUrl },
      );
      if (res.sent > 0) return { status: 'SENT', lastError: null };
      return {
        status: 'FAILED',
        lastError:
          res.failed > 0
            ? 'Web push subscription đã hết hạn (410 Gone)'
            : 'Chưa có thiết bị nào đăng ký nhận Web Push',
      };
    }
    return { status: 'SENT', lastError: null };
  }

  onModuleDestroy() {
    if (this.cronIntervalTimer) {
      clearInterval(this.cronIntervalTimer);
      this.cronIntervalTimer = null;
    }
  }

  /**
   * Helper: Tính toán thông tin các mốc nhắc nhở (milestones) của một sự kiện
   * cho một chu kỳ (mặc định là `nextOccurrenceSolar`). Giờ nhắc tính theo giờ Việt Nam.
   */
  public computeEventMilestones(
    event: ReminderEventRecord,
    occurrence: string = event.nextOccurrenceSolar,
  ) {
    const milestones = this.getEffectiveMilestones(event);
    const nowMs = Date.now();

    const list = milestones
      .map((daysBefore) => {
        const scheduledDate = vnDateTime(
          occurrence,
          event.remindTime,
          daysBefore,
        );
        return {
          daysBefore,
          scheduledDate,
          scheduledIso: scheduledDate.toISOString(),
          isUpcoming: scheduledDate.getTime() > nowMs,
        };
      })
      .sort((a, b) => a.scheduledDate.getTime() - b.scheduledDate.getTime());

    const upcoming = list.filter((m) => m.isUpcoming);
    const nextMilestone = upcoming[0] ?? null;

    let remindMilestonesText = 'Không nhắc nhở';
    if (milestones.length > 0) {
      const maxDays = Math.max(...milestones);
      const minDays = Math.min(...milestones);
      const endText = minDays === 0 ? 'đúng ngày' : `trước ${minDays} ngày`;
      remindMilestonesText =
        maxDays === 0
          ? 'Nhắc trong ngày (1 lần)'
          : `Mỗi ngày từ trước ${maxDays} ngày đến ${endText} (${milestones.length} lần)`;
    }

    let nextReminderAtText = 'Đã hoàn thành';
    if (nextMilestone) {
      const p = getVnParts(nextMilestone.scheduledDate);
      nextReminderAtText = `${pad2(p.hours)}:${pad2(p.minutes)} - ${pad2(p.day)}/${pad2(p.month)}/${p.year}`;
    }

    return {
      eventDate: occurrence,
      remindMilestones: remindMilestonesText,
      remindersRemaining: upcoming.length,
      totalReminders: milestones.length,
      nextReminderAt: nextReminderAtText,
      nextMilestone,
    };
  }

  /** Các kênh gửi của sự kiện sau khi lọc theo cấu hình bật/tắt của người dùng */
  /**
   * Các mốc nhắc thực sự có hiệu lực: mốc của sự kiện, bỏ các mốc người dùng đã tắt
   * trong Cấu hình thông báo (7 ngày / 3 ngày / 1 ngày / đúng ngày). Bật lại → mốc có hiệu lực lại.
   */
  private getEffectiveMilestones(event: ReminderEventRecord): number[] {
    const days = event.remindDaysBefore ?? [];
    if (days.length === 0) return [];
    const setting = this.userSettings.get(event.userId);
    const isOffsetEnabled = (offset: number) => {
      if (offset === 7) return setting?.remindEvent7Days !== false;
      if (offset === 3) return setting?.remindEvent3Days !== false;
      if (offset === 1) return setting?.remindEvent1Day !== false;
      return true;
    };
    // Mốc "nhắc trước N ngày" → nhắc mỗi ngày 1 lần từ N ngày trước đến đúng ngày (N+1 lần).
    // Mốc bị tắt trong Cấu hình thông báo → lùi về mốc gần nhất còn bật (7 → 3 → 1 → 0).
    const maxOffset = Math.max(...days);
    const offset =
      [7, 3, 1, 0].find((o) => o <= maxOffset && isOffsetEnabled(o)) ?? 0;
    const result: number[] = [];
    for (let d = offset; d >= 0; d--) {
      if (d === 0 && setting?.remindEventSameDay === false) continue;
      result.push(d);
    }
    return result;
  }

  private async getEventGiftSuggestions(
    event: ReminderEventRecord,
  ): Promise<SuggestedProduct[]> {
    if (
      this.userSettings.get(event.userId)?.giftRecommendations === false ||
      event.recipientId <= 0
    ) {
      return [];
    }

    const matchingServiceUrl =
      process.env.MATCHING_SERVICE_URL ?? 'http://localhost:3003';
    const relationship = this.resolveMatchingRelationship(
      event.recipientRelationship,
    );
    const occasion = this.resolveMatchingOccasion(event);

    try {
      const response = await this.resilientHttp.request<unknown>({
        serviceName: 'matching-service',
        url: `${matchingServiceUrl}/api/v1/matching/sessions`,
        method: 'POST',
        headers: internalServiceHeaders(),
        body: {
          userId: event.userId,
          recipientId: event.recipientId,
          recipientName: event.recipientNameSnapshot,
          relationship,
          occasionSlug: occasion,
          budgetMin: 0,
          budgetMax: 1_500_000,
          useCoinBoost: false,
        },
        timeoutMs: 5000,
        maxRetries: 0,
      });

      const responseData = response.data;
      const session =
        this.isRecord(responseData) && 'data' in responseData
          ? responseData.data
          : responseData;
      if (!this.isRecord(session) || !Array.isArray(session.recommendations)) {
        this.logger.warn(
          `[GiftSuggestions] Matching service returned no recommendations for event #${event.id}.`,
        );
        return [];
      }

      return session.recommendations
        .flatMap((recommendation): SuggestedProduct[] => {
          if (!this.isRecord(recommendation)) return [];
          const id =
            typeof recommendation.productId === 'number'
              ? recommendation.productId
              : recommendation.id;
          const name =
            typeof recommendation.productName === 'string'
              ? recommendation.productName
              : recommendation.name;
          const price =
            typeof recommendation.price === 'number'
              ? recommendation.price
              : Number(recommendation.price);

          if (
            typeof id !== 'number' ||
            !Number.isInteger(id) ||
            id < 1 ||
            typeof name !== 'string' ||
            name.trim().length === 0 ||
            !Number.isFinite(price)
          ) {
            return [];
          }
          return [{ id, name, price }];
        })
        .slice(0, 3);
    } catch (error: unknown) {
      this.logger.warn(
        `[GiftSuggestions] Matching service unavailable for event #${event.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return [];
    }
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  private resolveMatchingRelationship(value?: string | null): string {
    const normalized = (value ?? '')
      .normalize('NFD')
      .replaceAll(/[\u0300-\u036f]/gu, '')
      .replaceAll(/[đĐ]/gu, 'd')
      .toLowerCase();

    if (normalized.includes('sep')) return 'BOSS';
    if (normalized.includes('dong nghiep')) return 'COLLEAGUE';
    if (normalized.includes('ban be')) return 'FRIEND';
    if (normalized.includes('nguoi yeu')) return 'LOVER';
    if (normalized === 'me') return 'MOTHER';
    if (normalized === 'bo' || normalized === 'cha') return 'FATHER';
    if (normalized.includes('gia dinh')) return 'PARENT';
    if (normalized.includes('doi tac')) return 'PARTNER';
    return 'OTHER';
  }

  private resolveMatchingOccasion(event: ReminderEventRecord): string {
    if (event.eventType === 'BIRTHDAY') return 'sinh-nhat';
    if (
      event.eventType === 'ANNIVERSARY' ||
      event.eventType === 'WORK_ANNIVERSARY'
    ) {
      return 'ky-niem';
    }

    const title = event.title.toLowerCase();
    if (title.includes('20/10')) return '20-10';
    if (title.includes('20/11')) return '20-11';
    if (title.includes('8/3')) return '8-3';
    if (title.includes('tết')) return 'tet';
    if (title.includes('giáng sinh') || title.includes('noel')) {
      return 'giang-sinh';
    }
    return 'khac';
  }

  private getEnabledChannels(event: ReminderEventRecord): string[] {
    const userSetting = this.userSettings.get(event.userId);
    const channels =
      event.notifyChannels && event.notifyChannels.length > 0
        ? event.notifyChannels
        : ['WEB_PUSH', 'EMAIL'];
    return channels.filter((ch) => {
      if (ch === 'EMAIL') return userSetting?.channelEmail !== false;
      if (ch === 'WEB_PUSH') return this.isWebPushEnabled(event.userId);
      return true;
    });
  }

  /**
   * Log có thời điểm gửi dự kiến (scheduledAt) lớn hơn hiện tại thì chưa thể là đã gửi
   * → đưa về trạng thái PENDING, đồng thời chỉ giữ 1 bản PENDING cho mỗi (sự kiện, kênh).
   */
  private normalizeFuturePendingLogs() {
    const nowMs = Date.now();
    for (const log of this.notificationLogs) {
      if (
        log.sendStatus !== 'PENDING' &&
        log.scheduledAt &&
        new Date(log.scheduledAt).getTime() > nowMs
      ) {
        log.sendStatus = 'PENDING';
        log.sentAt = null;
        log.lastError = null;
      }
    }

    const seenPending = new Set<string>();
    this.notificationLogs = this.notificationLogs.filter((log) => {
      if (log.sendStatus !== 'PENDING' || !log.eventId) return true;
      const key = `${log.eventId}:${log.channel}`;
      if (seenPending.has(key)) return false;
      seenPending.add(key);
      return true;
    });
  }

  /**
   * Đảm bảo mỗi sự kiện còn mốc nhắc trong tương lai luôn có bản ghi PENDING (mỗi kênh 1 bản)
   * hiển thị trên Admin. Sự kiện đã nhắc hết mốc:
   * - Lặp hằng năm → PENDING được lên lịch cho mốc đầu tiên của năm sau.
   * - Không lặp → xóa PENDING (không còn gì để gửi).
   */
  public ensureUpcomingPendingLogs() {
    this.normalizeFuturePendingLogs();

    for (const event of this.events) {
      const hasMilestones =
        event.isActive && this.getEffectiveMilestones(event).length > 0;
      const info = hasMilestones ? this.getReminderCycle(event) : null;
      const next = info?.nextMilestone ?? null;
      const enabledChannels = next ? this.getEnabledChannels(event) : [];

      // Xóa PENDING không còn hợp lệ (kênh bị tắt, hết mốc nhắc, sự kiện bị tắt)
      this.notificationLogs = this.notificationLogs.filter(
        (l) =>
          !(
            l.eventId === event.id &&
            l.sendStatus === 'PENDING' &&
            !enabledChannels.includes(l.channel)
          ),
      );

      if (!info || !next) continue;

      const targetEmail =
        event.userEmail ?? this.resolveUserEmail(event.userId);
      const suggestedProducts: SuggestedProduct[] = [];
      const dStr =
        next.daysBefore === 0 ? 'Đúng ngày' : `Trước ${next.daysBefore} ngày`;

      for (const ch of enabledChannels) {
        const fields = {
          suggestedProducts,
          actionLabel:
            suggestedProducts.length > 0 ? 'Xem gợi ý' : 'Xem chi tiết',
          title: `Đang chờ gửi: ${event.title} (${event.recipientNameSnapshot})`,
          body: `Lịch nhắc sẽ tự động gửi qua ${ch === 'WEB_PUSH' ? 'Web Push' : 'Email'} vào lúc ${info.nextReminderAt} (${dStr}).`,
          scheduledAt: next.scheduledIso,
          occurrenceDate: info.eventDate,
          daysBefore: next.daysBefore,
          eventDate: info.eventDate,
          remindMilestones: info.remindMilestones,
          remindersRemaining: info.remindersRemaining,
          totalReminders: info.totalReminders,
          nextReminderAt: info.nextReminderAt,
        };
        const existingPending = this.notificationLogs.find(
          (l) =>
            l.eventId === event.id &&
            l.channel === ch &&
            l.sendStatus === 'PENDING',
        );
        if (existingPending) {
          Object.assign(existingPending, fields);
          continue;
        }
        this.notificationLogs.unshift({
          id: this.nextLogId(),
          userId: event.userId,
          eventId: event.id,
          targetEmail,
          category: 'REMINDER',
          iconType: 'GIGI_REMINDER',
          actionUrl: `/trang-chu?recipientId=${event.recipientId}`,
          isMandatory: false,
          sendStatus: 'PENDING',
          channel: ch,
          retryCount: 0,
          isRead: false,
          createdAt: new Date().toISOString(),
          ...fields,
        });
      }
    }
  }

  /**
   * Bộ quét định kỳ tự động (Cron Scheduler) chạy ngầm mỗi 15 giây:
   * - Sự kiện lặp hằng năm đã qua ngày diễn ra → cộng năm (nextOccurrenceSolar năm sau)
   * - Mốc nhắc (7/3/1/0 ngày) đã đến giờ hẹn → gửi Web Push / Email / In-App,
   *   chuyển bản PENDING thành log gửi (mỗi lần gửi 1 log riêng, có daysBefore + sentAt)
   * - Cuối cùng đồng bộ lại PENDING cho mốc tiếp theo (hoặc mốc đầu tiên của năm sau)
   */
  public async runScheduledReminderScan() {
    const todayVn = getVnDateStr();
    const [ty, tm, td] = todayVn.split('-').map(Number);
    const todayRef = new Date(Date.UTC(ty, tm - 1, td, 12));

    for (const event of this.events) {
      if (!event.isActive) continue;

      if (event.repeatYearly && event.nextOccurrenceSolar < todayVn) {
        const previous = event.nextOccurrenceSolar;
        event.nextOccurrenceSolar = calculateNextOccurrenceSolar(
          event.calendarType,
          event.eventDay,
          event.eventMonth,
          undefined,
          event.isLeapLunarMonth ?? false,
          true,
          todayRef,
        );
        event.updatedAt = new Date().toISOString();
        this.logger.log(
          `[Yearly] Event #${event.id} "${event.title}" đã qua ngày ${previous}. Năm sau: ${event.nextOccurrenceSolar}`,
        );
      }

      await this.dispatchDueMilestone(event);
    }

    await this.runNationalHolidayReminders();
    this.ensureUpcomingPendingLogs();
  }

  /** Cấu hình nhắc ngày lễ cả nước của người dùng (mặc định bật, 08:00, trước 3 ngày) */
  private getHolidaySetting(userId: number) {
    const setting = this.userSettings.get(userId);
    return {
      enabled: setting?.remindSpecialHolidays !== false,
      remindTime:
        setting?.specialHolidayRemindTime ?? DEFAULT_HOLIDAY_REMIND_TIME,
      daysBefore:
        setting?.specialHolidayDaysBefore ?? DEFAULT_HOLIDAY_DAYS_BEFORE,
    };
  }

  /** Ngày lễ đã được nhắc cho người dùng ở mốc `daysBefore` của chu kỳ `occurrenceDate` qua kênh `channel` chưa */
  private holidayDeliveryKey(params: {
    userId: number;
    holidayKey: string;
    occurrenceDate: string;
    daysBefore: number;
    channel: string;
  }) {
    return `NATIONAL_HOLIDAY:${params.holidayKey}:${params.occurrenceDate}:${params.userId}:${params.daysBefore}:${params.channel}`;
  }

  private isHolidayMilestoneSent(params: {
    userId: number;
    holidayKey: string;
    occurrenceDate: string;
    daysBefore: number;
    channel: string;
  }) {
    if (this.deliveredKeys.has(this.holidayDeliveryKey(params))) return true;
    return this.notificationLogs.some(
      (l) =>
        l.userId === params.userId &&
        l.holidayKey === params.holidayKey &&
        l.occurrenceDate === params.occurrenceDate &&
        l.daysBefore === params.daysBefore &&
        l.channel === params.channel &&
        l.sendStatus !== 'PENDING',
    );
  }

  /**
   * Lịch nhắc của một ngày lễ cho người dùng. "Nhắc trước N ngày" = mỗi ngày 1 lần
   * từ N ngày trước đến đúng ngày lễ (N + 1 lần), vào khung giờ đã cấu hình.
   * Hết mốc của năm nay → lên lịch cho năm sau.
   */
  private computeHolidaySchedule(holiday: NationalHoliday, userId: number) {
    const setting = this.getHolidaySetting(userId);
    const nowMs = Date.now();
    const milestones: number[] = [];
    for (let d = setting.daysBefore; d >= 0; d--) milestones.push(d);

    const buildCycle = (occurrenceDate: string) => {
      const upcoming = milestones
        .map((daysBefore) => ({
          daysBefore,
          at: vnDateTime(occurrenceDate, setting.remindTime, daysBefore),
        }))
        .filter((m) => m.at.getTime() > nowMs);
      return { occurrenceDate, upcoming };
    };

    let cycle = buildCycle(getNextHolidayOccurrence(holiday, getVnDateStr()));
    if (cycle.upcoming.length === 0) {
      const [y, m, d] = cycle.occurrenceDate.split('-').map(Number);
      const dayAfter = new Date(Date.UTC(y, m - 1, d + 1));
      cycle = buildCycle(
        getNextHolidayOccurrence(holiday, dayAfter.toISOString().slice(0, 10)),
      );
    }
    const next = cycle.upcoming[0];
    return {
      ...setting,
      occurrenceDate: cycle.occurrenceDate,
      daysLeft: this.computeDaysRemaining(cycle.occurrenceDate),
      remindAt:
        next?.at ??
        vnDateTime(
          cycle.occurrenceDate,
          setting.remindTime,
          setting.daysBefore,
        ),
      totalReminders: milestones.length,
      remindersRemaining: cycle.upcoming.length,
    };
  }

  /**
   * Nhắc ngày lễ cả nước hằng năm (20/11, 20/10, 8/3, Tết...):
   * mỗi ngày 1 lần từ `specialHolidayDaysBefore` ngày trước đến đúng ngày lễ,
   * vào `specialHolidayRemindTime` (mặc định 08:00, trước 3 ngày → 4 lần trong 4 ngày).
   */
  public async runNationalHolidayReminders() {
    const nowMs = Date.now();
    for (const userId of this.getBroadcastUserIds()) {
      const setting = this.getHolidaySetting(userId);
      if (!setting.enabled) continue;

      for (const holiday of NATIONAL_HOLIDAYS) {
        const occurrenceDate = getNextHolidayOccurrence(
          holiday,
          getVnDateStr(),
        );
        // Mốc của hôm nay: còn bao nhiêu ngày đến lễ (chỉ nhắc khi nằm trong khoảng N..0)
        const daysLeft = this.computeDaysRemaining(occurrenceDate);
        if (daysLeft < 0 || daysLeft > setting.daysBefore) continue;
        const remindAt = vnDateTime(
          occurrenceDate,
          setting.remindTime,
          daysLeft,
        );
        if (nowMs < remindAt.getTime()) continue;
        // Người dùng đổi giờ / số ngày nhắc sau giờ hẹn hôm nay → mốc hôm nay đã qua, không gửi bù
        if (this.isChangedAfter(userId, 'holiday', remindAt)) continue;

        // Người dùng đã tự tạo sự kiện cho đúng ngày lễ này → để nhắc sự kiện cá nhân lo, tránh trùng
        const hasOwnEvent = this.events.some(
          (e) =>
            e.userId === userId &&
            e.isActive &&
            e.eventType === 'HOLIDAY' &&
            e.nextOccurrenceSolar === occurrenceDate,
        );
        if (hasOwnEvent) continue;

        await this.sendHolidayReminder({
          userId,
          holiday,
          occurrenceDate,
          scheduledAt: remindAt,
        });
      }
    }
  }

  /**
   * Lấy 3 gợi ý quà đúng dịp lễ từ catalog-service (lọc theo tag của dịp).
   * Catalog-service tắt / timeout → trả `fallbackReason`, vẫn gửi nhắc (Graceful Degradation).
   */
  private readonly holidayGiftCache = new Map<
    string,
    { fetchedAt: number; products: SuggestedProduct[] }
  >();

  private async fetchHolidayGiftSuggestions(holiday: NationalHoliday) {
    // Gửi hàng loạt cho nhiều người dùng → dùng lại gợi ý trong 10 phút, không gọi catalog mỗi người
    const cached = this.holidayGiftCache.get(holiday.key);
    if (cached && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
      return { products: cached.products, fallbackReason: null };
    }
    const catalogServiceUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';
    try {
      const res = await this.resilientHttp.request<unknown>({
        serviceName: 'catalog-service',
        url: `${catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: { budgetMax: 1500000 },
        timeoutMs: 1500,
        maxRetries: 1,
      });
      const payload = res.data as
        | { data?: { items?: unknown[] }; items?: unknown[] }
        | undefined;
      const items = payload?.data?.items ?? payload?.items ?? [];
      const products = items
        .filter((item) => matchesHolidayTags(item, holiday.giftTags))
        .sort((a, b) => productScore(b) - productScore(a))
        .map(toSuggestedProduct)
        .filter((p): p is SuggestedProduct => p !== null)
        .slice(0, 3);
      this.holidayGiftCache.set(holiday.key, {
        fetchedAt: Date.now(),
        products,
      });
      return { products, fallbackReason: null };
    } catch {
      return {
        products: [] as SuggestedProduct[],
        fallbackReason:
          'Catalog-service không phản hồi hoặc timeout (vẫn gửi nhắc ngày lễ nhưng không kèm gợi ý)',
      };
    }
  }

  /** Gửi nhắc ngày lễ của hôm nay cho 1 người dùng qua các kênh đang bật; mỗi ngày mỗi kênh chỉ 1 lần */
  private async sendHolidayReminder(params: {
    userId: number;
    holiday: NationalHoliday;
    occurrenceDate: string;
    scheduledAt: Date;
    force?: boolean;
  }) {
    const { userId, holiday, occurrenceDate } = params;
    const userSetting = this.userSettings.get(userId);
    const channels = this.getBroadcastChannels(userId);

    const daysLeft = Math.max(0, this.computeDaysRemaining(occurrenceDate));
    const pendingChannels = params.force
      ? channels
      : channels.filter(
          (channel) =>
            !this.isHolidayMilestoneSent({
              userId,
              holidayKey: holiday.key,
              occurrenceDate,
              daysBefore: daysLeft,
              channel,
            }),
        );
    if (pendingChannels.length === 0) return [];

    const wantGifts = userSetting?.giftRecommendations !== false;
    const gifts = wantGifts
      ? await this.fetchHolidayGiftSuggestions(holiday)
      : { products: [] as SuggestedProduct[], fallbackReason: null };
    const suggestedProducts = gifts.products;
    const baseStatus: 'SENT' | 'SENT_WITH_FALLBACK' = gifts.fallbackReason
      ? 'SENT_WITH_FALLBACK'
      : 'SENT';

    const [, m, d] = occurrenceDate.split('-').map(Number);
    const dateText = `${pad2(d)}/${pad2(m)}`;
    const title =
      daysLeft === 0
        ? `Hôm nay là ${holiday.name} 🎁`
        : `Còn ${daysLeft} ngày nữa đến ${holiday.name} (${dateText})`;
    const giftText = wantGifts
      ? suggestedProducts.length > 0
        ? ` GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý quà đúng dịp!`
        : ` Gợi ý: ${holiday.giftIdeas}.`
      : '';
    const body = `Đừng quên chuẩn bị quà và lời chúc cho ${holiday.recipientHint}.${giftText}`;
    const actionUrl = `/goi-y-qua?q=${encodeURIComponent(holiday.searchQuery)}`;
    const actionLabel = wantGifts ? 'Xem gợi ý' : 'Xem chi tiết';
    const targetEmail = this.resolveUserEmail(userId);

    const created: NotificationRecord[] = [];
    for (const ch of pendingChannels) {
      this.deliveredKeys.add(
        this.holidayDeliveryKey({
          userId,
          holidayKey: holiday.key,
          occurrenceDate,
          daysBefore: daysLeft,
          channel: ch,
        }),
      );
      let sendStatus: NotificationRecord['sendStatus'] = baseStatus;
      let lastError: string | null = null;

      if (ch === 'EMAIL') {
        const res = await this.dispatchEmail({
          to: targetEmail,
          subject: `[GiftMatch Nhắc ngày lễ] ${title}`,
          html: generateReminderEmailHtml({
            recipientName: holiday.recipientHint,
            eventTitle: holiday.name,
            daysLeft,
            eventDate: occurrenceDate,
            suggestedProducts,
            actionUrl,
          }),
        });
        if (!res.success) {
          sendStatus = 'FAILED';
          lastError = res.error ?? 'Gửi email qua SMTP thất bại';
        }
      } else if (ch === 'WEB_PUSH') {
        const res = await this.dispatchWebPush(
          { userId, email: targetEmail },
          { title, body, url: actionUrl },
        );
        if (res.sent === 0) {
          sendStatus = 'FAILED';
          lastError =
            res.failed > 0
              ? 'Web push subscription đã hết hạn (410 Gone)'
              : 'Chưa có thiết bị nào đăng ký nhận Web Push';
        }
      }

      const nowIso = new Date().toISOString();
      const record: NotificationRecord = {
        id: this.nextLogId(),
        userId,
        eventId: null,
        campaign: 'NATIONAL_HOLIDAY',
        holidayKey: holiday.key,
        targetEmail,
        title,
        body,
        category: 'REMINDER',
        iconType: 'GIGI_REMINDER',
        actionUrl,
        actionLabel,
        isMandatory: false,
        suggestedProducts,
        sendStatus: ch === 'IN_APP' ? 'SENT' : sendStatus,
        channel: ch,
        retryCount: 0,
        lastError: ch === 'IN_APP' ? null : lastError,
        fallbackReason: gifts.fallbackReason,
        isRead: false,
        scheduledAt: params.scheduledAt.toISOString(),
        eventDate: occurrenceDate,
        occurrenceDate,
        daysBefore: daysLeft,
        sentAt: nowIso,
        createdAt: nowIso,
      };
      this.notificationLogs.unshift(record);
      created.push(record);
      this.logger.log(
        `[Holiday] ${holiday.key} · userId=${userId} · ${ch} · ${record.sendStatus}`,
      );
    }
    return created;
  }

  /** Gửi mốc nhắc của hôm nay cho sự kiện nếu đã đến giờ hẹn và chưa gửi */
  private async dispatchDueMilestone(event: ReminderEventRecord) {
    const daysLeft = this.computeDaysRemaining(event.nextOccurrenceSolar);
    if (!this.getEffectiveMilestones(event).includes(daysLeft)) return;

    const occurrenceDate = event.nextOccurrenceSolar;
    const scheduledDate = vnDateTime(
      occurrenceDate,
      event.remindTime,
      daysLeft,
    );
    // Chưa đến giờ hẹn → bản PENDING do ensureUpcomingPendingLogs() quản lý
    if (Date.now() < scheduledDate.getTime()) return;
    // Sự kiện tạo / đổi lịch nhắc sau giờ hẹn của mốc này → mốc đã ở quá khứ, không gửi bù
    const scheduleChangedAt = event.scheduleChangedAt ?? event.createdAt;
    if (new Date(scheduleChangedAt).getTime() > scheduledDate.getTime()) return;

    // Mốc đã bị tắt trong Cấu hình thông báo → không gửi
    if (!this.getEffectiveMilestones(event).includes(daysLeft)) return;
    const userSetting = this.userSettings.get(event.userId);

    const deliveryKey = (ch: string) =>
      `EVENT:${event.id}:${occurrenceDate}:${daysLeft}:${ch}`;
    const alreadySent = (ch: string) =>
      this.deliveredKeys.has(deliveryKey(ch)) ||
      this.notificationLogs.some(
        (l) =>
          l.eventId === event.id &&
          l.channel === ch &&
          l.sendStatus !== 'PENDING' &&
          l.occurrenceDate === occurrenceDate &&
          l.daysBefore === daysLeft,
      );
    const channelsToSend = this.getEnabledChannels(event).filter(
      (channel) => !alreadySent(channel),
    );
    if (channelsToSend.length === 0) return;

    const targetEmail = event.userEmail ?? this.resolveUserEmail(event.userId);
    const notifTitle =
      daysLeft === 0
        ? `Đúng ngày hôm nay: ${event.title} (${event.recipientNameSnapshot})`
        : `Còn ${daysLeft} ngày: ${event.title} (${event.recipientNameSnapshot})`;
    const notifBody = `Đến giờ hẹn ${event.remindTime}! GiGi nhắc bạn chuẩn bị quà tặng và gửi lời chúc ý nghĩa cho ${event.recipientNameSnapshot}.`;
    const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;
    const existingSuggestions = this.notificationLogs.find(
      (log) =>
        log.eventId === event.id &&
        log.sendStatus !== 'PENDING' &&
        log.occurrenceDate === occurrenceDate &&
        log.daysBefore === daysLeft &&
        Array.isArray(log.suggestedProducts),
    )?.suggestedProducts;
    const suggestedProducts =
      existingSuggestions ?? (await this.getEventGiftSuggestions(event));
    const actionLabel =
      suggestedProducts.length > 0 ? 'Xem gợi ý' : 'Xem chi tiết';

    // Mốc vừa đến giờ đã nằm ở quá khứ → remindersRemaining đã được trừ 1 cho lần gửi này
    const milestoneInfo = this.computeEventMilestones(event);
    let nextReminderAt = milestoneInfo.nextReminderAt;
    if (milestoneInfo.remindersRemaining === 0 && event.repeatYearly) {
      nextReminderAt = `Năm sau: ${this.getReminderCycle(event).nextReminderAt}`;
    }
    const snapshot = {
      title: notifTitle,
      body: notifBody,
      suggestedProducts,
      eventTitle: event.title,
      recipientName: event.recipientNameSnapshot,
      userNote: event.notes?.trim() || null,
      actionLabel,
      scheduledAt: scheduledDate.toISOString(),
      occurrenceDate,
      daysBefore: daysLeft,
      eventDate: occurrenceDate,
      remindMilestones: milestoneInfo.remindMilestones,
      remindersRemaining: milestoneInfo.remindersRemaining,
      totalReminders: milestoneInfo.totalReminders,
      nextReminderAt,
    };

    const inAppNotificationId =
      userSetting?.channelInApp !== false && !alreadySent('IN_APP')
        ? this.nextLogId()
        : null;

    for (const ch of channelsToSend) {
      this.deliveredKeys.add(deliveryKey(ch));

      let channelStatus: 'SENT' | 'FAILED' = 'SENT';
      let lastError: string | null = null;

      if (ch === 'EMAIL') {
        const emailRes = await this.dispatchEmail({
          to: targetEmail,
          subject: `[GiftMatch Nhắc hẹn] ${notifTitle}`,
          html: generateReminderEmailHtml({
            recipientName: event.recipientNameSnapshot,
            eventTitle: event.title,
            daysLeft,
            eventDate: occurrenceDate,
            suggestedProducts,
            actionUrl,
          }),
        });
        if (!emailRes.success) {
          channelStatus = 'FAILED';
          lastError = emailRes.error ?? 'Gửi email qua SMTP thất bại';
        }
      } else if (ch === 'WEB_PUSH') {
        const pushRes = await this.dispatchWebPush(
          { userId: event.userId, email: targetEmail },
          {
            title: notifTitle,
            body: notifBody,
            url: inAppNotificationId
              ? `/thong-bao?notificationId=${inAppNotificationId}`
              : actionUrl,
            notificationId: inAppNotificationId ?? undefined,
          },
        );
        if (pushRes.sent === 0) {
          channelStatus = 'FAILED';
          lastError =
            pushRes.failed > 0
              ? 'Web push subscription đã hết hạn (410 Gone)'
              : 'Chưa có thiết bị nào đăng ký nhận Web Push';
        }
      }

      const nowIso = new Date().toISOString();
      const fields = {
        ...snapshot,
        sendStatus: channelStatus,
        lastError,
        sentAt: nowIso,
      };
      const pending = this.notificationLogs.find(
        (l) =>
          l.eventId === event.id &&
          l.channel === ch &&
          l.sendStatus === 'PENDING',
      );
      if (pending) {
        Object.assign(pending, fields);
      } else {
        this.notificationLogs.unshift({
          id: this.nextLogId(),
          userId: event.userId,
          eventId: event.id,
          targetEmail,
          category: 'REMINDER',
          iconType: 'GIGI_REMINDER',
          actionUrl,
          isMandatory: false,
          channel: ch,
          retryCount: 0,
          isRead: false,
          createdAt: nowIso,
          ...fields,
        });
      }
      this.logger.log(
        `[Send] Event #${event.id} · ${ch} · mốc ${daysLeft} ngày · ${channelStatus}`,
      );
    }

    // Thông báo IN-APP cho người dùng (duy nhất 1 lần mỗi mốc)
    if (userSetting?.channelInApp !== false && !alreadySent('IN_APP')) {
      this.deliveredKeys.add(deliveryKey('IN_APP'));
      const nowIso = new Date().toISOString();
      this.notificationLogs.unshift({
        id: inAppNotificationId ?? this.nextLogId(),
        userId: event.userId,
        eventId: event.id,
        targetEmail,
        category: 'REMINDER',
        iconType: 'GIGI_REMINDER',
        actionUrl,
        isMandatory: false,
        sendStatus: 'SENT',
        channel: 'IN_APP',
        retryCount: 0,
        isRead: false,
        sentAt: nowIso,
        createdAt: nowIso,
        ...snapshot,
      });
    }
  }

  /** Danh sách người dùng nhận thông báo hàng loạt: danh bạ user-service + người dùng reminder-service đã biết */
  private getBroadcastUserIds(): number[] {
    return [
      ...new Set([
        ...this.userDirectory.keys(),
        ...this.userSettings.keys(),
        ...this.events.map((e) => e.userId),
        ...this.pushSubscriptions.map((s) => s.userId),
      ]),
    ].sort((a, b) => a - b);
  }

  /** Giờ nhắc điểm danh (HH:mm giờ VN) của người dùng, mặc định 21:00 */
  private getCheckinRemindTime(userId: number): string {
    return (
      this.userSettings.get(userId)?.dailyCheckinRemindTime ??
      DEFAULT_CHECKIN_REMIND_TIME
    );
  }

  /**
   * Nhắc điểm danh nhận Xu GiGi hằng ngày vào giờ người dùng chọn (mặc định 21:00 giờ VN),
   * gửi đủ In-app, Email, Web Push (theo kênh đang bật), mỗi ngày 1 lần.
   * Chỉ nhắc người dùng CHƯA điểm danh hôm nay (hỏi billing-service theo lô);
   * billing-service không phản hồi → vẫn nhắc (ghi chú ở fallbackReason).
   */
  public async runDailyCheckinReminder() {
    const todayVn = getVnDateStr();
    const nowMs = Date.now();

    const dueUsers = this.getBroadcastUserIds().filter((userId) => {
      const setting = this.userSettings.get(userId);
      if (setting?.dailyCheckinReminder === false) return false;
      if (this.checkinSkippedByDate.get(todayVn)?.has(userId)) return false;
      const remindAt = vnDateTime(todayVn, this.getCheckinRemindTime(userId));
      if (nowMs < remindAt.getTime()) return false;
      if (this.isChangedAfter(userId, 'checkin', remindAt)) return false;
      return this.getBroadcastChannels(userId).some(
        (ch) => !this.isCheckinReminderSent(userId, todayVn, ch),
      );
    });
    if (dueUsers.length === 0) return;

    const checkedIn = await this.fetchCheckedInUserIds(dueUsers);
    const fallbackReason =
      checkedIn === null
        ? 'Billing-service không phản hồi — chưa xác định được trạng thái điểm danh, vẫn gửi nhắc'
        : null;

    for (const userId of dueUsers) {
      if (checkedIn?.has(userId)) {
        const skipped = this.checkinSkippedByDate.get(todayVn) ?? new Set();
        skipped.add(userId);
        this.checkinSkippedByDate.set(todayVn, skipped);
        continue;
      }
      await this.sendCheckinReminder({
        userId,
        todayVn,
        scheduledAt: vnDateTime(todayVn, this.getCheckinRemindTime(userId)),
        fallbackReason,
      });
    }
  }

  private isCheckinReminderSent(
    userId: number,
    dateVn: string,
    channel: string,
  ): boolean {
    if (
      this.deliveredKeys.has(`DAILY_CHECKIN:${dateVn}:${userId}:${channel}`)
    ) {
      return true;
    }
    return this.notificationLogs.some(
      (l) =>
        l.userId === userId &&
        l.campaign === 'DAILY_CHECKIN' &&
        l.occurrenceDate === dateVn &&
        l.channel === channel &&
        l.sendStatus !== 'PENDING',
    );
  }

  /** Gửi nhắc điểm danh hôm nay cho 1 người dùng qua các kênh chưa gửi */
  private async sendCheckinReminder(params: {
    userId: number;
    todayVn: string;
    scheduledAt: Date;
    fallbackReason: string | null;
  }) {
    const { userId, todayVn } = params;
    const targetEmail = this.resolveUserEmail(userId);
    const title = 'Nhắc điểm danh nhận Xu GiGi';
    const body = params.fallbackReason
      ? 'Nếu hôm nay bạn chưa điểm danh, hãy điểm danh trước 23:59 để duy trì chuỗi và nhận Xu GiGi mỗi ngày.'
      : 'Hôm nay bạn chưa điểm danh! Điểm danh trước 23:59 để duy trì chuỗi và nhận Xu GiGi mỗi ngày.';
    const actionUrl = '/vi-xu';
    const appUrl = process.env.APP_URL ?? 'https://giftmatch.vn';

    for (const channel of this.getBroadcastChannels(userId)) {
      if (this.isCheckinReminderSent(userId, todayVn, channel)) continue;
      this.deliveredKeys.add(`DAILY_CHECKIN:${todayVn}:${userId}:${channel}`);
      const result = await this.dispatchBroadcastChannel({
        userId,
        channel,
        targetEmail,
        title,
        body,
        actionUrl,
        emailSubject: '[GiftMatch] Nhắc điểm danh nhận Xu GiGi hôm nay',
        emailHtml: `<h2>${title}</h2><p>${body}</p><a href="${appUrl}/vi-xu">Điểm danh ngay</a>`,
      });
      // Billing không phản hồi chỉ ghi chú ở fallbackReason; kênh gửi được vẫn là SENT
      const sendStatus: NotificationRecord['sendStatus'] = result.status;
      const nowIso = new Date().toISOString();
      this.notificationLogs.unshift({
        id: this.nextLogId(),
        userId,
        campaign: 'DAILY_CHECKIN',
        targetEmail,
        title,
        body,
        category: 'COIN',
        iconType: 'GIGI_COIN',
        actionUrl,
        actionLabel: 'Điểm danh',
        isMandatory: false,
        // In-app luôn hiển thị trong trung tâm thông báo (SENT)
        sendStatus: channel === 'IN_APP' ? 'SENT' : sendStatus,
        channel,
        retryCount: 0,
        isRead: false,
        lastError: result.lastError,
        fallbackReason: params.fallbackReason,
        occurrenceDate: todayVn,
        eventDate: todayVn,
        remindMilestones: `Hằng ngày lúc ${this.getCheckinRemindTime(userId)}`,
        scheduledAt: params.scheduledAt.toISOString(),
        sentAt: nowIso,
        createdAt: nowIso,
      });
      this.logger.log(
        `[Checkin] userId=${userId} · ${channel} · ${channel === 'IN_APP' ? 'SENT' : sendStatus}`,
      );
    }
  }

  /**
   * Hàm phụ trợ tính số ngày còn lại đến sự kiện (theo ngày Việt Nam)
   */
  private computeDaysRemaining(dateSolarStr: string): number {
    const today = getVnParts();
    const [y, m, d] = dateSolarStr.split('-').map(Number);
    return Math.round(
      (Date.UTC(y, m - 1, d) -
        Date.UTC(today.year, today.month - 1, today.day)) /
        (1000 * 60 * 60 * 24),
    );
  }

  /**
   * Helper: Tìm email người dùng dựa trên subscriptions, events, hoặc tài khoản đã biết
   */
  private resolveUserEmail(userId: number, fallback?: string): string {
    const directoryEmail = this.userDirectory.get(userId);
    if (directoryEmail) return directoryEmail;
    const sub = this.pushSubscriptions.find(
      (s) => s.userId === userId && s.userEmail,
    );
    if (sub?.userEmail) return sub.userEmail;
    const event = this.events.find((e) => e.userId === userId && e.userEmail);
    if (event?.userEmail) return event.userEmail;
    if (userId === 5) return 'tranghz2003@gmail.com';
    if (userId === 1) return 'tu.user@giftmatch.vn';
    if (userId === 2) return 'admin@giftmatch.vn';
    return fallback || 'tranghz2003@gmail.com';
  }

  /**
   * Validate ngày Âm / Dương lịch (Rule 4xx bắt buộc)
   */
  private validateCalendarDate(
    calendarType: 'SOLAR' | 'LUNAR',
    day: number,
    month: number,
    year?: number,
    isLeap: boolean = false,
  ) {
    if (calendarType === 'LUNAR') {
      const res = validateLunarDate(day, month, year ?? 2026, isLeap);
      if (!res.isValid) {
        throw new BadRequestException({
          errorCode: 'INVALID_LUNAR_DATE',
          message: res.message,
        });
      }
    } else {
      const valid = isValidSolarDate(day, month, year ?? 2026);
      if (!valid) {
        throw new BadRequestException({
          errorCode: 'INVALID_CALENDAR_DATE',
          message: `Ngày ${day}/${month} Dương lịch không tồn tại (tháng 2 tối đa 28/29 ngày, các tháng khác 30/31 ngày).`,
        });
      }
    }
  }

  @Get('events')
  @ApiOperation({
    summary:
      'M06: Danh sách tất cả sự kiện của người dùng (có thể lọc theo tháng/recipient)',
  })
  listEvents(
    @Query('userId') userId?: string,
    @Query('month') month?: string,
    @Query('recipientId') recipientId?: string,
  ) {
    const uid = userId ? Number(userId) : 5;
    let result = this.events.filter((e) => e.userId === uid);

    if (recipientId) {
      result = result.filter((e) => e.recipientId === Number(recipientId));
    }

    if (month) {
      const m = Number(month);
      result = result.filter((e) => e.eventMonth === m);
    }

    return result.map((e) => ({
      ...e,
      daysLeft: this.computeDaysRemaining(e.nextOccurrenceSolar),
    }));
  }

  @Get('events/upcoming')
  @ApiOperation({
    summary:
      'M06: Danh sách sự kiện sắp tới của người dùng (tính đếm ngược ngày, sắp xếp tăng dần)',
  })
  listUpcomingEvents(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 5;
    const activeEvents = this.events.filter(
      (e) => e.userId === uid && e.isActive,
    );

    return activeEvents
      .map((e) => ({
        ...e,
        daysLeft: this.computeDaysRemaining(e.nextOccurrenceSolar),
      }))
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }

  @Get('events/:id')
  @ApiOperation({ summary: 'M06: Xem chi tiết một sự kiện' })
  getEventById(@Param('id') id: string) {
    const found = this.events.find((e) => e.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }
    return {
      ...found,
      daysLeft: this.computeDaysRemaining(found.nextOccurrenceSolar),
    };
  }

  @Post('events')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06: Tạo sự kiện mới (Kiểm tra ngày Âm/Dương lịch + Gọi SVC-1 kiểm tra hồ sơ người nhận hợp lệ)',
  })
  async createEvent(@Body() dto: CreateEventDto) {
    // 1. Kiểm tra ngày hợp lệ (Rule 4xx)
    this.validateCalendarDate(
      dto.calendarType,
      dto.eventDay,
      dto.eventMonth,
      dto.eventYear,
      dto.isLeapLunarMonth ?? false,
    );

    // 2. Kiểm tra hồ sơ người nhận (SVC-1) hoặc sử dụng tên snapshot người nhận mới
    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    let recipientName =
      dto.recipientNameSnapshot ||
      (dto.recipientId ? `Người nhận #${dto.recipientId}` : 'Người nhận');

    const recipientId = dto.recipientId ?? 0;

    if (recipientId > 0) {
      try {
        const recipientRes = await this.resilientHttp.request<{
          id: number;
          name: string;
        }>({
          serviceName: 'user-service',
          url: `${userServiceUrl}/api/v1/recipients/${recipientId}`,
          method: 'GET',
          timeoutMs: 1500,
          maxRetries: 0,
        });

        if (recipientRes?.data?.name) {
          recipientName = recipientRes.data.name;
        }
      } catch (error: unknown) {
        const httpErr = error as { status?: number; statusCode?: number };
        if (httpErr.status === 404 || httpErr.statusCode === 404) {
          throw new NotFoundException({
            errorCode: 'RECIPIENT_NOT_FOUND',
            message: `Không tìm thấy hồ sơ người nhận #${recipientId} tại SVC-1 (user-service).`,
          });
        }
        // Nếu SVC-1 tạm thời bận hoặc tắt, giữ snapshot mặc định để không làm đứt quãng demo
      }
    }

    // 3. Tự động tính ngày Dương lịch diễn ra tiếp theo (nextOccurrenceSolar)
    const nextOccurrenceSolar = calculateNextOccurrenceSolar(
      dto.calendarType,
      dto.eventDay,
      dto.eventMonth,
      dto.eventYear,
      dto.isLeapLunarMonth ?? false,
      dto.repeatYearly ?? true,
    );

    const created: ReminderEventRecord = {
      id: this.nextEventIdValue(),
      userId: dto.userId,
      recipientId,
      recipientNameSnapshot: recipientName,
      recipientRelationship: dto.recipientRelationship ?? null,
      title: dto.title,
      eventType: dto.eventType,
      calendarType: dto.calendarType,
      eventDay: dto.eventDay,
      eventMonth: dto.eventMonth,
      eventYear: dto.eventYear ?? null,
      isLeapLunarMonth: dto.isLeapLunarMonth ?? false,
      repeatYearly: dto.repeatYearly ?? true,
      nextOccurrenceSolar,
      remindDaysBefore: dto.remindDaysBefore ?? [7, 3, 1],
      remindTime: dto.remindTime ?? '08:00',
      notifyChannels: dto.notifyChannels ?? ['WEB_PUSH', 'EMAIL'],
      isActive: true,
      notes: dto.notes ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      daysLeft: this.computeDaysRemaining(nextOccurrenceSolar),
    };

    this.events.push(created);
    await this.persistence?.saveEvent(created);
    this.ensureUpcomingPendingLogs();
    return created;
  }

  @Patch('events/:id')
  @ApiOperation({
    summary: 'M06: Cập nhật sự kiện (sửa ngày, mốc nhắc, bật/tắt nhắc)',
  })
  async updateEvent(@Param('id') id: string, @Body() body: UpdateEventDto) {
    const found = this.events.find((e) => e.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }

    const calendarType = body.calendarType ?? found.calendarType;
    const eventDay = body.eventDay ?? found.eventDay;
    const eventMonth = body.eventMonth ?? found.eventMonth;
    const eventYear = body.eventYear ?? found.eventYear ?? undefined;
    const isLeap = body.isLeapLunarMonth ?? found.isLeapLunarMonth ?? false;

    // Validate lại ngày nếu có thay đổi
    if (
      body.calendarType !== undefined ||
      body.eventDay !== undefined ||
      body.eventMonth !== undefined ||
      body.eventYear !== undefined
    ) {
      this.validateCalendarDate(
        calendarType,
        eventDay,
        eventMonth,
        eventYear,
        isLeap,
      );
    }

    // Nếu đổi recipientId, gọi SVC-1 kiểm tra
    if (body.recipientId && body.recipientId !== found.recipientId) {
      const userServiceUrl =
        process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
      try {
        const res = await this.resilientHttp.request<{
          id: number;
          name: string;
        }>({
          serviceName: 'user-service',
          url: `${userServiceUrl}/api/v1/recipients/${body.recipientId}`,
          method: 'GET',
          timeoutMs: 1500,
          maxRetries: 0,
        });
        if (res?.data?.name) {
          found.recipientNameSnapshot = res.data.name;
        }
      } catch (error: unknown) {
        const httpErr = error as { status?: number; statusCode?: number };
        if (httpErr.status === 404 || httpErr.statusCode === 404) {
          throw new NotFoundException({
            errorCode: 'RECIPIENT_NOT_FOUND',
            message: `Không tìm thấy hồ sơ người nhận #${body.recipientId} tại SVC-1.`,
          });
        }
      }
    }

    const repeatYearly = body.repeatYearly ?? found.repeatYearly;
    const nextOccurrenceSolar = calculateNextOccurrenceSolar(
      calendarType,
      eventDay,
      eventMonth,
      eventYear,
      isLeap,
      repeatYearly,
    );

    const scheduleFields = [
      'calendarType',
      'eventDay',
      'eventMonth',
      'eventYear',
      'isLeapLunarMonth',
      'repeatYearly',
      'remindDaysBefore',
      'remindTime',
      'isActive',
    ] as const;
    const scheduleChanged = scheduleFields.some(
      (field) =>
        body[field] !== undefined &&
        JSON.stringify(body[field]) !== JSON.stringify(found[field]),
    );

    // Rule 4xx: đổi giờ nhắc mà hôm nay là ngày có mốc nhắc → giờ mới phải ở tương lai
    if (body.remindTime !== undefined && body.remindTime !== found.remindTime) {
      const preview: ReminderEventRecord = {
        ...found,
        ...body,
        nextOccurrenceSolar,
      } as ReminderEventRecord;
      const daysLeft = this.computeDaysRemaining(nextOccurrenceSolar);
      const hasMilestoneToday =
        preview.isActive &&
        this.getEffectiveMilestones(preview).includes(daysLeft);
      const newTimeToday = vnDateTime(getVnDateStr(), body.remindTime);
      if (hasMilestoneToday && newTimeToday.getTime() <= Date.now()) {
        const now = getVnParts();
        throw new BadRequestException({
          errorCode: 'REMIND_TIME_IN_PAST',
          message: `Hôm nay có lịch nhắc, giờ nhắc mới phải sau ${pad2(now.hours)}:${pad2(now.minutes)}. Vui lòng chọn giờ trong tương lai.`,
        });
      }
    }

    const nowIso = new Date().toISOString();
    Object.assign(found, body, {
      nextOccurrenceSolar,
      updatedAt: nowIso,
      // Mốc nhắc có giờ hẹn trước thời điểm đổi lịch → coi như đã qua, không nhắc nữa
      ...(scheduleChanged ? { scheduleChangedAt: nowIso } : {}),
    });
    found.daysLeft = this.computeDaysRemaining(nextOccurrenceSolar);

    // Xóa toàn bộ PENDING log cũ của sự kiện này và tái tạo lại theo cấu hình vừa cập nhật
    this.notificationLogs = this.notificationLogs.filter(
      (l) => !(l.eventId === found.id && l.sendStatus === 'PENDING'),
    );
    await this.persistence?.saveEvent(found);
    this.ensureUpcomingPendingLogs();

    return found;
  }

  @Delete('events/:id')
  @ApiOperation({ summary: 'M06: Xóa sự kiện nhắc quà' })
  deleteEvent(@Param('id') id: string) {
    const idx = this.events.findIndex((e) => e.id === Number(id));
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }
    const [removed] = this.events.splice(idx, 1);
    this.notificationLogs = this.notificationLogs.filter(
      (l) => !(l.eventId === removed.id && l.sendStatus === 'PENDING'),
    );
    void this.persistence?.deleteEvent(removed.id);
    return { deleted: true, id: removed.id };
  }

  @Post('events/:id/trigger-reminder')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06: Gửi thông báo nhắc quà kèm 3–5 gợi ý quà từ SVC-2 (Có Fallback Graceful Degradation nếu SVC-2 tắt)',
  })
  async triggerReminder(
    @Param('id') id: string,
    @Body()
    body?: { simulateCatalogFail?: boolean; simulateCatalogDelayMs?: number },
  ) {
    const event = this.events.find((e) => e.id === Number(id));
    if (!event) {
      throw new NotFoundException({
        errorCode: 'EVENT_NOT_FOUND',
        message: `Không tìm thấy sự kiện #${id}`,
      });
    }

    const targetEmail = event.userEmail ?? this.resolveUserEmail(event.userId);
    const catalogServiceUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';
    let suggestedProducts: Array<{ id: number; name: string; price: number }> =
      [];
    let sendStatus: 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED' = 'SENT';
    let fallbackReason: string | null = null;

    try {
      const res = await this.resilientHttp.request<any>({
        serviceName: 'catalog-service',
        url: `${catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: {
          budgetMax: 1500000,
          simulateFail: body?.simulateCatalogFail,
          simulateDelayMs: body?.simulateCatalogDelayMs,
        },
        timeoutMs: 1500,
        maxRetries: 1,
      });
      const rawData = res.data as any;
      const rawItems = rawData?.data?.items ?? rawData?.items ?? [];
      suggestedProducts = rawItems.slice(0, 3).map((item: any) => ({
        id: item.id,
        name: item.name,
        price: item.price,
      }));
    } catch {
      // Graceful Degradation: Nếu SVC-2 bị tắt hoặc quá tải, vẫn gửi thông báo nhắc bình thường
      sendStatus = 'SENT_WITH_FALLBACK';
      suggestedProducts = [];
      fallbackReason =
        'Catalog-service không phản hồi hoặc timeout (vẫn gửi nhắc nhưng không kèm gợi ý)';
    }
    if (this.userSettings.get(event.userId)?.giftRecommendations === false) {
      suggestedProducts = [];
    }

    const title = `Sắp đến ${event.title} (${event.recipientNameSnapshot})`;
    const notifBody =
      suggestedProducts.length > 0
        ? `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot}. GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý phù hợp!`
        : `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot} vào ngày ${event.nextOccurrenceSolar}.`;
    const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;

    const createdRecords: NotificationRecord[] = [];
    const inAppNotificationId = this.nextLogId();
    const channels =
      event.notifyChannels && event.notifyChannels.length > 0
        ? event.notifyChannels
        : ['WEB_PUSH', 'EMAIL'];

    for (const channel of channels) {
      let channelStatus: 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED' = sendStatus;
      let lastError: string | null = null;

      if (channel === 'EMAIL') {
        const emailRes = await this.dispatchEmail({
          to: targetEmail,
          subject: `[GiftMatch Nhắc hẹn] ${title}`,
          html: generateReminderEmailHtml({
            recipientName: event.recipientNameSnapshot,
            eventTitle: event.title,
            daysLeft: event.daysLeft ?? 3,
            eventDate: event.nextOccurrenceSolar,
            suggestedProducts,
            actionUrl,
          }),
        });
        if (!emailRes.success) {
          channelStatus = 'FAILED';
          lastError = emailRes.error ?? 'Gửi email qua SMTP thất bại';
        }
      } else if (channel === 'WEB_PUSH') {
        const pushRes = await this.dispatchWebPush(
          { userId: event.userId, email: targetEmail },
          {
            title,
            body: notifBody,
            url: `/thong-bao?notificationId=${inAppNotificationId}`,
            notificationId: inAppNotificationId,
          },
        );
        if (pushRes.sent === 0 && pushRes.failed > 0) {
          channelStatus = 'FAILED';
          lastError = 'Web push subscription đã hết hạn (410 Gone)';
        }
      }

      const logRecord: NotificationRecord = {
        id: this.nextLogId(),
        userId: event.userId,
        eventId: event.id,
        eventTitle: event.title,
        recipientName: event.recipientNameSnapshot,
        targetEmail,
        title,
        body: notifBody,
        suggestedProducts,
        sendStatus: channelStatus,
        fallbackReason,
        channel,
        category: 'REMINDER',
        iconType: 'GIGI_REMINDER',
        actionUrl,
        actionLabel: 'Xem gợi ý',
        isMandatory: false,
        isRead: false,
        lastError,
        occurrenceDate: event.nextOccurrenceSolar,
        daysBefore: this.computeDaysRemaining(event.nextOccurrenceSolar),
        scheduledAt: new Date().toISOString(),
        sentAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      this.notificationLogs.unshift(logRecord);
      await this.persistence?.saveNotificationLog(logRecord);
      createdRecords.push(logRecord);
    }

    // Dù người dùng chọn kênh Email hay Web Push hay cả hai, luôn luôn tạo thông báo IN-APP trong danh sách thông báo của người dùng
    const milestoneInfo = this.computeEventMilestones(event);
    const inAppRecord: NotificationRecord = {
      id: inAppNotificationId,
      userId: event.userId,
      eventId: event.id,
      eventTitle: event.title,
      recipientName: event.recipientNameSnapshot,
      targetEmail,
      title,
      body: notifBody,
      suggestedProducts,
      sendStatus: 'SENT',
      fallbackReason: null,
      channel: 'IN_APP',
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl,
      actionLabel: 'Xem gợi ý',
      isMandatory: false,
      isRead: false,
      scheduledAt: new Date().toISOString(),
      eventDate: milestoneInfo.eventDate,
      remindMilestones: milestoneInfo.remindMilestones,
      remindersRemaining: milestoneInfo.remindersRemaining,
      totalReminders: milestoneInfo.totalReminders,
      nextReminderAt: milestoneInfo.nextReminderAt,
      occurrenceDate: event.nextOccurrenceSolar,
      daysBefore: this.computeDaysRemaining(event.nextOccurrenceSolar),
      sentAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.notificationLogs.unshift(inAppRecord);
    await this.persistence?.saveNotificationLog(inAppRecord);
    createdRecords.push(inAppRecord);

    return createdRecords[0] ?? { success: true };
  }

  /** Bản sao thông báo đã bỏ phần gợi ý quà (khi người dùng tắt "Gợi ý quà tặng") */
  private stripGiftSuggestions(n: NotificationRecord): NotificationRecord {
    if (n.category !== 'REMINDER') return n;
    const body =
      n.body
        .split(/(?<=[.!?])\s+/u)
        .filter((sentence) => !/gợi ý|chọn sẵn/iu.test(sentence))
        .join(' ')
        .trim() || 'Đừng quên chuẩn bị lời chúc ý nghĩa cho dịp đặc biệt này.';
    return {
      ...n,
      body,
      suggestedProducts: [],
      actionLabel:
        n.actionLabel === 'Xem gợi ý' ? 'Xem chi tiết' : n.actionLabel,
    };
  }

  @Get('notifications')
  @ApiOperation({
    summary:
      'M06: Danh sách thông báo theo bộ lọc danh mục (Tất cả, Nhắc quà, Coin, Hệ thống) và trạng thái đọc',
  })
  listNotifications(@Query() query: QueryNotificationDto) {
    const uid = query.userId ? Number(query.userId) : 5;
    // Chỉ lấy thông báo hiển thị cho người dùng (IN_APP) đã gửi thành công (SENT), không trả về PENDING hoặc log lỗi kỹ thuật Email/Web Push
    const setting = this.userSettings.get(uid);
    // Người dùng tắt kênh In-App → không hiển thị thông báo nào; bật lại → hiển thị lại
    const isInAppEnabled = setting?.channelInApp !== false;
    const showGifts = setting?.giftRecommendations !== false;
    const userInAppNotifications = isInAppEnabled
      ? this.notificationLogs
          .filter(
            (n) =>
              n.userId === uid &&
              n.channel === 'IN_APP' &&
              n.sendStatus === 'SENT',
          )
          .map((n) => {
            const event = n.eventId
              ? this.events.find((item) => item.id === n.eventId)
              : undefined;
            const scheduledAt =
              n.scheduledAt ??
              (event && n.occurrenceDate && typeof n.daysBefore === 'number'
                ? vnDateTime(
                    n.occurrenceDate,
                    event.remindTime,
                    n.daysBefore,
                  ).toISOString()
                : undefined);
            const withEventDetails: NotificationRecord = {
              ...n,
              ...(scheduledAt ? { scheduledAt } : {}),
              userNote: n.userNote ?? event?.notes?.trim() ?? null,
            };
            return showGifts
              ? withEventDetails
              : this.stripGiftSuggestions(withEventDetails);
          })
      : [];
    let list = userInAppNotifications;

    if (query.category && query.category !== NotificationCategoryFilter.ALL) {
      list = list.filter((n) => n.category === query.category);
    }

    if (query.isRead !== undefined) {
      const readBool = String(query.isRead) === 'true';
      list = list.filter((n) => n.isRead === readBool);
    }

    const unreadCount = userInAppNotifications.filter((n) => !n.isRead).length;

    const page = query.page ? Number(query.page) : 1;
    const limit = query.limit ? Number(query.limit) : 20;
    const startIndex = (page - 1) * limit;
    const items = list.slice(startIndex, startIndex + limit);

    const categoryCounts = {
      ALL: userInAppNotifications.length,
      REMINDER: userInAppNotifications.filter((n) => n.category === 'REMINDER')
        .length,
      COIN: userInAppNotifications.filter((n) => n.category === 'COIN').length,
      SYSTEM: userInAppNotifications.filter((n) => n.category === 'SYSTEM')
        .length,
    };

    return {
      items,
      total: list.length,
      unreadCount,
      categoryCounts,
      page,
      limit,
    };
  }

  @Patch('notifications/:id/read')
  @ApiOperation({ summary: 'M06: Đánh dấu một thông báo là đã đọc' })
  markNotificationAsRead(
    @Param('id') id: string,
    @Query('userId') userId?: string,
  ) {
    const notif = this.notificationLogs.find((n) => n.id === Number(id));
    if (!notif) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_NOT_FOUND',
        message: `Không tìm thấy thông báo #${id}`,
      });
    }

    if (userId) {
      this.logger.log(`Marked notification #${id} as read for user ${userId}`);
    }

    notif.isRead = true;
    notif.readAt = new Date().toISOString();
    void this.persistence?.markLogRead(notif.id, notif.readAt);
    return notif;
  }

  @Patch('notifications/read-all')
  @ApiOperation({
    summary: 'M06: Đánh dấu toàn bộ thông báo của người dùng là đã đọc',
  })
  markAllNotificationsAsRead(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 5;
    let updatedCount = 0;
    const readAtIso = new Date().toISOString();
    for (const notif of this.notificationLogs) {
      if (
        (notif.userId === uid || (!userId && notif.userId === 5)) &&
        !notif.isRead
      ) {
        notif.isRead = true;
        notif.readAt = readAtIso;
        updatedCount += 1;
      }
    }
    if (updatedCount > 0) {
      void this.persistence?.markAllUserLogsRead(uid, readAtIso);
    }
    return {
      success: true,
      updatedCount,
      unreadCount: 0,
    };
  }

  @Delete('notifications/:id')
  @ApiOperation({
    summary:
      'M06: Xóa một thông báo (Chặn xóa thông báo hệ thống / bảo mật bắt buộc)',
  })
  deleteNotification(
    @Param('id') id: string,
    @Query('userId') userId?: string,
  ) {
    const uid = userId ? Number(userId) : 1;
    const idx = this.notificationLogs.findIndex(
      (n) => n.id === Number(id) && n.userId === uid,
    );
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_NOT_FOUND',
        message: `Không tìm thấy thông báo #${id}`,
      });
    }

    const item = this.notificationLogs[idx];
    if (item.isMandatory) {
      throw new BadRequestException({
        errorCode: 'CANNOT_DELETE_MANDATORY_NOTIFICATION',
        message: 'Không thể xóa thông báo bảo mật và hệ thống bắt buộc.',
      });
    }

    const [removed] = this.notificationLogs.splice(idx, 1);
    void this.persistence?.deleteNotificationLog(removed.id);
    return {
      deleted: true,
      id: removed.id,
    };
  }

  @Get('notifications/settings')
  @ApiOperation({
    summary:
      'M06: Lấy cấu hình bật/tắt nhận thông báo của người dùng (Bắt buộc vs Tùy chọn)',
  })
  getNotificationSettings(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 5;
    const settings =
      this.userSettings.get(uid) ?? createDefaultNotificationSettings();

    return {
      userId: uid,
      ...settings,
      channelWebPush: settings.channelWebPush,
      // Đảm bảo các cài đặt bảo mật bắt buộc luôn luôn là true
      accountSecurity: true,
      criticalTransactions: true,
    };
  }

  @Put('notifications/settings')
  @ApiOperation({
    summary:
      'M06: Cập nhật cấu hình thông báo tùy chọn (Từ chối nếu cố tắt thông báo bắt buộc)',
  })
  updateNotificationSettings(
    @Body() dto: UpdateNotificationSettingDto,
    @Query('userId') userId?: string,
  ) {
    const uid = userId ? Number(userId) : 5;

    // Rule 4xx: Nghiêm cấm tắt các thông báo bảo mật và giao dịch bắt buộc
    if (dto.accountSecurity === false || dto.criticalTransactions === false) {
      throw new BadRequestException({
        errorCode: 'CANNOT_DISABLE_MANDATORY_NOTIFICATION',
        message:
          'Thông báo bảo mật và giao dịch là bắt buộc để bảo vệ tài khoản, không thể tắt.',
      });
    }

    const current =
      this.userSettings.get(uid) ?? createDefaultNotificationSettings();

    // Bỏ các field không gửi lên (undefined) để không ghi đè giá trị đang có
    const changes = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as Partial<UserNotificationSettingValues>;

    const updated: UserNotificationSettingValues = {
      ...current,
      ...changes,
      accountSecurity: true,
      criticalTransactions: true,
    };

    // Đổi giờ / bật lại nhắc → mốc có giờ hẹn trước lúc đổi coi như đã qua, không gửi bù
    const changedAt = this.broadcastScheduleChangedAt.get(uid) ?? {};
    const isChanged = (key: keyof UserNotificationSettingValues) =>
      updated[key] !== current[key];
    if (
      isChanged('dailyCheckinRemindTime') ||
      isChanged('dailyCheckinReminder')
    ) {
      changedAt.checkin = Date.now();
    }
    if (
      isChanged('specialHolidayRemindTime') ||
      isChanged('specialHolidayDaysBefore') ||
      isChanged('remindSpecialHolidays')
    ) {
      changedAt.holiday = Date.now();
    }
    this.broadcastScheduleChangedAt.set(uid, changedAt);

    this.userSettings.set(uid, updated);
    void this.persistence?.saveUserSettings(uid, updated);
    // Áp dụng ngay: tạo / xóa PENDING theo kênh & mốc vừa bật/tắt, cập nhật gợi ý quà
    this.ensureUpcomingPendingLogs();
    return {
      userId: uid,
      ...updated,
    };
  }

  @Get('notifications/holidays')
  @ApiOperation({
    summary:
      'M06: Lịch nhắc ngày lễ & sự kiện đặc biệt cả nước hằng năm (20/11, 20/10, 8/3, Tết...) theo cấu hình của người dùng',
  })
  listNationalHolidays(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 5;
    const setting = this.getHolidaySetting(uid);
    const items = NATIONAL_HOLIDAYS.map((holiday) => {
      const schedule = this.computeHolidaySchedule(holiday, uid);
      const p = getVnParts(schedule.remindAt);
      return {
        key: holiday.key,
        name: holiday.name,
        calendarType: holiday.calendarType,
        day: holiday.day,
        month: holiday.month,
        recipientHint: holiday.recipientHint,
        giftIdeas: holiday.giftIdeas,
        nextOccurrenceSolar: schedule.occurrenceDate,
        daysLeft: schedule.daysLeft,
        remindAt: schedule.enabled ? schedule.remindAt.toISOString() : null,
        remindAtText: schedule.enabled
          ? `${pad2(p.hours)}:${pad2(p.minutes)} - ${pad2(p.day)}/${pad2(p.month)}/${p.year}`
          : 'Đã tắt nhắc ngày lễ',
        remindMilestones:
          schedule.daysBefore === 0
            ? 'Nhắc trong ngày lễ (1 lần)'
            : `Mỗi ngày 1 lần từ trước ${schedule.daysBefore} ngày đến đúng ngày (${schedule.totalReminders} lần)`,
        totalReminders: schedule.totalReminders,
        remindersRemaining: schedule.remindersRemaining,
        actionUrl: `/goi-y-qua?q=${encodeURIComponent(holiday.searchQuery)}`,
      };
    }).sort((a, b) =>
      a.nextOccurrenceSolar.localeCompare(b.nextOccurrenceSolar),
    );
    return {
      userId: uid,
      remindSpecialHolidays: setting.enabled,
      specialHolidayRemindTime: setting.remindTime,
      specialHolidayDaysBefore: setting.daysBefore,
      items,
    };
  }

  @Post('notifications/holidays/:key/trigger')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06: Gửi ngay nhắc một ngày lễ cả nước kèm gợi ý quà đúng dịp (dùng để kiểm thử, có Fallback nếu SVC-2 tắt)',
  })
  async triggerHolidayReminder(
    @Param('key') key: string,
    @Query('userId') userId?: string,
  ) {
    const holiday = findNationalHoliday(key);
    if (!holiday) {
      throw new NotFoundException({
        errorCode: 'HOLIDAY_NOT_FOUND',
        message: `Không tìm thấy ngày lễ "${key}". Các mã hợp lệ: ${NATIONAL_HOLIDAYS.map((h) => h.key).join(', ')}`,
      });
    }
    const uid = userId ? Number(userId) : 5;
    const occurrenceDate = getNextHolidayOccurrence(holiday, getVnDateStr());
    const items = await this.sendHolidayReminder({
      userId: uid,
      holiday,
      occurrenceDate,
      scheduledAt: new Date(),
      force: true,
    });
    return { success: true, holidayKey: holiday.key, occurrenceDate, items };
  }

  /**
   * Helper: Gửi thông báo Web Push tới các subscription đang hoạt động của người dùng
   */
  private async dispatchWebPush(
    target: number | { userId?: number; email?: string },
    payload: {
      title: string;
      body: string;
      url?: string;
      icon?: string;
      notificationId?: number;
    },
  ) {
    const targetUserId = typeof target === 'number' ? target : target.userId;
    const targetEmail =
      typeof target === 'object' && target.email
        ? target.email.toLowerCase().trim()
        : undefined;

    let subs = this.pushSubscriptions.filter((s) => {
      if (!s.isActive) return false;
      if (targetEmail && s.userEmail) {
        return s.userEmail.toLowerCase().trim() === targetEmail;
      }
      if (targetUserId) {
        return s.userId === targetUserId;
      }
      return false;
    });

    if (subs.length === 0 && this.pushSubscriptions.some((s) => s.isActive)) {
      subs = this.pushSubscriptions.filter((s) => s.isActive);
    }

    if (subs.length === 0) {
      return { sent: 0, failed: 0 };
    }

    let sent = 0;
    let failed = 0;
    let lastStatusCode: number | undefined;
    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dhKey,
              auth: sub.authKey,
            },
          },
          JSON.stringify(payload),
          { timeout: 5000 },
        );
        sent += 1;
      } catch (err: unknown) {
        failed += 1;
        const webErr = err as {
          statusCode?: number;
          message?: string;
          body?: string;
        };
        this.logger.error(
          `[WebPush] sendNotification failed: ${webErr?.statusCode} ${webErr?.message} - body: ${webErr?.body}`,
        );
        lastStatusCode = webErr?.statusCode;
        if (
          webErr?.statusCode === 410 ||
          webErr?.statusCode === 404 ||
          webErr?.statusCode === 403
        ) {
          sub.isActive = false;
          sub.updatedAt = new Date().toISOString();
          this.goneEndpoints.add(sub.endpoint);
        }
      }
    }
    return { sent, failed, lastStatusCode };
  }

  /**
   * Helper: Gửi email với HTML template GiftMatch chuẩn thương hiệu
   */
  private async dispatchEmail(params: {
    to: string;
    subject: string;
    html: string;
  }) {
    try {
      const info = await this.mailTransporter.sendMail({
        from: process.env.MAIL_FROM || '"GiftMatch" <no-reply@giftmatch.vn>',
        to: params.to,
        subject: params.subject,
        html: params.html,
      });
      return {
        success: true,
        messageId: (info as { messageId?: string })?.messageId ?? 'mock-msg-id',
      };
    } catch (err: unknown) {
      const errorMsg =
        (err as Error)?.message ?? 'Lỗi gửi email không xác định';
      return { success: false, error: errorMsg };
    }
  }

  // -------------------------------------------------------------
  // Web Push Endpoints (M06)
  // -------------------------------------------------------------

  @Get('notifications/push/subscriptions')
  @ApiOperation({
    summary:
      'M06: Lấy danh sách các đăng ký Web Push đang hoạt động của người dùng',
  })
  getPushSubscriptions(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 5;
    const subs = this.pushSubscriptions.filter(
      (s) => s.userId === uid && s.isActive,
    );
    return {
      success: true,
      subscriptions: subs,
    };
  }

  @Get('notifications/push/public-key')
  @ApiOperation({
    summary: 'M06: Lấy VAPID Public Key để Frontend đăng ký Web Push',
  })
  getVapidPublicKey() {
    return {
      publicKey: this.vapidPublicKey,
    };
  }

  @Post('notifications/push/subscribe')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'M06: Lưu Web Push Subscription của trình duyệt người dùng',
  })
  subscribePush(
    @Body() dto: SubscribePushDto,
    @Query('userId') userId?: string,
    @Query('email') emailQuery?: string,
  ) {
    // Không cho kích hoạt lại endpoint đã chết → client sẽ tạo subscription mới
    if (this.goneEndpoints.has(dto.endpoint)) {
      throw new HttpException(
        {
          errorCode: 'PUSH_SUBSCRIPTION_GONE',
          message:
            'Web Push subscription của thiết bị đã hết hạn, vui lòng đăng ký lại',
        },
        HttpStatus.GONE,
      );
    }

    const uid = userId ? Number(userId) : 5;
    const userEmail =
      (dto.email || emailQuery || '').toLowerCase().trim() || null;
    const existingIndex = this.pushSubscriptions.findIndex(
      (s) => s.endpoint === dto.endpoint,
    );

    if (existingIndex >= 0) {
      this.pushSubscriptions[existingIndex] = {
        ...this.pushSubscriptions[existingIndex],
        userId: uid,
        userEmail: userEmail ?? this.pushSubscriptions[existingIndex].userEmail,
        p256dhKey: dto.keys.p256dh,
        authKey: dto.keys.auth,
        userAgent:
          dto.userAgent ?? this.pushSubscriptions[existingIndex].userAgent,
        isActive: true,
        updatedAt: new Date().toISOString(),
      };
      const userSetting = this.userSettings.get(uid);
      if (userSetting) {
        userSetting.channelWebPush = true;
      } else {
        this.userSettings.set(uid, createDefaultNotificationSettings());
      }
      void this.persistence?.savePushSubscription(
        this.pushSubscriptions[existingIndex],
      );
      return {
        success: true,
        message: 'Cập nhật đăng ký Web Push thành công',
        subscription: this.pushSubscriptions[existingIndex],
      };
    }

    const newSub: PushSubscriptionRecord = {
      id: this.pushSubscriptions.length + 1,
      userId: uid,
      userEmail,
      endpoint: dto.endpoint,
      p256dhKey: dto.keys.p256dh,
      authKey: dto.keys.auth,
      userAgent: dto.userAgent ?? null,
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.pushSubscriptions.push(newSub);
    void this.persistence?.savePushSubscription(newSub);
    const userSetting = this.userSettings.get(uid);
    if (userSetting) {
      userSetting.channelWebPush = true;
    } else {
      this.userSettings.set(uid, createDefaultNotificationSettings());
    }

    return {
      success: true,
      message: 'Đăng ký nhận Web Push thành công',
      subscription: newSub,
    };
  }

  @Post('notifications/push/unsubscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'M06: Hủy đăng ký Web Push của thiết bị' })
  unsubscribePush(@Body() dto: UnsubscribePushDto) {
    const sub = this.pushSubscriptions.find((s) => s.endpoint === dto.endpoint);
    if (sub) {
      sub.isActive = false;
      sub.updatedAt = new Date().toISOString();
      const userSetting = this.userSettings.get(sub.userId);
      if (userSetting) {
        userSetting.channelWebPush = false;
      }
      void this.persistence?.deactivatePushSubscription(dto.endpoint);
    }
    return {
      success: true,
      message: 'Hủy đăng ký Web Push thành công',
    };
  }

  // -------------------------------------------------------------
  // Admin Notification Logs & Re-send Endpoints (M06)
  // -------------------------------------------------------------

  @Get('admin/notification-logs')
  @ApiOperation({
    summary:
      'M06 (Admin): Lấy danh sách nhật ký thông báo đa kênh, lọc theo kênh, trạng thái và tìm kiếm email/tiêu đề',
  })
  listAdminNotificationLogs(@Query() query: QueryAdminNotificationLogDto) {
    this.ensureUpcomingPendingLogs();

    let list = this.notificationLogs.map((n) => {
      // Log đã gửi giữ nguyên snapshot tiến độ tại thời điểm gửi;
      // chỉ bản PENDING mới hiển thị tiến độ live (đã trừ các mốc đã gửi)
      if (n.eventId && n.sendStatus === 'PENDING') {
        const ev = this.events.find((e) => e.id === n.eventId);
        if (ev) {
          const info = this.getReminderCycle(ev);
          return {
            ...n,
            eventDate: info.eventDate,
            remindMilestones: info.remindMilestones,
            remindersRemaining: info.remindersRemaining,
            totalReminders: info.totalReminders,
            nextReminderAt: info.nextReminderAt,
          };
        }
      }
      return { ...n, eventDate: n.eventDate ?? n.occurrenceDate ?? null };
    });

    // Sắp xếp mới nhất lên đầu theo thời điểm gửi / dự kiến gửi
    list.sort(
      (a, b) =>
        new Date(this.getLogReferenceTime(b)).getTime() -
          new Date(this.getLogReferenceTime(a)).getTime() || b.id - a.id,
    );

    // Log gửi hàng loạt (điểm danh / ngày lễ) xem ở màn "Gửi hàng loạt", không trộn vào nhắc sự kiện
    const scope = query.scope ?? 'EVENT';
    if (scope === 'EVENT') {
      list = list.filter((n) => !n.campaign);
    } else if (scope === 'BROADCAST') {
      list = list.filter((n) => Boolean(n.campaign));
    }

    if (query.eventId) {
      list = list.filter((n) => n.eventId === Number(query.eventId));
    }

    if (query.channel && query.channel !== 'ALL') {
      list = list.filter((n) => n.channel === query.channel);
    }

    if (query.sendStatus && query.sendStatus !== 'ALL') {
      list = list.filter((n) => n.sendStatus === query.sendStatus);
    }

    if (query.search && query.search.trim() !== '') {
      const term = query.search.toLowerCase().trim();
      list = list.filter(
        (n) =>
          n.title.toLowerCase().includes(term) ||
          n.body.toLowerCase().includes(term) ||
          (n.targetEmail && n.targetEmail.toLowerCase().includes(term)),
      );
    }

    const page = query.page ? Number(query.page) : 1;
    const limit = query.limit ? Number(query.limit) : 20;
    const startIndex = (page - 1) * limit;
    const items = list.slice(startIndex, startIndex + limit);

    return {
      items,
      total: list.length,
      page,
      limit,
    };
  }

  @Delete('admin/notification-logs/:id')
  @ApiOperation({
    summary:
      'M06 (Admin): Xóa một bản ghi nhật ký thông báo (log PENDING của sự kiện sẽ được lên lịch lại tự động)',
  })
  deleteAdminNotificationLog(@Param('id') id: string) {
    const idx = this.notificationLogs.findIndex((n) => n.id === Number(id));
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_NOT_FOUND',
        message: `Không tìm thấy nhật ký thông báo #${id}`,
      });
    }
    const [removed] = this.notificationLogs.splice(idx, 1);
    void this.persistence?.deleteNotificationLog(removed.id);
    return { deleted: true, id: removed.id };
  }

  // -------------------------------------------------------------
  // Admin: Gửi hàng loạt (Điểm danh hằng ngày & Ngày lễ cả nước)
  // -------------------------------------------------------------

  /** Mã đợt gửi: `DAILY_CHECKIN:2026-11-29` hoặc `NATIONAL_HOLIDAY:GIANG_SINH:2026-12-25` */
  private buildBroadcastRunId(log: NotificationRecord): string | null {
    if (log.campaign === 'ADMIN_CUSTOM') {
      return log.broadcastId ? `ADMIN_CUSTOM:${log.broadcastId}` : null;
    }
    if (!log.campaign || !log.occurrenceDate) return null;
    return log.campaign === 'NATIONAL_HOLIDAY'
      ? `NATIONAL_HOLIDAY:${log.holidayKey ?? ''}:${log.occurrenceDate}`
      : `DAILY_CHECKIN:${log.occurrenceDate}`;
  }

  private parseBroadcastRunId(runId: string) {
    const parts = runId.split(':');
    if (parts[0] === 'ADMIN_CUSTOM' && parts.length === 2) {
      return {
        campaign: 'ADMIN_CUSTOM' as const,
        holidayKey: null,
        occurrenceDate: null,
        broadcastId: parts[1],
      };
    }
    if (parts[0] === 'DAILY_CHECKIN' && parts.length === 2) {
      return {
        campaign: 'DAILY_CHECKIN' as const,
        holidayKey: null,
        occurrenceDate: parts[1],
        broadcastId: null,
      };
    }
    if (parts[0] === 'NATIONAL_HOLIDAY' && parts.length === 3) {
      return {
        campaign: 'NATIONAL_HOLIDAY' as const,
        holidayKey: parts[1],
        occurrenceDate: parts[2],
        broadcastId: null,
      };
    }
    throw new BadRequestException({
      errorCode: 'INVALID_BROADCAST_RUN_ID',
      message: `Mã đợt gửi "${runId}" không hợp lệ.`,
    });
  }

  private getBroadcastRunLogs(runId: string) {
    return this.notificationLogs.filter(
      (l) =>
        l.sendStatus !== 'PENDING' && this.buildBroadcastRunId(l) === runId,
    );
  }

  /** Thống kê gọn 1 đợt gửi: số người đã nhận, số người lỗi, số lượt theo kênh & trạng thái */
  private summarizeBroadcastLogs(logs: NotificationRecord[]) {
    const emptyStats = () => ({ sent: 0, fallback: 0, failed: 0 });
    const channels = {
      IN_APP: emptyStats(),
      EMAIL: emptyStats(),
      WEB_PUSH: emptyStats(),
    };
    const reached = new Set<number>();
    const failedUsers = new Set<number>();
    const reachedByDay = new Map<number, Set<number>>();
    let lastSentAt: string | null = null;
    for (const l of logs) {
      reached.add(l.userId);
      const stats = channels[l.channel as keyof typeof channels];
      if (stats) {
        if (l.sendStatus === 'FAILED') stats.failed += 1;
        else if (l.sendStatus === 'SENT_WITH_FALLBACK') stats.fallback += 1;
        else stats.sent += 1;
      }
      if (l.sendStatus === 'FAILED') failedUsers.add(l.userId);
      const day = l.daysBefore ?? 0;
      const dayUsers = reachedByDay.get(day) ?? new Set<number>();
      dayUsers.add(l.userId);
      reachedByDay.set(day, dayUsers);
      const sentAt = l.sentAt ?? l.createdAt;
      if (!lastSentAt || sentAt > lastSentAt) lastSentAt = sentAt;
    }
    return {
      reachedUsers: reached.size,
      failedUsers: failedUsers.size,
      totalDeliveries: logs.length,
      channels,
      reachedByDay,
      lastSentAt,
    };
  }

  private formatVnDateTime(date: Date): string {
    const p = getVnParts(date);
    return `${pad2(p.hours)}:${pad2(p.minutes)} - ${pad2(p.day)}/${pad2(p.month)}/${p.year}`;
  }

  private addDaysToDateStr(dateStr: string, days: number): string {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  @Get('admin/broadcasts')
  @ApiOperation({
    summary:
      'M06 (Admin): Tổng quan các đợt gửi hàng loạt (Điểm danh hằng ngày, Ngày lễ cả nước) — mỗi đợt 1 dòng thống kê, không liệt kê từng người dùng',
  })
  listBroadcastRuns() {
    const todayVn = getVnDateStr();
    const nowMs = Date.now();
    const userIds = this.getBroadcastUserIds();
    const settingOf = (uid: number) => this.userSettings.get(uid);

    const checkinUsers = userIds.filter(
      (uid) => settingOf(uid)?.dailyCheckinReminder !== false,
    );
    const holidayUsers = userIds.filter(
      (uid) => settingOf(uid)?.remindSpecialHolidays !== false,
    );
    const checkinCustom = checkinUsers.filter(
      (uid) => this.getCheckinRemindTime(uid) !== DEFAULT_CHECKIN_REMIND_TIME,
    ).length;
    const holidayCustom = holidayUsers.filter((uid) => {
      const s = this.getHolidaySetting(uid);
      return (
        s.remindTime !== DEFAULT_HOLIDAY_REMIND_TIME ||
        s.daysBefore !== DEFAULT_HOLIDAY_DAYS_BEFORE
      );
    }).length;

    const checkinTimes = [
      ...new Set([
        DEFAULT_CHECKIN_REMIND_TIME,
        ...checkinUsers.map((uid) => this.getCheckinRemindTime(uid)),
      ]),
    ];
    const holidayTimes = [
      ...new Set([
        DEFAULT_HOLIDAY_REMIND_TIME,
        ...holidayUsers.map((uid) => this.getHolidaySetting(uid).remindTime),
      ]),
    ];

    // Gom log hàng loạt theo đợt gửi
    const logsByRun = new Map<string, NotificationRecord[]>();
    for (const l of this.notificationLogs) {
      if (l.sendStatus === 'PENDING') continue;
      const runId = this.buildBroadcastRunId(l);
      if (!runId) continue;
      const list = logsByRun.get(runId) ?? [];
      list.push(l);
      logsByRun.set(runId, list);
    }

    const toRun = (params: {
      runId: string;
      campaign: BroadcastCampaign;
      title: string;
      holiday: NationalHoliday | null;
      occurrenceDate: string;
      startDate: string;
      firstSendAt: Date;
      targetUsers: number;
      customScheduleUsers: number;
      scheduleText: string;
      totalDays: number;
      remindTimes: string[];
    }) => {
      const summary = this.summarizeBroadcastLogs(
        logsByRun.get(params.runId) ?? [],
      );
      const lastSendAt = vnDateTime(
        params.occurrenceDate,
        params.campaign === 'DAILY_CHECKIN'
          ? DEFAULT_CHECKIN_REMIND_TIME
          : DEFAULT_HOLIDAY_REMIND_TIME,
      );
      const status: 'COMPLETED' | 'UPCOMING' | 'IN_PROGRESS' =
        todayVn > params.occurrenceDate
          ? 'COMPLETED'
          : nowMs < params.firstSendAt.getTime()
            ? 'UPCOMING'
            : 'IN_PROGRESS';
      // Lần gửi kế tiếp: giờ hẹn sớm nhất còn ở tương lai (theo giờ từng người dùng cấu hình)
      const futureSendTimes = Array.from({ length: params.totalDays }, (_, i) =>
        this.addDaysToDateStr(params.startDate, i),
      )
        .flatMap((day) =>
          params.remindTimes.map((time) => vnDateTime(day, time).getTime()),
        )
        .filter((ms) => ms > nowMs);
      const nextSendAt =
        futureSendTimes.length > 0
          ? new Date(Math.min(...futureSendTimes))
          : null;
      const days =
        params.campaign === 'NATIONAL_HOLIDAY'
          ? Array.from({ length: params.totalDays }, (_, i) => {
              const date = this.addDaysToDateStr(params.startDate, i);
              const daysBefore = params.totalDays - 1 - i;
              return {
                date,
                daysBefore,
                reachedUsers: summary.reachedByDay.get(daysBefore)?.size ?? 0,
                isPast: date < todayVn,
                isToday: date === todayVn,
              };
            })
          : [];
      return {
        id: params.runId,
        campaign: params.campaign,
        title: params.title,
        holidayKey: params.holiday?.key ?? null,
        giftIdeas: params.holiday?.giftIdeas ?? null,
        recipientHint:
          params.holiday?.recipientHint ?? 'Người dùng chưa điểm danh',
        occurrenceDate: params.occurrenceDate,
        status,
        scheduleText: params.scheduleText,
        nextSendAt: nextSendAt?.toISOString() ?? null,
        nextSendAtText: nextSendAt ? this.formatVnDateTime(nextSendAt) : null,
        lastScheduledAtText: this.formatVnDateTime(lastSendAt),
        targetUsers: params.targetUsers,
        customScheduleUsers: params.customScheduleUsers,
        reachedUsers: summary.reachedUsers,
        failedUsers: summary.failedUsers,
        totalDeliveries: summary.totalDeliveries,
        channels: summary.channels,
        lastSentAt: summary.lastSentAt,
        days,
      };
    };

    const runs: Array<ReturnType<typeof toRun>> = [];

    // Điểm danh: lịch sử 3 ngày gần nhất (hôm nay + 2 ngày trước) và ngày mai để xem trước,
    // luôn hiển thị kể cả khi chưa có log (Admin chuyển ngày hôm trước / hôm sau).
    const checkinDates = Array.from(
      { length: CHECKIN_HISTORY_DAYS + 1 },
      (_, i) => this.addDaysToDateStr(todayVn, 1 - i),
    );
    for (const date of checkinDates) {
      const [, mm, dd] = date.split('-');
      runs.push(
        toRun({
          runId: `DAILY_CHECKIN:${date}`,
          campaign: 'DAILY_CHECKIN',
          title: `Nhắc điểm danh nhận Xu GiGi · ${dd}/${mm}`,
          holiday: null,
          occurrenceDate: date,
          startDate: date,
          firstSendAt: vnDateTime(date, DEFAULT_CHECKIN_REMIND_TIME),
          targetUsers: checkinUsers.length,
          customScheduleUsers: checkinCustom,
          scheduleText: `Hằng ngày lúc ${DEFAULT_CHECKIN_REMIND_TIME} (In-app, Email, Web Push) — chỉ người chưa điểm danh`,
          totalDays: 1,
          remindTimes: checkinTimes,
        }),
      );
    }

    // Ngày lễ: đợt sắp tới của mỗi ngày lễ + các đợt đã có log
    const holidayRuns = new Map<
      string,
      { holiday: NationalHoliday; date: string }
    >();
    // Ngày lễ: lịch sử theo năm — đợt sắp tới + đợt gần nhất đã qua (trong vòng 1 năm)
    const oneYearAgo = this.addDaysToDateStr(todayVn, -HOLIDAY_HISTORY_DAYS);
    for (const holiday of NATIONAL_HOLIDAYS) {
      const next = getNextHolidayOccurrence(holiday, todayVn);
      const previous = getNextHolidayOccurrence(holiday, oneYearAgo);
      for (const date of new Set([next, previous])) {
        holidayRuns.set(`NATIONAL_HOLIDAY:${holiday.key}:${date}`, {
          holiday,
          date,
        });
      }
    }
    for (const runId of logsByRun.keys()) {
      if (!runId.startsWith('NATIONAL_HOLIDAY:') || holidayRuns.has(runId)) {
        continue;
      }
      const [, key, date] = runId.split(':');
      const holiday = key ? findNationalHoliday(key) : undefined;
      if (holiday && date && date >= oneYearAgo) {
        holidayRuns.set(runId, { holiday, date });
      }
    }
    for (const [runId, { holiday, date }] of holidayRuns) {
      const startDate = this.addDaysToDateStr(
        date,
        -DEFAULT_HOLIDAY_DAYS_BEFORE,
      );
      const [, mm, dd] = date.split('-');
      runs.push(
        toRun({
          runId,
          campaign: 'NATIONAL_HOLIDAY',
          title: `${holiday.name} · ${dd}/${mm}/${date.slice(0, 4)}`,
          holiday,
          occurrenceDate: date,
          startDate,
          firstSendAt: vnDateTime(startDate, DEFAULT_HOLIDAY_REMIND_TIME),
          targetUsers: holidayUsers.length,
          customScheduleUsers: holidayCustom,
          scheduleText: `Mỗi ngày 1 lần lúc ${DEFAULT_HOLIDAY_REMIND_TIME}, từ trước ${DEFAULT_HOLIDAY_DAYS_BEFORE} ngày đến đúng ngày (${DEFAULT_HOLIDAY_DAYS_BEFORE + 1} lần)`,
          totalDays: DEFAULT_HOLIDAY_DAYS_BEFORE + 1,
          remindTimes: holidayTimes,
        }),
      );
    }

    // Thông báo Admin đã lên lịch: mỗi lịch 1 đợt, đếm người nhận trên toàn bộ người dùng
    const adminRunIds = new Set<string>();
    for (const record of this.adminBroadcasts.values()) {
      const runId = `ADMIN_CUSTOM:${record.id}`;
      adminRunIds.add(runId);
      const summary = this.summarizeBroadcastLogs(logsByRun.get(runId) ?? []);
      const scheduledAt = new Date(record.scheduledAt);
      const dueAt = scheduledAt.getTime();
      const status: 'COMPLETED' | 'UPCOMING' | 'IN_PROGRESS' =
        nowMs < dueAt
          ? 'UPCOMING'
          : nowMs - dueAt <= ADMIN_BROADCAST_CATCH_UP_MS &&
              summary.reachedUsers < userIds.length
            ? 'IN_PROGRESS'
            : 'COMPLETED';
      runs.push({
        id: runId,
        campaign: 'ADMIN_CUSTOM',
        title: record.title,
        holidayKey: null,
        giftIdeas: null,
        recipientHint: 'Toàn bộ tài khoản người dùng',
        occurrenceDate: record.date,
        status,
        scheduleText: `Nhắc lúc ${this.formatVnDateTime(scheduledAt)} qua In-App, Email, Web Push — ${record.body}`,
        nextSendAt: status === 'UPCOMING' ? record.scheduledAt : null,
        nextSendAtText:
          status === 'UPCOMING' ? this.formatVnDateTime(scheduledAt) : null,
        lastScheduledAtText: this.formatVnDateTime(scheduledAt),
        targetUsers: Math.max(userIds.length, summary.reachedUsers),
        customScheduleUsers: 0,
        reachedUsers: summary.reachedUsers,
        failedUsers: summary.failedUsers,
        totalDeliveries: summary.totalDeliveries,
        channels: summary.channels,
        lastSentAt: summary.lastSentAt,
        days: [],
      });
    }

    for (const [runId, logs] of logsByRun) {
      if (
        !runId.startsWith('ADMIN_CUSTOM:') ||
        adminRunIds.has(runId) ||
        logs.length === 0
      ) {
        continue;
      }
      const firstLog = logs[0];
      if (!firstLog) continue;
      const summary = this.summarizeBroadcastLogs(logs);
      runs.push({
        id: runId,
        campaign: 'ADMIN_CUSTOM',
        title: firstLog.title,
        holidayKey: null,
        giftIdeas: null,
        recipientHint: 'Toàn bộ tài khoản người dùng',
        occurrenceDate: firstLog.occurrenceDate ?? todayVn,
        status: 'COMPLETED',
        scheduleText: 'Gửi ngay qua In-App, Email và Web Push',
        nextSendAt: null,
        nextSendAtText: null,
        lastScheduledAtText: summary.lastSentAt
          ? this.formatVnDateTime(new Date(summary.lastSentAt))
          : 'Chưa gửi',
        targetUsers: new Set(logs.map((log) => log.userId)).size,
        customScheduleUsers: 0,
        reachedUsers: summary.reachedUsers,
        failedUsers: summary.failedUsers,
        totalDeliveries: summary.totalDeliveries,
        channels: summary.channels,
        lastSentAt: summary.lastSentAt,
        days: [],
      });
    }

    // Đợt còn chờ gửi lên trước, lần gửi kế tiếp càng gần hiện tại càng ở trên (2027 xuống dưới);
    // đợt đã gửi xong / đã qua nằm cuối, đợt mới gửi gần nhất đứng đầu nhóm này.
    const pastReferenceTime = (run: (typeof runs)[number]) => {
      if (run.lastSentAt) return new Date(run.lastSentAt).getTime();
      const defaultTime =
        run.campaign === 'DAILY_CHECKIN'
          ? DEFAULT_CHECKIN_REMIND_TIME
          : DEFAULT_HOLIDAY_REMIND_TIME;
      return vnDateTime(run.occurrenceDate, defaultTime).getTime();
    };
    runs.sort((a, b) => {
      if (a.nextSendAt && b.nextSendAt) {
        return (
          new Date(a.nextSendAt).getTime() - new Date(b.nextSendAt).getTime()
        );
      }
      if (a.nextSendAt) return -1;
      if (b.nextSendAt) return 1;
      return pastReferenceTime(b) - pastReferenceTime(a);
    });

    return {
      summary: {
        totalUsers: userIds.length,
        checkinEnabledUsers: checkinUsers.length,
        holidayEnabledUsers: holidayUsers.length,
        inProgressRuns: runs.filter((r) => r.status === 'IN_PROGRESS').length,
        upcomingRuns: runs.filter((r) => r.status === 'UPCOMING').length,
      },
      items: runs,
    };
  }

  @Post('admin/broadcasts')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06 (Admin): Tạo thông báo hàng loạt (tiêu đề, mô tả, ngày & giờ nhắc) — đến giờ gửi cho toàn bộ người dùng qua In-App, Email, Web Push',
  })
  async createAdminBroadcast(@Body() body: CreateAdminBroadcastDto) {
    const title = body.title.trim();
    const message = body.body.trim();
    if (!title || !message) {
      throw new BadRequestException({
        errorCode: 'INVALID_BROADCAST_CONTENT',
        message: 'Tiêu đề và mô tả không được để trống.',
      });
    }
    const scheduledAt = vnDateTime(body.date, body.remindTime);
    if (
      Number.isNaN(scheduledAt.getTime()) ||
      getVnDateStr(scheduledAt) !== body.date
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_CALENDAR_DATE',
        message: `Ngày ${body.date} không tồn tại.`,
      });
    }
    if (scheduledAt.getTime() < Date.now() - ADMIN_BROADCAST_PAST_GRACE_MS) {
      throw new BadRequestException({
        errorCode: 'INVALID_BROADCAST_SCHEDULE',
        message: 'Thời gian nhắc phải là hiện tại hoặc trong tương lai.',
      });
    }

    await this.refreshUserDirectory(true);
    const targetUsers = this.getBroadcastUserIds().length;
    if (targetUsers === 0) {
      throw new ServiceUnavailableException(
        'Không thể tạo thông báo vì chưa tải được danh sách người dùng từ user-service.',
      );
    }

    const record: AdminBroadcastRecord = {
      id: `${Date.now()}-${++this.customBroadcastSequence}`,
      title,
      body: message,
      date: body.date,
      remindTime: body.remindTime,
      scheduledAt: scheduledAt.toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.adminBroadcasts.set(record.id, record);
    const runId = `ADMIN_CUSTOM:${record.id}`;
    const scheduleText = this.formatVnDateTime(scheduledAt);

    const isDue = scheduledAt.getTime() <= Date.now();
    let failedDeliveries = 0;
    if (isDue) {
      await this.sendAdminBroadcast(record);
      failedDeliveries = this.getBroadcastRunLogs(runId).filter(
        (l) => l.sendStatus === 'FAILED',
      ).length;
    }

    return {
      success: true,
      message: isDue
        ? `Đã gửi thông báo cho ${targetUsers} người dùng qua 3 kênh.`
        : `Đã lên lịch gửi lúc ${scheduleText} cho ${targetUsers} người dùng qua 3 kênh.`,
      runId,
      scheduledAt: record.scheduledAt,
      targetUsers,
      totalDeliveries: targetUsers * ADMIN_BROADCAST_CHANNELS.length,
      failedDeliveries,
    };
  }

  /** Cron: gửi các thông báo hàng loạt của Admin đã đến giờ hẹn */
  public async runAdminBroadcasts() {
    const nowMs = Date.now();
    for (const record of this.adminBroadcasts.values()) {
      const dueAt = new Date(record.scheduledAt).getTime();
      if (nowMs < dueAt || nowMs - dueAt > ADMIN_BROADCAST_CATCH_UP_MS) {
        continue;
      }
      await this.sendAdminBroadcast(record);
    }
  }

  /** Gửi 1 thông báo hàng loạt tới mọi người dùng chưa nhận, đủ 3 kênh */
  private async sendAdminBroadcast(record: AdminBroadcastRecord) {
    const runId = `ADMIN_CUSTOM:${record.id}`;
    const actionUrl = '/trang-chu';
    const appUrl = process.env.APP_URL ?? 'https://giftmatch.vn';
    const emailHtml = `<h2>${escapeHtml(record.title)}</h2><p>${escapeHtml(record.body).replace(/\r?\n/g, '<br>')}</p><p><a href="${escapeHtml(new URL(actionUrl, appUrl).toString())}">Xem chi tiết</a></p>`;

    // Đánh dấu trước khi gửi → nhịp cron chạy song song không gửi trùng
    const pending: Array<{ userId: number; channel: string }> = [];
    for (const userId of this.getBroadcastUserIds()) {
      for (const channel of ADMIN_BROADCAST_CHANNELS) {
        const key = `${runId}:${userId}:${channel}`;
        if (this.deliveredKeys.has(key)) continue;
        this.deliveredKeys.add(key);
        pending.push({ userId, channel });
      }
    }

    const batchSize = 30;
    for (let offset = 0; offset < pending.length; offset += batchSize) {
      const batchLogs = await Promise.all(
        pending
          .slice(offset, offset + batchSize)
          .map(async ({ userId, channel }): Promise<NotificationRecord> => {
            const email = this.resolveUserEmail(userId);
            let result: { status: 'SENT' | 'FAILED'; lastError: string | null };
            try {
              result = await this.dispatchBroadcastChannel({
                userId,
                channel,
                targetEmail: email,
                title: record.title,
                body: record.body,
                actionUrl,
                emailSubject: `[GiftMatch] ${record.title}`,
                emailHtml,
              });
            } catch (error: unknown) {
              const lastError =
                error instanceof Error ? error.message : String(error);
              this.logger.error(
                `[AdminBroadcast] run=${runId} userId=${userId} channel=${channel}: ${lastError}`,
              );
              result = { status: 'FAILED', lastError };
            }
            const attemptAt = new Date().toISOString();
            return {
              id: this.nextLogId(),
              userId,
              targetEmail: email || null,
              title: record.title,
              body: record.body,
              category: 'SYSTEM',
              iconType: 'GIGI_HAPPY',
              actionUrl,
              actionLabel: 'Xem chi tiết',
              isMandatory: false,
              sendStatus: result.status,
              channel,
              lastError: result.lastError,
              isRead: false,
              campaign: 'ADMIN_CUSTOM',
              broadcastId: record.id,
              occurrenceDate: record.date,
              scheduledAt: record.scheduledAt,
              sentAt: attemptAt,
              createdAt: attemptAt,
            };
          }),
      );
      this.notificationLogs.unshift(...batchLogs.reverse());
    }
  }

  @Get('admin/broadcasts/:runId/recipients')
  @ApiOperation({
    summary:
      'M06 (Admin): Danh sách người nhận của 1 đợt gửi hàng loạt — mỗi dòng 1 người dùng / 1 ngày nhắc, gộp trạng thái 3 kênh, có phân trang & lọc lỗi',
  })
  listBroadcastRecipients(
    @Param('runId') runId: string,
    @Query() query: QueryBroadcastRecipientsDto,
  ) {
    const run = this.parseBroadcastRunId(runId);
    const logs = this.getBroadcastRunLogs(runId);

    type ChannelCell = {
      logId: number | null;
      status: NotificationRecord['sendStatus'] | 'NOT_SENT' | 'DISABLED';
      lastError: string | null;
      sentAt: string | null;
    };
    type Row = {
      key: string;
      userId: number;
      targetEmail: string | null;
      daysBefore: number;
      remindTime: string | null;
      scheduledAt: string;
      sentAt: string | null;
      channels: Partial<Record<'IN_APP' | 'EMAIL' | 'WEB_PUSH', ChannelCell>>;
    };
    const rows = new Map<string, Row>();
    for (const l of logs) {
      const daysBefore = l.daysBefore ?? 0;
      const key = `${l.userId}:${daysBefore}`;
      const sentAt = l.sentAt ?? l.createdAt;
      const row = rows.get(key) ?? {
        key,
        userId: l.userId,
        targetEmail: l.targetEmail ?? null,
        daysBefore,
        remindTime: null,
        scheduledAt: l.scheduledAt ?? sentAt,
        sentAt,
        channels: {},
      };
      if (!row.sentAt || sentAt > row.sentAt) row.sentAt = sentAt;
      const channel = l.channel as 'IN_APP' | 'EMAIL' | 'WEB_PUSH';
      const existing = row.channels[channel];
      // Gửi lại → giữ bản ghi mới nhất của kênh
      if (!existing || !existing.sentAt || sentAt >= existing.sentAt) {
        row.channels[channel] = {
          logId: l.id,
          status: l.sendStatus,
          lastError: l.lastError ?? null,
          sentAt,
        };
      }
      rows.set(key, row);
    }

    const now = Date.now();
    const deliveryChannels = ['IN_APP', 'EMAIL', 'WEB_PUSH'] as const;
    const addConfiguredRow = (params: {
      userId: number;
      daysBefore: number;
      remindTime: string;
      scheduledAt: Date;
      /** Kênh sẽ gửi; mặc định theo cài đặt người dùng, rỗng = người dùng đã tắt loại nhắc này */
      channels?: readonly string[];
    }) => {
      const { userId, daysBefore, remindTime, scheduledAt } = params;
      const key = `${userId}:${daysBefore}`;
      const row = rows.get(key) ?? {
        key,
        userId,
        targetEmail: this.resolveUserEmail(userId) || null,
        daysBefore,
        remindTime,
        scheduledAt: scheduledAt.toISOString(),
        sentAt: null,
        channels: {},
      };
      row.remindTime = remindTime;
      row.scheduledAt = scheduledAt.toISOString();
      const enabledChannels =
        params.channels ?? this.getBroadcastChannels(userId);
      for (const channel of deliveryChannels) {
        if (row.channels[channel]) continue;
        const enabled = enabledChannels.includes(channel);
        row.channels[channel] = {
          logId: null,
          status: !enabled
            ? 'DISABLED'
            : scheduledAt.getTime() <= now
              ? 'NOT_SENT'
              : 'PENDING',
          lastError: null,
          sentAt: null,
        };
      }
      rows.set(key, row);
    };

    if (run.campaign === 'DAILY_CHECKIN' && run.occurrenceDate) {
      for (const userId of this.getBroadcastUserIds()) {
        const remindTime = this.getCheckinRemindTime(userId);
        const disabled =
          this.userSettings.get(userId)?.dailyCheckinReminder === false;
        addConfiguredRow({
          userId,
          daysBefore: 0,
          remindTime,
          scheduledAt: vnDateTime(run.occurrenceDate, remindTime),
          channels: disabled ? [] : undefined,
        });
      }
    } else if (run.campaign === 'NATIONAL_HOLIDAY' && run.occurrenceDate) {
      for (const userId of this.getBroadcastUserIds()) {
        const setting = this.getHolidaySetting(userId);
        if (!setting.enabled) {
          addConfiguredRow({
            userId,
            daysBefore: 0,
            remindTime: setting.remindTime,
            scheduledAt: vnDateTime(run.occurrenceDate, setting.remindTime),
            channels: [],
          });
          continue;
        }
        for (
          let daysBefore = 0;
          daysBefore <= setting.daysBefore;
          daysBefore += 1
        ) {
          addConfiguredRow({
            userId,
            daysBefore,
            remindTime: setting.remindTime,
            scheduledAt: vnDateTime(
              run.occurrenceDate,
              setting.remindTime,
              daysBefore,
            ),
          });
        }
      }
    } else if (run.campaign === 'ADMIN_CUSTOM' && run.broadcastId) {
      // Thông báo Admin: mọi người dùng, đủ 3 kênh, cùng giờ hẹn
      const record = this.adminBroadcasts.get(run.broadcastId);
      if (record) {
        for (const userId of this.getBroadcastUserIds()) {
          addConfiguredRow({
            userId,
            daysBefore: 0,
            remindTime: record.remindTime,
            scheduledAt: new Date(record.scheduledAt),
            channels: ADMIN_BROADCAST_CHANNELS,
          });
        }
      }
    }

    const cellsOf = (r: Row) => Object.values(r.channels);
    const skippedUsers =
      run.campaign === 'DAILY_CHECKIN' && run.occurrenceDate
        ? (this.checkinSkippedByDate.get(run.occurrenceDate) ?? new Set())
        : new Set<number>();
    /** Trạng thái nhắc tổng hợp của 1 dòng (gộp 3 kênh) */
    const reminderStateOf = (r: Row) => {
      const activeCells = cellsOf(r).filter((c) => c.status !== 'DISABLED');
      if (activeCells.length === 0) return 'DISABLED' as const;
      if (activeCells.some((c) => c.status === 'FAILED')) {
        return 'FAILED' as const;
      }
      if (
        activeCells.some(
          (c) => c.status === 'SENT' || c.status === 'SENT_WITH_FALLBACK',
        )
      ) {
        return 'REMINDED' as const;
      }
      if (skippedUsers.has(r.userId)) return 'SKIPPED_CHECKED_IN' as const;
      if (activeCells.some((c) => c.status === 'PENDING')) {
        return 'PENDING' as const;
      }
      return 'NOT_SENT' as const;
    };

    let list = [...rows.values()].map((r) => ({
      ...r,
      reminderState: reminderStateOf(r),
    }));
    if (query.channel && query.channel !== 'ALL') {
      const ch = query.channel as keyof Row['channels'];
      list = list.filter(
        (r) => r.channels[ch] && r.channels[ch]?.status !== 'DISABLED',
      );
    }
    if (query.status && query.status !== 'ALL') {
      list = list.filter((r) => {
        const cells = cellsOf(r);
        const activeCells = cells.filter((cell) => cell.status !== 'DISABLED');
        if (query.status === 'FAILED') {
          return cells.some((c) => c.status === 'FAILED');
        }
        if (query.status === 'SENT_WITH_FALLBACK') {
          return cells.some((c) => c.status === 'SENT_WITH_FALLBACK');
        }
        if (query.status === 'NOT_SENT') {
          return (
            r.reminderState === 'NOT_SENT' || r.reminderState === 'PENDING'
          );
        }
        return activeCells.length > 0 && r.reminderState === 'REMINDED';
      });
    }
    if (query.daysBefore !== undefined) {
      list = list.filter((r) => r.daysBefore === Number(query.daysBefore));
    }
    if (query.search && query.search.trim() !== '') {
      const term = query.search.toLowerCase().trim();
      list = list.filter(
        (r) =>
          String(r.userId) === term ||
          (r.targetEmail ?? '').toLowerCase().includes(term),
      );
    }

    // Đang chờ gửi lên đầu (giờ hẹn gần nhất trước) → quá giờ chưa nhắc / lỗi → đã tắt
    // → đã nhắc / đã điểm danh ở cuối (lần gửi mới nhất trước).
    const stateRank: Record<(typeof list)[number]['reminderState'], number> = {
      PENDING: 0,
      FAILED: 1,
      NOT_SENT: 1,
      DISABLED: 2,
      SKIPPED_CHECKED_IN: 3,
      REMINDED: 3,
    };
    const scheduledMs = (r: Row) => new Date(r.scheduledAt).getTime();
    const sentMs = (r: Row) => new Date(r.sentAt ?? r.scheduledAt).getTime();
    list.sort((a, b) => {
      const rank = stateRank[a.reminderState] - stateRank[b.reminderState];
      if (rank !== 0) return rank;
      if (a.reminderState === 'PENDING') {
        return scheduledMs(a) - scheduledMs(b) || a.userId - b.userId;
      }
      if (stateRank[a.reminderState] === 3) {
        return sentMs(b) - sentMs(a) || a.userId - b.userId;
      }
      return (
        Math.abs(scheduledMs(a) - now) - Math.abs(scheduledMs(b) - now) ||
        a.userId - b.userId
      );
    });

    const page = query.page ? Number(query.page) : 1;
    const limit = query.limit ? Number(query.limit) : 20;
    const start = (page - 1) * limit;
    return {
      runId,
      items: list.slice(start, start + limit),
      total: list.length,
      page,
      limit,
    };
  }

  @Delete('admin/broadcasts/:runId')
  @ApiOperation({
    summary:
      'M06 (Admin): Xóa toàn bộ nhật ký của 1 đợt gửi hàng loạt (không gửi lại các mốc đã qua)',
  })
  deleteBroadcastRun(@Param('runId') runId: string) {
    const run = this.parseBroadcastRunId(runId);
    // Xóa lịch thông báo Admin → không gửi tiếp cho người dùng chưa nhận
    if (run.broadcastId) this.adminBroadcasts.delete(run.broadcastId);
    const before = this.notificationLogs.length;
    // Sổ `deliveredKeys` vẫn giữ dấu đã gửi → bộ quét không gửi lại sau khi xóa nhật ký
    this.notificationLogs = this.notificationLogs.filter(
      (l) => this.buildBroadcastRunId(l) !== runId,
    );
    return {
      deleted: true,
      runId,
      deletedCount: before - this.notificationLogs.length,
    };
  }

  @Get('admin/events/:id/send-history')
  @ApiOperation({
    summary:
      'M06 (Admin): Nhật ký từng lần gửi (mốc nhắc, kênh, trạng thái, thời điểm gửi) của một sự kiện',
  })
  getEventSendHistory(@Param('id') id: string) {
    const eventId = Number(id);
    const event = this.events.find((e) => e.id === eventId);
    const items = this.notificationLogs
      .filter((l) => l.eventId === eventId && l.sendStatus !== 'PENDING')
      .sort(
        (a, b) =>
          new Date(this.getLogReferenceTime(b)).getTime() -
            new Date(this.getLogReferenceTime(a)).getTime() || b.id - a.id,
      )
      .map((l) => ({
        id: l.id,
        channel: l.channel,
        sendStatus: l.sendStatus,
        daysBefore: l.daysBefore ?? null,
        occurrenceDate: l.occurrenceDate ?? l.eventDate ?? null,
        scheduledAt: l.scheduledAt ?? null,
        sentAt: l.sentAt ?? l.createdAt,
        retryCount: l.retryCount ?? 0,
        lastError: l.lastError ?? null,
        targetEmail: l.targetEmail ?? null,
      }));

    return {
      eventId,
      eventTitle: event?.title ?? null,
      totalSent: items.length,
      items,
    };
  }

  @Post('admin/notification-logs/:id/resend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06 (Admin): Gửi lại thông báo bị lỗi (Re-send Failed Notification) tới email của người dùng',
  })
  async resendNotification(
    @Param('id') id: string,
    @Body() body?: ResendNotificationDto,
  ) {
    const notif = this.notificationLogs.find((n) => n.id === Number(id));
    if (!notif) {
      throw new NotFoundException({
        errorCode: 'NOTIFICATION_LOG_NOT_FOUND',
        message: `Không tìm thấy nhật ký thông báo #${id}`,
      });
    }

    const targetEmail =
      body?.customTargetEmail || notif.targetEmail || 'tranghz2003@gmail.com';
    notif.targetEmail = targetEmail;
    notif.retryCount = (notif.retryCount || 0) + 1;

    let sendSuccess = true;
    let errorMessage: string | null = null;

    if (notif.channel === 'EMAIL') {
      const emailResult = await this.dispatchEmail({
        to: targetEmail,
        subject: `[GiftMatch Re-send] ${notif.title}`,
        html: generateReminderEmailHtml({
          recipientName: notif.title,
          eventTitle: notif.title,
          daysLeft: 3,
          eventDate: new Date().toISOString().slice(0, 10),
          suggestedProducts: notif.suggestedProducts,
          actionUrl: notif.actionUrl ?? undefined,
        }),
      });
      if (!emailResult.success) {
        sendSuccess = false;
        errorMessage = emailResult.error ?? 'Lỗi gửi email';
      }
    } else if (notif.channel === 'WEB_PUSH') {
      const pushRes = await this.dispatchWebPush(
        { userId: notif.userId, email: targetEmail },
        {
          title: notif.title,
          body: notif.body,
          url: notif.actionUrl ?? undefined,
        },
      );
      if (pushRes.sent === 0) {
        sendSuccess = false;
        errorMessage =
          pushRes.failed > 0
            ? 'Web Push subscription hết hạn hoặc không phản hồi (410 Gone)'
            : 'Chưa có thiết bị nào đăng ký nhận Web Push';
      }
    }

    if (sendSuccess) {
      notif.sendStatus = 'SENT';
      notif.sentAt = new Date().toISOString();
      notif.lastError = null;
    } else {
      notif.sendStatus = 'FAILED';
      notif.lastError = errorMessage;
    }

    return {
      success: sendSuccess,
      message: sendSuccess
        ? `Gửi lại thông báo thành công tới ${targetEmail}`
        : `Gửi lại thông báo thất bại: ${errorMessage}`,
      log: notif,
    };
  }

  @Post('admin/notification-logs/test-dispatch')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06 (Admin): Gửi thông báo thử nghiệm (Test Dispatch) tới email hoặc Web Push',
  })
  async testDispatchNotification(@Body() dto: TestDispatchNotificationDto) {
    const targetEmail = dto.targetEmail || 'tranghz2003@gmail.com';
    let sendStatus: 'SENT' | 'FAILED' = 'SENT';
    let lastError: string | null = null;

    if (dto.channel === 'EMAIL') {
      const emailRes = await this.dispatchEmail({
        to: targetEmail,
        subject: `[GiftMatch Test] ${dto.title}`,
        html: generateReminderEmailHtml({
          recipientName: 'Bạn (Tài khoản kiểm thử)',
          eventTitle: dto.title,
          daysLeft: 3,
          eventDate: new Date().toISOString().slice(0, 10),
          suggestedProducts: [
            { id: 101, name: 'Bộ quà Trà Thảo Mộc Thượng Hạng', price: 650000 },
            { id: 102, name: 'Khăn Lụa Tơ Tằm Bảo Lộc Cao Cấp', price: 890000 },
            { id: 103, name: 'Hộp Bánh Thơm Macaron Pháp', price: 320000 },
          ],
          actionUrl: dto.actionUrl || 'https://giftmatch.vn/trang-chu',
        }),
      });
      if (!emailRes.success) {
        sendStatus = 'FAILED';
        lastError = emailRes.error ?? 'Gửi email test thất bại';
      }
    } else if (dto.channel === 'WEB_PUSH') {
      const pushRes = await this.dispatchWebPush(
        { email: targetEmail },
        {
          title: dto.title,
          body: dto.body,
          url: dto.actionUrl,
        },
      );
      if (pushRes.sent === 0) {
        sendStatus = 'FAILED';
        lastError =
          pushRes.failed > 0
            ? `Web push subscription không sẵn sàng hoặc đã hết hạn (mã ${pushRes.lastStatusCode ?? 'không rõ'}). Hãy mở GiftMatch trên thiết bị và bật lại thông báo để tạo đăng ký mới.`
            : `Tài khoản ${targetEmail} chưa có thiết bị nào kích hoạt Web Push! Để nhận thông báo trên điện thoại/máy tính, người dùng phải mở GiftMatch trên thiết bị đó và bấm "Cho phép thông báo".`;
      }
    }

    const newLog: NotificationRecord = {
      id: this.nextLogId(),
      userId: 1,
      targetEmail,
      title: dto.title,
      body: dto.body,
      category: 'REMINDER',
      iconType: 'GIGI_REMINDER',
      actionUrl: dto.actionUrl || '/trang-chu',
      actionLabel: dto.actionLabel || 'Xem ngay',
      isMandatory: false,
      sendStatus,
      channel: dto.channel,
      retryCount: 0,
      lastError,
      isRead: false,
      scheduledAt: new Date().toISOString(),
      sentAt: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    };

    this.notificationLogs.unshift(newLog);
    await this.persistence?.saveNotificationLog(newLog);

    return {
      success: sendStatus === 'SENT',
      message:
        sendStatus === 'SENT'
          ? `Gửi thử nghiệm thành công tới ${targetEmail}`
          : `Gửi thử nghiệm thất bại: ${lastError}`,
      log: newLog,
    };
  }

  @Post('admin/notification-logs/trigger-cron')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06: Kích hoạt quét lịch định kỳ nhắc quà 7/3/1 ngày (Cron Job Scheduler)',
  })
  async triggerCronScan(
    @Body() body?: { forceAll?: boolean; simulateCatalogFail?: boolean },
  ) {
    let triggeredCount = 0;
    const createdLogs: NotificationRecord[] = [];
    const catalogServiceUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';

    for (const event of this.events) {
      if (!event.isActive) continue;

      const daysLeft = this.computeDaysRemaining(event.nextOccurrenceSolar);
      const isDue =
        this.getEffectiveMilestones(event).includes(daysLeft) || body?.forceAll;

      if (!isDue) continue;

      const targetEmail =
        event.userEmail ?? this.resolveUserEmail(event.userId);

      // Lấy 3-5 gợi ý quà từ SVC-2
      let suggestedProducts: Array<{
        id: number;
        name: string;
        price: number;
      }> = [];
      let sendStatus: 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED' = 'SENT';
      let fallbackReason: string | null = null;

      try {
        const res = await this.resilientHttp.request<any>({
          serviceName: 'catalog-service',
          url: `${catalogServiceUrl}/api/v1/internal/products/candidates`,
          method: 'POST',
          body: {
            budgetMax: 1500000,
            simulateFail: body?.simulateCatalogFail,
          },
          timeoutMs: 1500,
          maxRetries: 1,
        });
        const rawData = res.data as any;
        const rawItems = rawData?.data?.items ?? rawData?.items ?? [];
        suggestedProducts = rawItems.slice(0, 3).map((item: any) => ({
          id: item.id,
          name: item.name,
          price: item.price,
        }));
      } catch {
        sendStatus = 'SENT_WITH_FALLBACK';
        suggestedProducts = [];
        fallbackReason =
          'Catalog-service không phản hồi hoặc timeout (vẫn gửi nhắc nhưng không kèm gợi ý)';
      }
      if (this.userSettings.get(event.userId)?.giftRecommendations === false) {
        suggestedProducts = [];
      }

      const notifTitle = `Còn ${daysLeft > 0 ? daysLeft : 0} ngày: ${event.title}`;
      const notifBody =
        suggestedProducts.length > 0
          ? `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot}. GiGi đã chọn sẵn ${suggestedProducts.length} gợi ý phù hợp!`
          : `Đừng quên chuẩn bị món quà ý nghĩa cho ${event.recipientNameSnapshot} vào ngày ${event.nextOccurrenceSolar}.`;
      const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;

      // Tạo bản ghi và gửi thông báo đa kênh theo event.notifyChannels
      const channels =
        event.notifyChannels && event.notifyChannels.length > 0
          ? event.notifyChannels
          : ['WEB_PUSH', 'EMAIL'];

      for (const channel of channels) {
        let channelStatus: 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED' =
          sendStatus;
        let lastError: string | null = null;

        if (channel === 'EMAIL') {
          const emailRes = await this.dispatchEmail({
            to: targetEmail,
            subject: `[GiftMatch Nhắc hẹn] ${notifTitle}`,
            html: generateReminderEmailHtml({
              recipientName: event.recipientNameSnapshot,
              eventTitle: event.title,
              daysLeft: daysLeft > 0 ? daysLeft : 0,
              eventDate: event.nextOccurrenceSolar,
              suggestedProducts,
              actionUrl,
            }),
          });
          if (!emailRes.success) {
            channelStatus = 'FAILED';
            lastError = emailRes.error ?? 'Gửi email qua SMTP thất bại';
          }
        } else if (channel === 'WEB_PUSH') {
          const pushRes = await this.dispatchWebPush(
            { userId: event.userId, email: targetEmail },
            { title: notifTitle, body: notifBody, url: actionUrl },
          );
          if (pushRes.sent === 0 && pushRes.failed > 0) {
            channelStatus = 'FAILED';
            lastError = 'Web push subscription đã hết hạn (410 Gone)';
          }
        }

        const logRecord: NotificationRecord = {
          id: this.nextLogId(),
          userId: event.userId,
          eventId: event.id,
          targetEmail,
          title: notifTitle,
          body: notifBody,
          suggestedProducts,
          sendStatus: channelStatus,
          fallbackReason,
          channel,
          category: 'REMINDER',
          iconType: 'GIGI_REMINDER',
          actionUrl,
          actionLabel: 'Xem gợi ý',
          isMandatory: false,
          isRead: false,
          retryCount: 0,
          lastError,
          occurrenceDate: event.nextOccurrenceSolar,
          daysBefore: daysLeft,
          scheduledAt: new Date().toISOString(),
          sentAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
        };

        this.notificationLogs.unshift(logRecord);
        createdLogs.push(logRecord);
        triggeredCount += 1;
      }
    }

    return {
      success: true,
      message: `Đã quét ${this.events.length} sự kiện, kích hoạt ${triggeredCount} thông báo nhắc lịch`,
      scannedEventsCount: this.events.length,
      triggeredCount,
      logsCreated: createdLogs.length,
    };
  }
}
