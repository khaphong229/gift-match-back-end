import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CHECKIN_HISTORY_DAYS,
  HOLIDAY_HISTORY_DAYS,
} from '../../common/constants/reminder.constants';
import { errorMessage } from '../../common/utils/type-guards.util';
import {
  addDaysToDateStr,
  getVnDateStr,
} from '../../common/utils/vn-time.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { ReminderStore } from '../../core/reminder-store.service';
import { ReminderPersistence } from '../../database/reminder-persistence';
import { AdminBroadcastService } from '../admin/admin-broadcast.service';
import { CheckinReminderService } from '../checkin/checkin-reminder.service';
import { EventReminderService } from '../events/event-reminder.service';
import { EventScheduleService } from '../events/event-schedule.service';
import { HolidayReminderService } from '../holidays/holiday-reminder.service';
import { UserDirectoryService } from '../integrations/user-directory.service';

/**
 * Bộ quét nền (M06 Background Worker) — mỗi REMINDER_CRON_INTERVAL_MS (mặc định 15s):
 * 1. Đồng bộ danh bạ người dùng (SVC-1)
 * 2. Gửi nhắc sự kiện đến mốc → nhắc ngày lễ → tạo lịch PENDING cho mốc kế tiếp
 * 3. Nhắc điểm danh hằng ngày (SVC-5)
 * 4. Gửi các broadcast Admin đã đến giờ
 * 5. Dọn lịch sử quá hạn → ghi thay đổi xuống reminder_db
 */
@Injectable()
export class ReminderSchedulerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger('ReminderScheduler');
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;

  constructor(
    private readonly configService: ConfigService<ReminderConfig, true>,
    private readonly store: ReminderStore,
    private readonly persistence: ReminderPersistence,
    private readonly userDirectory: UserDirectoryService,
    private readonly eventReminder: EventReminderService,
    private readonly schedule: EventScheduleService,
    private readonly holidays: HolidayReminderService,
    private readonly checkin: CheckinReminderService,
    private readonly broadcasts: AdminBroadcastService,
  ) {}

  onApplicationBootstrap(): void {
    const { cronEnabled, cronIntervalMs } = this.configService.get('app', {
      infer: true,
    });
    if (!cronEnabled) {
      this.logger.log('Bộ quét nền đang TẮT (REMINDER_CRON_ENABLED=false)');
      return;
    }
    this.logger.log(`Khởi động bộ quét nền, chu kỳ ${cronIntervalMs}ms`);
    void this.tick();
    this.timer = setInterval(() => void this.tick(), cronIntervalMs);
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Một nhịp quét; bỏ qua nếu nhịp trước chưa xong (gửi hàng loạt có thể lâu hơn 1 chu kỳ) */
  async tick(): Promise<void> {
    if (this.isRunning) return;
    this.isRunning = true;
    try {
      // DB chưa nạp được: không gửi gì (khóa chống trùng chưa có → dễ gửi trùng cho user thật).
      // flush() ở finally sẽ tự thử nạp lại.
      if (!this.persistence.isReady()) return;
      await this.userDirectory.refresh();
      await this.runScheduledReminderScan();
      await this.checkin.runDailyCheckinReminder();
      await this.broadcasts.runDueBroadcasts();
      this.pruneHistory();
    } catch (error: unknown) {
      this.logger.error(`[Cron] Lỗi khi quét nhắc hẹn: ${errorMessage(error)}`);
    } finally {
      this.isRunning = false;
      await this.persistence.flush('cron');
    }
  }

  /** Gửi nhắc sự kiện + ngày lễ đến hạn, sau đó đồng bộ lại lịch PENDING */
  async runScheduledReminderScan(): Promise<void> {
    // Chuẩn hóa PENDING quá hạn thành MISSED trước khi dispatch để không gửi bù.
    this.schedule.ensureUpcomingPendingLogs();
    await this.eventReminder.scanDueEvents();
    await this.holidays.runNationalHolidayReminders();
    this.schedule.ensureUpcomingPendingLogs();
  }

  /** Lịch sử gửi hàng loạt: điểm danh giữ 3 ngày, ngày lễ giữ 1 năm */
  pruneHistory(): void {
    const todayVn = getVnDateStr();
    const oldestCheckin = addDaysToDateStr(
      todayVn,
      -(CHECKIN_HISTORY_DAYS - 1),
    );
    const oldestHoliday = addDaysToDateStr(todayVn, -HOLIDAY_HISTORY_DAYS);
    this.store.removeLogs((log) => {
      if (!log.occurrenceDate) return false;
      if (log.campaign === 'DAILY_CHECKIN')
        return log.occurrenceDate < oldestCheckin;
      if (log.campaign === 'NATIONAL_HOLIDAY') {
        return log.occurrenceDate < oldestHoliday;
      }
      return false;
    });
    for (const date of this.store.checkinSkippedByDate.keys()) {
      if (date < oldestCheckin) this.store.checkinSkippedByDate.delete(date);
    }
  }
}
