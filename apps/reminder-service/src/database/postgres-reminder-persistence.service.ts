import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import type {
  AdminBroadcastRecord,
  NotificationRecord,
  PushSubscriptionRecord,
  ReminderEventRecord,
} from '../common/types/reminder.types';
import { errorMessage } from '../common/utils/type-guards.util';
import type { ReminderConfig } from '../config/reminder-config.type';
import { ReminderStore } from '../core/reminder-store.service';
import {
  AdminBroadcastEntity,
  NotificationDeliveryKeyEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  RecipientEventEntity,
  UserNotificationSettingEntity,
} from './entities';
import {
  broadcastFromEntity,
  broadcastToEntity,
  eventFromEntity,
  eventToEntity,
  logFromEntity,
  logToEntity,
  pushFromEntity,
  pushToEntity,
  SettingRow,
  settingFromEntity,
  settingToEntity,
} from './reminder-entity.mapper';
import { PersistenceStatus, ReminderPersistence } from './reminder-persistence';
import { REMINDER_SCHEMA_STATEMENTS } from './reminder-schema.sql';

const CHUNK_SIZE = 200;
/** Khoảng cách giữa 2 lần thử nạp lại dữ liệu khi khởi động không nạp được */
const HYDRATE_RETRY_MS = 30_000;

/**
 * Theo dõi bản ghi nào đã khớp với DB bằng "dấu vân tay" JSON.
 * Mỗi lần flush chỉ ghi bản ghi có dấu vân tay khác (thêm mới / bị sửa) và xóa bản ghi đã biến mất
 * → không cần sửa từng chỗ thay đổi dữ liệu trong service nghiệp vụ.
 */
class SnapshotTracker<R, K extends string | number> {
  private readonly persisted = new Map<K, string>();

  constructor(private readonly keyOf: (record: R) => K) {}

  markPersisted(records: Iterable<R>): void {
    this.persisted.clear();
    for (const r of records)
      this.persisted.set(this.keyOf(r), JSON.stringify(r));
  }

  diff(records: Iterable<R>) {
    const seen = new Set<K>();
    const changed: Array<{ key: K; record: R; hash: string }> = [];
    for (const record of records) {
      const key = this.keyOf(record);
      seen.add(key);
      const hash = JSON.stringify(record);
      if (this.persisted.get(key) !== hash) changed.push({ key, record, hash });
    }
    const removed = [...this.persisted.keys()].filter((k) => !seen.has(k));
    return { changed, removed };
  }

  commit(key: K, hash: string): void {
    this.persisted.set(key, hash);
  }

  forget(key: K): void {
    this.persisted.delete(key);
  }
}

/**
 * Lưu trữ bền vững vào reminder_db (Postgres) theo mô hình write-behind:
 * 1. Khởi động: tạo/nâng cấp schema (idempotent) → nạp toàn bộ dữ liệu vào ReminderStore
 *    (DB trống → ghi dữ liệu demo xuống).
 * 2. Sau mỗi request và mỗi nhịp cron: ghi phần khác biệt (upsert + delete) theo lô 200 dòng.
 * 3. DB lỗi tạm thời: service vẫn chạy bằng dữ liệu trong RAM, lần flush sau tự thử lại
 *    (lỗi 1 dòng không chặn cả lô — tự tách ra ghi từng dòng).
 */
