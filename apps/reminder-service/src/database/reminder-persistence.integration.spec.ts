import type { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { buildReminderDatabaseConfig } from '../config/reminder.config';
import type { ReminderConfig } from '../config/reminder-config.type';
import { ReminderStore } from '../core/reminder-store.service';
import {
  AdminBroadcastEntity,
  NotificationDeliveryKeyEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  RecipientEventEntity,
  REMINDER_ENTITIES,
  UserNotificationSettingEntity,
} from './entities';
import { PostgresReminderPersistence } from './postgres-reminder-persistence.service';

/**
 * Integration test trên PostgreSQL thật với DATABASE TẠM (reminder_it_<timestamp>),
 * không chạm vào reminder_db. Chỉ chạy khi REMINDER_DB_INTEGRATION_TEST=true (CI bật sẵn).
 */
const runDbTest = process.env.REMINDER_DB_INTEGRATION_TEST === 'true';
const describeDb = runDbTest ? describe : describe.skip;

jest.setTimeout(60000);

const config = {
  get: () => ({ seedDemoData: true }),
} as unknown as ConfigService<ReminderConfig, true>;

describeDb('Reminder persistence on PostgreSQL (integration)', () => {
  const db = buildReminderDatabaseConfig(process.env);
  const testDbName = `reminder_it_${Date.now()}`;
  let adminDs: DataSource;
  let testDs: DataSource;

  const connect = (database: string) =>
    new DataSource({
      type: 'postgres',
      host: db.host,
      port: db.port,
      username: db.username,
      password: db.password,
      database,
      entities: REMINDER_ENTITIES,
      synchronize: false,
    });

  const persistenceFor = (store: ReminderStore) =>
    new PostgresReminderPersistence(
      store,
      config,
      testDs,
      testDs.getRepository(RecipientEventEntity),
      testDs.getRepository(NotificationLogEntity),
      testDs.getRepository(PushSubscriptionEntity),
      testDs.getRepository(UserNotificationSettingEntity),
      testDs.getRepository(AdminBroadcastEntity),
      testDs.getRepository(NotificationDeliveryKeyEntity),
    );

  beforeAll(async () => {
    adminDs = connect('postgres');
    await adminDs.initialize();
    await adminDs.query(`CREATE DATABASE "${testDbName}"`);
    testDs = connect(testDbName);
    await testDs.initialize();
  });

  afterAll(async () => {
    if (testDs?.isInitialized) await testDs.destroy();
    if (adminDs?.isInitialized) {
      await adminDs.query(
        `DROP DATABASE IF EXISTS "${testDbName}" WITH (FORCE)`,
      );
      await adminDs.destroy();
    }
  });

  it('should create schema idempotently and persist demo data on first boot', async () => {
    const store = new ReminderStore(config);
    const persistence = persistenceFor(store);
    await persistence.onModuleInit();
    // Chạy DDL lần 2 (giống khởi động lại service) không được lỗi
    await persistenceFor(new ReminderStore(config)).onModuleInit();

    expect(persistence.status().hydratedFrom).toBe('seed');
    expect(await testDs.getRepository(RecipientEventEntity).count()).toBe(
      store.events.length,
    );
    expect(await testDs.getRepository(NotificationLogEntity).count()).toBe(
      store.notificationLogs.length,
    );
  });

  it('should keep changes after a restart (update, delete, settings, idempotency keys)', async () => {
    const store = new ReminderStore(config);
    const persistence = persistenceFor(store);
    await persistence.onModuleInit();
    expect(persistence.status().hydratedFrom).toBe('database');

    store.events[0].title = 'Đổi tên sau khi khởi động lại';
    const removedId = store.events.splice(1, 1)[0].id;
    store.userSettings.set(77, {
      ...store.userSettings.get(1)!,
      dailyCheckinRemindTime: '22:30',
    });
    store.deliveredKeys.add('it:key:1');
    await persistence.flush('integration');
    expect(persistence.status().pendingFailures).toBe(0);

    const restarted = new ReminderStore(config);
    await persistenceFor(restarted).onModuleInit();
    expect(
      restarted.events.find((e) => e.id === store.events[0].id)?.title,
    ).toBe('Đổi tên sau khi khởi động lại');
    expect(restarted.events.some((e) => e.id === removedId)).toBe(false);
    expect(restarted.userSettings.get(77)?.dailyCheckinRemindTime).toBe(
      '22:30',
    );
    expect(restarted.deliveredKeys.has('it:key:1')).toBe(true);
    // Log đã gửi của sự kiện bị xóa vẫn còn (ON DELETE SET NULL)
    expect(
      restarted.notificationLogs.every((l) => l.eventId !== removedId),
    ).toBe(true);
  });

  it('should allow multiple event titles for one recipient and date', async () => {
    const repo = testDs.getRepository(RecipientEventEntity);
    const [first] = await repo.find({ order: { id: 'ASC' }, take: 1 });
    await expect(
      repo.insert({ ...first, id: 9001, title: 'Sự kiện thứ hai' }),
    ).resolves.toBeDefined();

    await repo.insert({
      ...first,
      id: 9002,
      recipientId: 0,
      title: 'Người nhận mới A',
    });
    await repo.insert({
      ...first,
      id: 9003,
      recipientId: 0,
      title: 'Người nhận mới B',
    });
    expect(await repo.countBy({ recipientId: 0 })).toBeGreaterThanOrEqual(2);
  });
});
