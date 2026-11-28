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
  createdAt: string;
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
  }

  onModuleInit() {
    this.logger.log(
      'ReminderService: Khởi động cron scheduler quét nhắc hẹn định kỳ (M06 Background Worker)',
    );
    void this.runScheduledReminderScan();

    const intervalMs = Number(process.env.REMINDER_CRON_INTERVAL_MS) || 15000;
    this.cronIntervalTimer = setInterval(() => {
      void this.runScheduledReminderScan();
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
   */
  public computeEventMilestones(event: ReminderEventRecord) {
    const milestones = event.remindDaysBefore || [3, 1];
    const now = new Date();
    const [rHour, rMin] = event.remindTime.split(':').map(Number);

    const eventSolarParts = event.nextOccurrenceSolar.split('-').map(Number);
    const eventYear = eventSolarParts[0] ?? now.getFullYear();
    const eventMonth = (eventSolarParts[1] ?? 1) - 1;
    const eventDay = eventSolarParts[2] ?? 1;

    const list: Array<{
      daysBefore: number;
      scheduledDate: Date;
      scheduledIso: string;
      isUpcoming: boolean;
    }> = [];

    for (const d of milestones) {
      const target = new Date(
        eventYear,
        eventMonth,
        eventDay,
        rHour ?? 8,
        rMin ?? 0,
        0,
        0,
      );
      target.setDate(target.getDate() - d);
      list.push({
        daysBefore: d,
        scheduledDate: target,
        scheduledIso: target.toISOString(),
        isUpcoming: target.getTime() > now.getTime(),
      });
    }

    list.sort((a, b) => a.scheduledDate.getTime() - b.scheduledDate.getTime());

    const upcoming = list.filter((m) => m.isUpcoming);
    const nextMilestone = upcoming[0] ?? null;

    let remindMilestonesText = 'Không nhắc nhở';
    if (milestones.length > 0) {
      const maxDays = Math.max(...milestones);
      if (maxDays === 7) {
        remindMilestonesText = 'Trước 7 ngày';
      } else if (maxDays === 3) {
        remindMilestonesText = 'Trước 3 ngày';
      } else if (maxDays === 1) {
        remindMilestonesText = 'Trước 1 ngày';
      } else if (maxDays === 0) {
        remindMilestonesText = 'Đúng ngày';
      } else {
        remindMilestonesText = `Trước ${maxDays} ngày`;
      }
    }

    let nextReminderAtText = 'Đã hoàn thành';
    if (nextMilestone) {
      const d = nextMilestone.scheduledDate;
      const dayStr = String(d.getDate()).padStart(2, '0');
      const monStr = String(d.getMonth() + 1).padStart(2, '0');
      const yearStr = d.getFullYear();
      nextReminderAtText = `${event.remindTime} - ${dayStr}/${monStr}/${yearStr}`;
    }

    return {
      eventDate: event.nextOccurrenceSolar,
      remindMilestones: remindMilestonesText,
      remindersRemaining: upcoming.length,
      totalReminders: milestones.length,
      nextReminderAt: nextReminderAtText,
      nextMilestone,
    };
  }

  /**
   * Đảm bảo các sự kiện có mốc trong tương lai luôn có bản ghi PENDING hiển thị trên Admin
   */
  public ensureUpcomingPendingLogs() {
    const defaultProducts = [
      { id: 101, name: 'Khăn lụa tơ tằm Bảo Lộc', price: 890000 },
      { id: 102, name: 'Bộ quà Trà Thảo Mộc Thượng Hạng', price: 650000 },
    ];

    for (const event of this.events) {
      if (
        !event.isActive ||
        !event.remindDaysBefore ||
        event.remindDaysBefore.length === 0
      ) {
        continue;
      }
      const info = this.computeEventMilestones(event);
      if (!info.nextMilestone) continue;

      const userSetting = this.userSettings.get(event.userId);
      const channels =
        event.notifyChannels && event.notifyChannels.length > 0
          ? event.notifyChannels
          : ['WEB_PUSH', 'EMAIL'];

      const enabledChannels = channels.filter((ch) => {
        if (ch === 'EMAIL') return userSetting?.channelEmail !== false;
        if (ch === 'WEB_PUSH') return userSetting?.channelWebPush !== false;
        return true;
      });

      // Xóa các bản ghi PENDING cũ của những kênh không còn được bật
      this.notificationLogs = this.notificationLogs.filter(
        (l) =>
          !(
            l.eventId === event.id &&
            l.sendStatus === 'PENDING' &&
            !enabledChannels.includes(l.channel)
          ),
      );

      const targetEmail =
        event.userEmail ?? this.resolveUserEmail(event.userId);
      const includeGifts = userSetting?.giftRecommendations ?? true;
      const suggestedProducts = includeGifts ? defaultProducts : [];
      const scheduledAt = info.nextMilestone.scheduledIso;

      for (const ch of enabledChannels) {
        const existingPending = this.notificationLogs.find(
          (l) =>
            l.eventId === event.id &&
            l.channel === ch &&
            l.sendStatus === 'PENDING',
        );
        const dStr =
          info.nextMilestone.daysBefore === 0
            ? 'Đúng ngày'
            : `Trước ${info.nextMilestone.daysBefore} ngày`;
        if (existingPending) {
          existingPending.scheduledAt = scheduledAt;
          existingPending.eventDate = info.eventDate;
          existingPending.remindMilestones = info.remindMilestones;
          existingPending.remindersRemaining = info.remindersRemaining;
          existingPending.totalReminders = info.totalReminders;
          existingPending.nextReminderAt = info.nextReminderAt;
          existingPending.title = `Đang chờ gửi: ${event.title} (${event.recipientNameSnapshot})`;
          existingPending.body = `Lịch nhắc sẽ tự động gửi qua ${ch === 'WEB_PUSH' ? 'Web Push' : 'Email'} vào lúc ${event.remindTime} (${dStr}).`;
        } else {
          const pendingLog: NotificationRecord = {
            id: this.notificationLogs.length + 1,
            userId: event.userId,
            eventId: event.id,
            targetEmail,
            title: `Đang chờ gửi: ${event.title} (${event.recipientNameSnapshot})`,
            body: `Lịch nhắc sẽ tự động gửi qua ${ch === 'WEB_PUSH' ? 'Web Push' : 'Email'} vào lúc ${event.remindTime} (${dStr}).`,
            category: 'REMINDER',
            iconType: 'GIGI_REMINDER',
            actionUrl: `/trang-chu?recipientId=${event.recipientId}`,
            actionLabel: 'Xem gợi ý',
            isMandatory: false,
            suggestedProducts,
            sendStatus: 'PENDING',
            channel: ch,
            retryCount: 0,
            isRead: false,
            scheduledAt,
            eventDate: info.eventDate,
            remindMilestones: info.remindMilestones,
            remindersRemaining: info.remindersRemaining,
            totalReminders: info.totalReminders,
            nextReminderAt: info.nextReminderAt,
            createdAt: new Date().toISOString(),
          };
          this.notificationLogs.unshift(pendingLog);
        }
      }
    }
  }

  /**
   * Bộ quét định kỳ tự động (Cron Scheduler) chạy ngầm mỗi 15 giây:
   * - Quét các sự kiện đến mốc ngày (7, 3, 1, 0 ngày)
   * - Nếu chưa đến giờ hẹn (currentTime < remindTime): Đảm bảo bản ghi trạng thái PENDING hiển thị trên Admin Logs
   * - Nếu đã đến giờ hẹn (currentTime >= remindTime): Tự động chuyển PENDING -> SENT, bắn Web Push, gửi Email, và tạo thông báo IN-APP cho người dùng
   */
  public async runScheduledReminderScan() {
    const now = new Date();
    // Tính giờ Việt Nam (UTC+7)
    const vnTimeMs = now.getTime() + (7 * 60 + now.getTimezoneOffset()) * 60000;
    const vnDate = new Date(vnTimeMs);
    const currentHours = vnDate.getHours();
    const currentMinutes = vnDate.getMinutes();
    const currentTimeStr = `${String(currentHours).padStart(2, '0')}:${String(currentMinutes).padStart(2, '0')}`;
    const todaySolarStr = `${vnDate.getFullYear()}-${String(vnDate.getMonth() + 1).padStart(2, '0')}-${String(vnDate.getDate()).padStart(2, '0')}`;

    for (const event of this.events) {
      if (!event.isActive) continue;

      const daysLeft = this.computeDaysRemaining(event.nextOccurrenceSolar);
      const isDueDay =
        event.remindDaysBefore && event.remindDaysBefore.includes(daysLeft);
      if (!isDueDay) continue;

      // 1. Kiểm tra cấu hình thông báo cá nhân hóa của người dùng (userSettings)
      const userSetting = this.userSettings.get(event.userId);

      // Nếu người dùng đã tắt thông báo cho mốc ngày tương ứng -> bỏ qua
      if (daysLeft === 7 && userSetting?.remindEvent7Days === false) continue;
      if (daysLeft === 3 && userSetting?.remindEvent3Days === false) continue;
      if (daysLeft === 1 && userSetting?.remindEvent1Day === false) continue;
      if (daysLeft === 0 && userSetting?.remindEventSameDay === false) continue;

      // Kiểm tra: nếu sự kiện được tạo HÔM NAY sau giờ hẹn remindTime
      // (ví dụ: tạo lúc 17:15 hôm nay với remindTime = '08:00'),
      // thì mốc nhắc nhở của hôm nay đã trôi qua trước khi tạo sự kiện -> KHÔNG gửi bù cho mốc quá khứ!
      const eventCreatedAt = new Date(event.createdAt);
      const isCreatedToday = event.createdAt.startsWith(todaySolarStr);
      const eventCreatedMinutes =
        eventCreatedAt.getHours() * 60 + eventCreatedAt.getMinutes();
      const [rHour, rMin] = event.remindTime.split(':').map(Number);
      const remindMinutes = (rHour ?? 8) * 60 + (rMin ?? 0);

      const isCreatedAfterRemindTimeToday =
        isCreatedToday && eventCreatedMinutes > remindMinutes;

      if (isCreatedAfterRemindTimeToday) {
        continue;
      }

      const targetEmail =
        event.userEmail ?? this.resolveUserEmail(event.userId);
      const notifTitle =
        daysLeft === 0
          ? `Đúng ngày hôm nay: ${event.title} (${event.recipientNameSnapshot})`
          : `Còn ${daysLeft} ngày: ${event.title} (${event.recipientNameSnapshot})`;

      const channels =
        event.notifyChannels && event.notifyChannels.length > 0
          ? event.notifyChannels
          : ['WEB_PUSH', 'EMAIL'];

      // Lọc kênh theo cấu hình bật/tắt của user
      const enabledChannels = channels.filter((ch) => {
        if (ch === 'EMAIL') return userSetting?.channelEmail !== false;
        if (ch === 'WEB_PUSH') return userSetting?.channelWebPush !== false;
        return true;
      });

      const actionUrl = `/trang-chu?recipientId=${event.recipientId}`;
      const defaultProducts = [
        { id: 101, name: 'Khăn lụa tơ tằm Bảo Lộc', price: 890000 },
        { id: 102, name: 'Bộ quà Trà Thảo Mộc Thượng Hạng', price: 650000 },
      ];

      // Tôn trọng cấu hình gợi ý quà tặng: nếu user tắt thì không kèm quà
      const includeGifts = userSetting?.giftRecommendations ?? true;
      const suggestedProducts = includeGifts ? defaultProducts : [];
      const milestoneInfo = this.computeEventMilestones(event);

      // Tính thời điểm gửi dự kiến ISO cho mốc hôm nay
      const scheduledDate = new Date(
        `${todaySolarStr}T${event.remindTime}:00+07:00`,
      );
      const scheduledAt = !Number.isNaN(scheduledDate.getTime())
        ? scheduledDate.toISOString()
        : `${todaySolarStr}T${event.remindTime}:00.000Z`;

      // 2. Nếu chưa đến giờ hẹn (currentTimeStr < event.remindTime): tạo bản ghi PENDING nếu chưa có
      if (currentTimeStr < event.remindTime) {
        for (const ch of enabledChannels) {
          const hasRecord = this.notificationLogs.some(
            (l) =>
              l.eventId === event.id &&
              l.channel === ch &&
              l.createdAt.startsWith(todaySolarStr),
          );
          if (!hasRecord) {
            const pendingLog: NotificationRecord = {
              id: this.notificationLogs.length + 1,
              userId: event.userId,
              eventId: event.id,
              targetEmail,
              title: notifTitle,
              body: `Lịch nhắc đã lên lịch và sẽ tự động gửi qua ${ch === 'WEB_PUSH' ? 'Web Push' : 'Email'} lúc ${event.remindTime} hôm nay.`,
              category: 'REMINDER',
              iconType: 'GIGI_REMINDER',
              actionUrl,
              actionLabel: 'Xem gợi ý',
              isMandatory: false,
              suggestedProducts,
              sendStatus: 'PENDING',
              channel: ch,
              retryCount: 0,
              isRead: false,
              scheduledAt,
              eventDate: milestoneInfo.eventDate,
              remindMilestones: milestoneInfo.remindMilestones,
              remindersRemaining: milestoneInfo.remindersRemaining,
              totalReminders: milestoneInfo.totalReminders,
              nextReminderAt: milestoneInfo.nextReminderAt,
              createdAt: `${todaySolarStr}T00:00:00.000Z`,
            };
            this.notificationLogs.unshift(pendingLog);
          }
        }
        continue;
      }

      // 3. Nếu đã ĐẾN hoặc QUA giờ hẹn (currentTimeStr >= event.remindTime):
      // Chỉ gửi và tạo duy nhất 1 lần mỗi ngày cho từng kênh (chống trùng lặp tuyệt đối)
      for (const ch of enabledChannels) {
        // Kiểm tra xem kênh này đã gửi cho sự kiện hôm nay chưa
        const hasSentToday = this.notificationLogs.some(
          (l) =>
            l.eventId === event.id &&
            l.channel === ch &&
            (l.sendStatus === 'SENT' ||
              l.sendStatus === 'SENT_WITH_FALLBACK' ||
              l.sendStatus === 'FAILED') &&
            (l.createdAt.startsWith(todaySolarStr) ||
              (l.scheduledAt && l.scheduledAt.startsWith(todaySolarStr))),
        );
        if (hasSentToday) {
          continue;
        }

        const existingRecord = this.notificationLogs.find(
          (l) =>
            l.eventId === event.id &&
            l.channel === ch &&
            l.sendStatus === 'PENDING',
        );

        let channelStatus: 'SENT' | 'SENT_WITH_FALLBACK' | 'FAILED' = 'SENT';
        let lastError: string | null = null;
        const notifBody = `Đến giờ hẹn ${event.remindTime}! GiGi nhắc bạn chuẩn bị quà tặng và gửi lời chúc ý nghĩa cho ${event.recipientNameSnapshot}.`;

        if (ch === 'EMAIL') {
          const emailRes = await this.dispatchEmail({
            to: targetEmail,
            subject: `[GiftMatch Nhắc hẹn] ${notifTitle}`,
            html: generateReminderEmailHtml({
              recipientName: event.recipientNameSnapshot,
              eventTitle: event.title,
              daysLeft,
              eventDate: event.nextOccurrenceSolar,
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

        if (existingRecord && existingRecord.sendStatus === 'PENDING') {
          existingRecord.sendStatus = channelStatus;
          existingRecord.lastError = lastError;
          existingRecord.body = notifBody;
          existingRecord.suggestedProducts = suggestedProducts;
          existingRecord.scheduledAt = scheduledAt;
          existingRecord.eventDate = milestoneInfo.eventDate;
          existingRecord.remindMilestones = milestoneInfo.remindMilestones;
          existingRecord.remindersRemaining = milestoneInfo.remindersRemaining;
          existingRecord.totalReminders = milestoneInfo.totalReminders;
          existingRecord.nextReminderAt = milestoneInfo.nextReminderAt;
          existingRecord.createdAt = new Date().toISOString();
        } else {
          const newRecord: NotificationRecord = {
            id: this.notificationLogs.length + 1,
            userId: event.userId,
            eventId: event.id,
            targetEmail,
            title: notifTitle,
            body: notifBody,
            category: 'REMINDER',
            iconType: 'GIGI_REMINDER',
            actionUrl,
            actionLabel: 'Xem gợi ý',
            isMandatory: false,
            suggestedProducts,
            sendStatus: channelStatus,
            channel: ch,
            retryCount: 0,
            lastError,
            isRead: false,
            scheduledAt,
            eventDate: milestoneInfo.eventDate,
            remindMilestones: milestoneInfo.remindMilestones,
            remindersRemaining: milestoneInfo.remindersRemaining,
            totalReminders: milestoneInfo.totalReminders,
            nextReminderAt: milestoneInfo.nextReminderAt,
            createdAt: new Date().toISOString(),
          };
          this.notificationLogs.unshift(newRecord);
        }
      }

      // 4. TẠO THÔNG BÁO IN-APP CHO NGƯỜI DÙNG ĐÚNG VÀO GIỜ HẸN (VÀ DUY NHẤT 1 LẦN)
      // Chỉ tạo khi currentTimeStr >= event.remindTime VÀ userSetting?.channelInApp !== false
      if (
        currentTimeStr >= event.remindTime &&
        userSetting?.channelInApp !== false
      ) {
        const existingInApp = this.notificationLogs.find(
          (l) =>
            l.eventId === event.id &&
            l.channel === 'IN_APP' &&
            (l.createdAt.startsWith(todaySolarStr) ||
              (l.scheduledAt && l.scheduledAt.startsWith(todaySolarStr))),
        );
        if (!existingInApp) {
          const inAppLog: NotificationRecord = {
            id: this.notificationLogs.length + 1,
            userId: event.userId,
            eventId: event.id,
            targetEmail,
            title: notifTitle,
            body: `Đến giờ hẹn ${event.remindTime}! GiGi nhắc bạn chuẩn bị quà tặng và gửi lời chúc ý nghĩa cho ${event.recipientNameSnapshot}.`,
            category: 'REMINDER',
            iconType: 'GIGI_REMINDER',
            actionUrl,
            actionLabel: 'Xem gợi ý',
            isMandatory: false,
            suggestedProducts,
            sendStatus: 'SENT',
            channel: 'IN_APP',
            retryCount: 0,
            isRead: false,
            scheduledAt,
            eventDate: milestoneInfo.eventDate,
            remindMilestones: milestoneInfo.remindMilestones,
            remindersRemaining: milestoneInfo.remindersRemaining,
            totalReminders: milestoneInfo.totalReminders,
            nextReminderAt: milestoneInfo.nextReminderAt,
            createdAt: new Date().toISOString(),
          };
          this.notificationLogs.unshift(inAppLog);
        }
      }
    }
  }

  /**
   * Hàm phụ trợ tính số ngày còn lại đến sự kiện
   */
  private computeDaysRemaining(dateSolarStr: string): number {
    const today = new Date();
    const todayMidnight = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const [y, m, d] = dateSolarStr.split('-').map(Number);
    const targetMidnight = new Date(y, m - 1, d);
    return Math.ceil(
      (targetMidnight.getTime() - todayMidnight.getTime()) /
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
      id: this.events.length + 1,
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
        id: this.notificationLogs.length + 1,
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
        createdAt: new Date().toISOString(),
      };
      this.notificationLogs.unshift(logRecord);
      createdRecords.push(logRecord);
    }

    // Dù người dùng chọn kênh Email hay Web Push hay cả hai, luôn luôn tạo thông báo IN-APP trong danh sách thông báo của người dùng
    const milestoneInfo = this.computeEventMilestones(event);
    const inAppRecord: NotificationRecord = {
      id: this.notificationLogs.length + 1,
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
      createdAt: new Date().toISOString(),
    };
    this.notificationLogs.unshift(inAppRecord);
    createdRecords.push(inAppRecord);

    return createdRecords[0] ?? { success: true };
  }

  @Get('notifications')
  @ApiOperation({
    summary:
      'M06: Danh sách thông báo theo bộ lọc danh mục (Tất cả, Nhắc quà, Coin, Hệ thống) và trạng thái đọc',
  })
  listNotifications(@Query() query: QueryNotificationDto) {
    const uid = query.userId ? Number(query.userId) : 5;
    // Chỉ lấy thông báo hiển thị cho người dùng (IN_APP) đã gửi thành công (SENT), không trả về PENDING hoặc log lỗi kỹ thuật Email/Web Push
    const userInAppNotifications = this.notificationLogs.filter(
      (n) =>
        n.userId === uid && n.channel === 'IN_APP' && n.sendStatus === 'SENT',
    );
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
      if (n.eventId) {
        const ev = this.events.find((e) => e.id === n.eventId);
        if (ev) {
          const info = this.computeEventMilestones(ev);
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
      return n;
    });

    // Sắp xếp mới nhất lên đầu (createdAt desc)
    list.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
        b.id - a.id,
    );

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
      id: this.notificationLogs.length + 1,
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
      const isDue = event.remindDaysBefore.includes(daysLeft) || body?.forceAll;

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
          id: this.notificationLogs.length + 1,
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