@Injectable()
export class PostgresReminderPersistence
  extends ReminderPersistence
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger('ReminderPersistence');
  private chain: Promise<void> = Promise.resolve();
  private readonly reportedFailures = new Set<string>();
  private readonly state: PersistenceStatus = {
    mode: 'postgres',
    ready: false,
    hydratedFrom: 'empty',
    lastFlushAt: null,
    lastFlushDurationMs: null,
    lastFlushWrites: 0,
    pendingFailures: 0,
    lastError: null,
  };

  private readonly events = new SnapshotTracker<ReminderEventRecord, number>(
    (r) => r.id,
  );
  private readonly logs = new SnapshotTracker<NotificationRecord, number>(
    (r) => r.id,
  );
  private readonly pushes = new SnapshotTracker<PushSubscriptionRecord, number>(
    (r) => r.id,
  );
  private readonly settings = new SnapshotTracker<SettingRow, number>(
    (r) => r.userId,
  );
  private readonly broadcasts = new SnapshotTracker<
    AdminBroadcastRecord,
    string
  >((r) => r.id);
  private readonly persistedDeliveryKeys = new Set<string>();
  private lastHydrateAttemptAt = 0;

  constructor(
    private readonly store: ReminderStore,
    private readonly configService: ConfigService<ReminderConfig, true>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(RecipientEventEntity)
    private readonly eventRepo: Repository<RecipientEventEntity>,
    @InjectRepository(NotificationLogEntity)
    private readonly logRepo: Repository<NotificationLogEntity>,
    @InjectRepository(PushSubscriptionEntity)
    private readonly pushRepo: Repository<PushSubscriptionEntity>,
    @InjectRepository(UserNotificationSettingEntity)
    private readonly settingRepo: Repository<UserNotificationSettingEntity>,
    @InjectRepository(AdminBroadcastEntity)
    private readonly broadcastRepo: Repository<AdminBroadcastEntity>,
    @InjectRepository(NotificationDeliveryKeyEntity)
    private readonly deliveryKeyRepo: Repository<NotificationDeliveryKeyEntity>,
  ) {
    super();
  }

  /**
   * Không bao giờ ném lỗi ra ngoài: lỗi DB lúc khởi động không được làm sập cả service
   * (gateway sẽ trả 503 cho mọi API reminder). Lỗi được ghi log + hiện ở GET /health.
   */
  async onModuleInit(): Promise<void> {
    await this.ensureSchema();
    await this.tryHydrate('startup');
  }

  isReady(): boolean {
    return this.state.ready;
  }

  async onApplicationShutdown(): Promise<void> {
    await this.flush('shutdown');
  }

  flush(reason: string): Promise<void> {
    const run = this.chain.then(() => this.doFlush(reason));
    this.chain = run.catch(() => undefined);
    return run;
  }

  async ping(): Promise<boolean> {
    try {
      await this.dataSource.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  status(): PersistenceStatus {
    return { ...this.state };
  }

  /**
   * Chạy DDL idempotent — DB tạo từ phiên bản cũ cũng tự được bổ sung cột/bảng mới.
   * Từng lệnh lỗi riêng (vd. tài khoản DB không có quyền DDL) chỉ ghi cảnh báo, không chặn khởi động.
   */
  private async ensureSchema(): Promise<void> {
    let failed = 0;
    for (const statement of REMINDER_SCHEMA_STATEMENTS) {
      try {
        await this.dataSource.query(statement);
      } catch (error: unknown) {
        failed += 1;
        this.logger.warn(
          `Bỏ qua 1 lệnh DDL reminder_db: ${errorMessage(error)} :: ${statement.replace(/\s+/g, ' ').slice(0, 120)}`,
        );
      }
    }
    const total = REMINDER_SCHEMA_STATEMENTS.length;
    if (failed === 0) {
      this.logger.log(
        `Schema reminder_db sẵn sàng (${total} lệnh DDL idempotent)`,
      );
    } else {
      this.logger.warn(
        `Schema reminder_db: ${failed}/${total} lệnh DDL lỗi (xem cảnh báo phía trên)`,
      );
    }
  }

  /**
   * Nạp dữ liệu; lỗi → chế độ giới hạn: xóa dữ liệu trong RAM (không dùng dữ liệu demo cho user thật),
   * không ghi DB, bộ quét tạm dừng gửi. flush() sau đó tự thử nạp lại mỗi HYDRATE_RETRY_MS.
   */
  private async tryHydrate(reason: string): Promise<boolean> {
    this.lastHydrateAttemptAt = Date.now();
    try {
      await this.hydrate();
      this.state.ready = true;
      return true;
    } catch (error: unknown) {
      this.state.ready = false;
      this.state.hydratedFrom = 'empty';
      this.state.lastError = `hydrate: ${errorMessage(error)}`;
      this.store.replaceAll({
        events: [],
        notificationLogs: [],
        pushSubscriptions: [],
        userSettings: new Map(),
        broadcastScheduleChangedAt: new Map(),
        adminBroadcasts: new Map(),
        deliveredKeys: new Set(),
      });
      this.logger.error(
        `[${reason}] Không nạp được dữ liệu từ reminder_db → chạy chế độ giới hạn (không ghi DB, tạm dừng gửi theo lịch, thử lại sau ${HYDRATE_RETRY_MS / 1000}s): ${this.state.lastError}`,
      );
      return false;
    }
  }

  /** Nạp dữ liệu từ reminder_db; DB trống → giữ dữ liệu demo (nếu bật) và ghi xuống */
  private async hydrate(): Promise<void> {
    const [eventCount, logCount] = await Promise.all([
      this.eventRepo.count(),
      this.logRepo.count(),
    ]);

    if (eventCount === 0 && logCount === 0) {
      const { seedDemoData } = this.configService.get('app', { infer: true });
      this.state.hydratedFrom = seedDemoData ? 'seed' : 'empty';
      this.logger.log(
        `reminder_db đang trống → ${seedDemoData ? 'ghi dữ liệu demo xuống DB' : 'bắt đầu với dữ liệu rỗng'}`,
      );
      // Gọi thẳng doFlush (không qua hàng đợi flush) vì hydrate có thể chạy bên trong doFlush khi thử lại
      this.state.ready = true;
      await this.doFlush('initial-seed');
      return;
    }

    const [events, logs, pushes, settings, broadcasts, deliveryKeys] =
      await Promise.all([
        this.eventRepo.find({ order: { id: 'ASC' } }),
        this.logRepo.find({ order: { id: 'DESC' } }),
        this.pushRepo.find({ order: { id: 'ASC' } }),
        this.settingRepo.find(),
        this.broadcastRepo.find(),
        this.deliveryKeyRepo.find({ select: { key: true } }),
      ]);
    const settingRows = settings.map(settingFromEntity);

    this.store.replaceAll({
      events: events.map(eventFromEntity),
      notificationLogs: logs.map(logFromEntity),
      pushSubscriptions: pushes.map(pushFromEntity),
      userSettings: new Map(settingRows.map((r) => [r.userId, r.settings])),
      broadcastScheduleChangedAt: new Map(
        settingRows.map((r) => [r.userId, r.changedAt]),
      ),
      adminBroadcasts: new Map(
        broadcasts.map(broadcastFromEntity).map((b) => [b.id, b]),
      ),
      deliveredKeys: new Set(deliveryKeys.map((k) => k.key)),
    });

    this.events.markPersisted(this.store.events);
    this.logs.markPersisted(this.store.notificationLogs);
    this.pushes.markPersisted(this.store.pushSubscriptions);
    this.settings.markPersisted(this.currentSettingRows());
    this.broadcasts.markPersisted(this.store.adminBroadcasts.values());
    for (const key of this.store.deliveredKeys)
      this.persistedDeliveryKeys.add(key);

    this.state.hydratedFrom = 'database';
    this.logger.log(
      `Đã nạp từ reminder_db: ${events.length} sự kiện, ${logs.length} nhật ký, ${pushes.length} thiết bị push, ${settings.length} cấu hình, ${broadcasts.length} broadcast, ${deliveryKeys.length} khóa idempotency`,
    );
  }

  private currentSettingRows(): SettingRow[] {
    return [...this.store.userSettings.entries()].map(([userId, values]) => ({
      userId,
      settings: values,
      changedAt: this.store.broadcastScheduleChangedAt.get(userId) ?? {},
    }));
  }

  private async doFlush(reason: string): Promise<void> {
    if (!this.state.ready) {
      // Chưa nạp được DB: tuyệt đối không ghi (tránh ghi đè/xóa dữ liệu thật bằng RAM rỗng)
      if (Date.now() - this.lastHydrateAttemptAt < HYDRATE_RETRY_MS) return;
      if (await this.tryHydrate(`retry:${reason}`)) {
        this.logger.log(
          'Đã nạp lại reminder_db thành công, thoát chế độ giới hạn',
        );
      }
      return;
    }
    const startedAt = Date.now();
    let writes = 0;
    let failures = 0;
    try {
      // Thứ tự ghi tôn trọng FK nội bộ: recipient_event trước notification_log
      const eventDiff = this.events.diff(this.store.events);
      const pushDiff = this.pushes.diff(this.store.pushSubscriptions);
      const settingDiff = this.settings.diff(this.currentSettingRows());
      const broadcastDiff = this.broadcasts.diff(
        this.store.adminBroadcasts.values(),
      );
      const logDiff = this.logs.diff(this.store.notificationLogs);

      const upserts: Array<Promise<{ writes: number; failures: number }>> = [];
      const e = await this.writeChanged(
        'recipient_event',
        this.events,
        eventDiff.changed,
        (rows) => this.eventRepo.upsert(rows.map(eventToEntity), ['id']),
      );
      upserts.push(
        this.writeChanged(
          'push_subscription',
          this.pushes,
          pushDiff.changed,
          (rows) => this.pushRepo.upsert(rows.map(pushToEntity), ['id']),
        ),
        this.writeChanged(
          'user_notification_setting',
          this.settings,
          settingDiff.changed,
          (rows) =>
            this.settingRepo.upsert(rows.map(settingToEntity), ['userId']),
        ),
        this.writeChanged(
          'admin_broadcast',
          this.broadcasts,
          broadcastDiff.changed,
          (rows) =>
            this.broadcastRepo.upsert(rows.map(broadcastToEntity), ['id']),
        ),
        this.writeChanged(
          'notification_log',
          this.logs,
          logDiff.changed,
          (rows) => this.logRepo.upsert(rows.map(logToEntity), ['id']),
        ),
      );
      const results = [e, ...(await Promise.all(upserts))];

      const newKeys = [...this.store.deliveredKeys].filter(
        (k) => !this.persistedDeliveryKeys.has(k),
      );
      for (let i = 0; i < newKeys.length; i += CHUNK_SIZE) {
        const chunk = newKeys.slice(i, i + CHUNK_SIZE);
        await this.deliveryKeyRepo
          .createQueryBuilder()
          .insert()
          .values(chunk.map((key) => ({ key })))
          .orIgnore()
          .execute();
        for (const key of chunk) this.persistedDeliveryKeys.add(key);
        writes += chunk.length;
      }

      // Xóa: notification_log trước recipient_event
      results.push(
        await this.deleteRemoved(this.logs, logDiff.removed, (ids) =>
          this.logRepo.delete({ id: In(ids) }),
        ),
        await this.deleteRemoved(this.pushes, pushDiff.removed, (ids) =>
          this.pushRepo.delete({ id: In(ids) }),
        ),
        await this.deleteRemoved(this.settings, settingDiff.removed, (ids) =>
          this.settingRepo.delete({ userId: In(ids) }),
        ),
        await this.deleteRemoved(
          this.broadcasts,
          broadcastDiff.removed,
          (ids) => this.broadcastRepo.delete({ id: In(ids) }),
        ),
        await this.deleteRemoved(this.events, eventDiff.removed, (ids) =>
          this.eventRepo.delete({ id: In(ids) }),
        ),
      );

      for (const r of results) {
        writes += r.writes;
        failures += r.failures;
      }
      this.state.lastError = failures > 0 ? this.state.lastError : null;
    } catch (error: unknown) {
      failures += 1;
      this.state.lastError = errorMessage(error);
      this.logger.error(
        `[Flush:${reason}] Không ghi được xuống reminder_db, sẽ thử lại ở lần sau: ${this.state.lastError}`,
      );
    }

    this.state.pendingFailures = failures;
    this.state.lastFlushWrites = writes;
    this.state.lastFlushAt = new Date().toISOString();
    this.state.lastFlushDurationMs = Date.now() - startedAt;
    if (writes > 0) {
      this.logger.debug(
        `[Flush:${reason}] ${writes} dòng · ${this.state.lastFlushDurationMs}ms`,
      );
    }
  }

  /** Upsert theo lô; lô lỗi → tách ghi từng dòng để 1 dòng hỏng không chặn các dòng khác */
  private async writeChanged<R, K extends string | number>(
    table: string,
    tracker: SnapshotTracker<R, K>,
    changed: Array<{ key: K; record: R; hash: string }>,
    write: (records: R[]) => Promise<unknown>,
  ): Promise<{ writes: number; failures: number }> {
    let writes = 0;
    let failures = 0;
    for (let i = 0; i < changed.length; i += CHUNK_SIZE) {
      const chunk = changed.slice(i, i + CHUNK_SIZE);
      try {
        await write(chunk.map((c) => c.record));
        for (const c of chunk) tracker.commit(c.key, c.hash);
        writes += chunk.length;
        continue;
      } catch {
        // rơi xuống ghi từng dòng
      }
      for (const c of chunk) {
        const failureKey = `${table}:${c.key}`;
        try {
          await write([c.record]);
          tracker.commit(c.key, c.hash);
          this.reportedFailures.delete(failureKey);
          writes += 1;
        } catch (error: unknown) {
          failures += 1;
          this.state.lastError = `${table}#${c.key}: ${errorMessage(error)}`;
          if (!this.reportedFailures.has(failureKey)) {
            this.reportedFailures.add(failureKey);
            this.logger.error(
              `[Flush] Ghi ${table}#${c.key} thất bại: ${errorMessage(error)}`,
            );
          }
        }
      }
    }
    return { writes, failures };
  }

  private async deleteRemoved<K extends string | number>(
    tracker: SnapshotTracker<unknown, K>,
    removed: K[],
    remove: (keys: K[]) => Promise<unknown>,
  ): Promise<{ writes: number; failures: number }> {
    for (let i = 0; i < removed.length; i += CHUNK_SIZE) {
      const chunk = removed.slice(i, i + CHUNK_SIZE);
      await remove(chunk);
      for (const key of chunk) tracker.forget(key);
    }
    return { writes: removed.length, failures: 0 };
  }
}
