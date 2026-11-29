import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import * as webpush from 'web-push';
import * as nodemailer from 'nodemailer';
import { ResilientHttpService } from '@app/common';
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
  ResendNotificationDto,
  TestDispatchNotificationDto,
} from './dto/admin-notification-log.dto';
import {
  calculateNextOccurrenceSolar,
  isValidSolarDate,
  validateLunarDate,
} from './utils/vietnamese-lunar.util';
import { generateReminderEmailHtml } from './utils/email-template.util';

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
  daysLeft?: number;
}

export interface NotificationRecord {
  id: number;
  userId: number;
  eventId?: number | null;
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
    {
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
      luckySpinReminder: boolean;
      channelWebPush: boolean;
      channelEmail: boolean;
      channelInApp: boolean;
    }
  >([
    [
      1,
      {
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
        luckySpinReminder: true,
        channelWebPush: false,
        channelEmail: true,
        channelInApp: true,
      },
    ],
    [
      5,
      {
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
        luckySpinReminder: true,
        channelWebPush: false,
        channelEmail: true,
        channelInApp: true,
      },
    ],
  ]);

  constructor(private readonly resilientHttp: ResilientHttpService) {
    try {
      webpush.setVapidDetails(
        this.vapidSubject,
        this.vapidPublicKey,
        this.vapidPrivateKey,
      );
    } catch {
      // Bỏ qua lỗi VAPID nếu dùng khóa thử nghiệm
    }

    if (process.env.SMTP_HOST) {
      this.mailTransporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        secure: process.env.SMTP_SECURE === 'true',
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

  onModuleInit() {
    this.logger.log(
      'ReminderService: Khởi động cron scheduler quét nhắc hẹn định kỳ (M06 Background Worker)',
    );
    void this.runScheduledReminderScan();
    void this.runDailyCheckinReminder();

    const intervalMs = Number(process.env.REMINDER_CRON_INTERVAL_MS) || 15000;
    this.cronIntervalTimer = setInterval(() => {
      void this.runScheduledReminderScan();
      void this.runDailyCheckinReminder();
    }, intervalMs);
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

  /** Gợi ý quà mặc định, rỗng nếu người dùng tắt "Gợi ý quà tặng" */
  private getGiftSuggestions(userId: number) {
    const setting = this.userSettings.get(userId);
    if (setting?.giftRecommendations === false) return [];
    return [
      { id: 101, name: 'Khăn lụa tơ tằm Bảo Lộc', price: 890000 },
      { id: 102, name: 'Bộ quà Trà Thảo Mộc Thượng Hạng', price: 650000 },
    ];
  }

  private getEnabledChannels(event: ReminderEventRecord): string[] {
    const userSetting = this.userSettings.get(event.userId);
    const channels =
      event.notifyChannels && event.notifyChannels.length > 0
        ? event.notifyChannels
        : ['WEB_PUSH', 'EMAIL'];
    return channels.filter((ch) => {
      if (ch === 'EMAIL') return userSetting?.channelEmail !== false;
      if (ch === 'WEB_PUSH') return userSetting?.channelWebPush !== false;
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
      const suggestedProducts = this.getGiftSuggestions(event.userId);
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

    this.ensureUpcomingPendingLogs();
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
    // Sự kiện tạo sau giờ hẹn của mốc này → không gửi bù mốc quá khứ
    if (new Date(event.createdAt).getTime() > scheduledDate.getTime()) return;

    // Mốc đã bị tắt trong Cấu hình thông báo → không gửi
    if (!this.getEffectiveMilestones(event).includes(daysLeft)) return;
    const userSetting = this.userSettings.get(event.userId);

    const alreadySent = (ch: string) =>
      this.notificationLogs.some(
        (l) =>
          l.eventId === event.id &&
          l.channel === ch &&
          l.sendStatus !== 'PENDING' &&
          l.occurrenceDate === occurrenceDate &&
          l.daysBefore === daysLeft,
      );

    const targetEmail = event.userEmail ?? this.resolveUserEmail(event.userId);
    const notifTitle =
      daysLeft === 0
        ? `Đúng ngày hôm nay: ${event.title} (${event.recipientNameSnapshot})`
        : `Còn ${daysLeft} ngày: ${event.title} (${event.recipientNameSnapshot})`;
    const notifBody = `Đến giờ hẹn ${event.remindTime}! GiGi nhắc bạn chuẩn bị quà tặng và gửi lời chúc ý nghĩa cho ${event.recipientNameSnapshot}.`;
    const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;
    const suggestedProducts = this.getGiftSuggestions(event.userId);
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

    for (const ch of this.getEnabledChannels(event)) {
      if (alreadySent(ch)) continue;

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
          { title: notifTitle, body: notifBody, url: actionUrl },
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
      const nowIso = new Date().toISOString();
      this.notificationLogs.unshift({
        id: this.nextLogId(),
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

  /**
   * Nhắc điểm danh hàng ngày lúc 21:00 VN — gửi In-app, Email, Web Push
   * Chỉ gửi khi user đã bật dailyCheckinReminder và chưa gửi hôm nay
   */
  public async runDailyCheckinReminder() {
    const now = new Date();
    const vnMs = now.getTime() + (7 * 60 + now.getTimezoneOffset()) * 60000;
    const vnDate = new Date(vnMs);
    const hour = vnDate.getHours();
    const minute = vnDate.getMinutes();
    const todayStr = `${vnDate.getFullYear()}-${String(vnDate.getMonth() + 1).padStart(2, '0')}-${String(vnDate.getDate()).padStart(2, '0')}`;

    // Chỉ nhắc từ 21:00 trở đi
    if (hour < 21) return;

    const CHECKIN_REMIND_HOUR = 21;
    const CHECKIN_REMIND_MIN = 0;

    // Thu thập tất cả userId đang có events
    const userIds = [...new Set(this.events.map((e) => e.userId))];

    for (const userId of userIds) {
      const userSetting = this.userSettings.get(userId);
      if (!userSetting?.dailyCheckinReminder) continue;

      const targetEmail = this.resolveUserEmail(userId);
      const title = 'Nhắc điểm danh nhận Xu GiGi';
      const body = `Hôm nay bạn chưa điểm danh! Điểm danh trước 23:59 để duy trì chuỗi và nhận Xu GiGi mỗi ngày.`;
      const scheduledAt = new Date(
        vnDate.getFullYear(), vnDate.getMonth(), vnDate.getDate(),
        CHECKIN_REMIND_HOUR, CHECKIN_REMIND_MIN, 0,
      ).toISOString();
      const actionUrl = '/vi-xu';

      const channels: string[] = [];
      if (userSetting.channelInApp !== false) channels.push('IN_APP');
      if (userSetting.channelEmail !== false) channels.push('EMAIL');
      if (userSetting.channelWebPush !== false) channels.push('WEB_PUSH');

      for (const ch of channels) {
        // Chỉ gửi 1 lần mỗi ngày mỗi kênh
        const alreadySent = this.notificationLogs.some(
          (l) =>
            l.userId === userId &&
            l.category === 'COIN' &&
            l.channel === ch &&
            l.title === title &&
            (l.createdAt.startsWith(todayStr) || (l.scheduledAt ?? '').startsWith(todayStr)),
        );
        if (alreadySent) continue;

        const nowIso = new Date().toISOString();
        let sendStatus: 'SENT' | 'FAILED' = 'SENT';
        let lastError: string | null = null;

        if (ch === 'EMAIL') {
          const res = await this.dispatchEmail({
            to: targetEmail,
            subject: '[GiftMatch] Nhắc điểm danh nhận Xu GiGi hôm nay',
            html: `<h2>${title}</h2><p>${body}</p><a href="${process.env.APP_URL ?? 'https://giftmatch.vn'}/vi-xu">Điểm danh ngay</a>`,
          });
          if (!res.success) { sendStatus = 'FAILED'; lastError = res.error ?? 'SMTP error'; }
        } else if (ch === 'WEB_PUSH') {
          const res = await this.dispatchWebPush(
            { userId, email: targetEmail },
            { title, body, url: actionUrl },
          );
          if (res.sent === 0) { sendStatus = 'FAILED'; lastError = 'No web push subscription'; }
        }

        this.notificationLogs.unshift({
          id: this.nextLogId(),
          userId,
          targetEmail,
          title,
          body,
          category: 'COIN',
          iconType: 'GIGI_COIN',
          actionUrl,
          actionLabel: 'Điểm danh',
          isMandatory: false,
          sendStatus: ch === 'IN_APP' ? 'SENT' : sendStatus,
          channel: ch,
          retryCount: 0,
          isRead: false,
          lastError: ch === 'IN_APP' ? null : lastError,
          scheduledAt,
          createdAt: nowIso,
        });

        this.logger.log(
          `[Checkin] userId=${userId} ch=${ch} ${ch === 'IN_APP' ? 'SENT' : sendStatus} lúc ${hour}:${String(minute).padStart(2, '0')} VN`,
        );
      }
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
          timeoutMs: 2000,
          maxRetries: 1,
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
          timeoutMs: 2000,
          maxRetries: 1,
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

    Object.assign(found, body, {
      nextOccurrenceSolar,
      updatedAt: new Date().toISOString(),
    });
    found.daysLeft = this.computeDaysRemaining(nextOccurrenceSolar);

    // Xóa toàn bộ PENDING log cũ của sự kiện này và tái tạo lại theo cấu hình vừa cập nhật
    this.notificationLogs = this.notificationLogs.filter(
      (l) => !(l.eventId === found.id && l.sendStatus === 'PENDING'),
    );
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
          { title, body: notifBody, url: actionUrl },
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
      createdRecords.push(logRecord);
    }

    // Dù người dùng chọn kênh Email hay Web Push hay cả hai, luôn luôn tạo thông báo IN-APP trong danh sách thông báo của người dùng
    const milestoneInfo = this.computeEventMilestones(event);
    const inAppRecord: NotificationRecord = {
      id: this.nextLogId(),
      userId: event.userId,
      eventId: event.id,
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
          .map((n) => (showGifts ? n : this.stripGiftSuggestions(n)))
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
    return notif;
  }

  @Patch('notifications/read-all')
  @ApiOperation({
    summary: 'M06: Đánh dấu toàn bộ thông báo của người dùng là đã đọc',
  })
  markAllNotificationsAsRead(@Query('userId') userId?: string) {
    const uid = userId ? Number(userId) : 5;
    let updatedCount = 0;
    for (const notif of this.notificationLogs) {
      if (
        (notif.userId === uid || (!userId && notif.userId === 5)) &&
        !notif.isRead
      ) {
        notif.isRead = true;
        notif.readAt = new Date().toISOString();
        updatedCount += 1;
      }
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
    const hasActivePush = this.pushSubscriptions.some(
      (s) => s.userId === uid && s.isActive,
    );
    const settings = this.userSettings.get(uid) ?? {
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
      luckySpinReminder: true,
      channelWebPush: hasActivePush,
      channelEmail: true,
      channelInApp: true,
    };

    return {
      userId: uid,
      ...settings,
      channelWebPush: hasActivePush,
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

    const current = this.userSettings.get(uid) ?? {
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
      luckySpinReminder: true,
      channelWebPush: true,
      channelEmail: true,
      channelInApp: true,
    };

    const updated = {
      ...current,
      ...dto,
      accountSecurity: true,
      criticalTransactions: true,
    };

    this.userSettings.set(uid, updated);
    // Áp dụng ngay: tạo / xóa PENDING theo kênh & mốc vừa bật/tắt, cập nhật gợi ý quà
    this.ensureUpcomingPendingLogs();
    return {
      userId: uid,
      ...updated,
    };
  }

  /**
   * Helper: Gửi thông báo Web Push tới các subscription đang hoạt động của người dùng
   */
  private async dispatchWebPush(
    target: number | { userId?: number; email?: string },
    payload: { title: string; body: string; url?: string; icon?: string },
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
        if (webErr?.statusCode === 410 || webErr?.statusCode === 404) {
          sub.isActive = false;
        }
      }
    }
    return { sent, failed };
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
      let userSetting = this.userSettings.get(uid);
      if (userSetting) {
        userSetting.channelWebPush = true;
      } else {
        userSetting = {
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
          luckySpinReminder: true,
          channelWebPush: true,
          channelEmail: true,
          channelInApp: true,
        };
        this.userSettings.set(uid, userSetting);
      }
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
    let userSetting = this.userSettings.get(uid);
    if (userSetting) {
      userSetting.channelWebPush = true;
    } else {
      userSetting = {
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
        luckySpinReminder: true,
        channelWebPush: true,
        channelEmail: true,
        channelInApp: true,
      };
      this.userSettings.set(uid, userSetting);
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
            ? 'Web push subscription không sẵn sàng hoặc đã hết hạn (410 Gone)'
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
