import type { ConfigService } from '@nestjs/config';
import type { DataSource, Repository } from 'typeorm';
import type { ReminderConfig } from '../config/reminder-config.type';
import { ReminderStore } from '../core/reminder-store.service';
import type {
  AdminBroadcastEntity,
  NotificationDeliveryKeyEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  RecipientEventEntity,
  UserNotificationSettingEntity,
} from './entities';
import { PostgresReminderPersistence } from './postgres-reminder-persistence.service';
import { eventToEntity } from './reminder-entity.mapper';
import { REMINDER_SCHEMA_STATEMENTS } from './reminder-schema.sql';

interface FakeRepo {
  count: jest.Mock<Promise<number>, []>;
  find: jest.Mock<Promise<unknown[]>, [unknown?]>;
  upsert: jest.Mock<Promise<unknown>, [Array<{ id?: number }>, unknown]>;
  delete: jest.Mock<Promise<unknown>, [unknown]>;
  createQueryBuilder: jest.Mock;
  inserted: unknown[];
}

function fakeRepo(rows: unknown[] = []): FakeRepo {
  const repo: FakeRepo = {
    count: jest.fn<Promise<number>, []>(() => Promise.resolve(rows.length)),
    find: jest.fn<Promise<unknown[]>, [unknown?]>(() => Promise.resolve(rows)),
    upsert: jest.fn<Promise<unknown>, [Array<{ id?: number }>, unknown]>(() =>
      Promise.resolve({}),
    ),
    delete: jest.fn<Promise<unknown>, [unknown]>(() => Promise.resolve({})),
    createQueryBuilder: jest.fn(),
    inserted: [],
  };
  const qb = {
    insert: () => qb,
    values: (values: unknown[]) => {
      repo.inserted.push(...values);
      return qb;
    },
    orIgnore: () => qb,
    execute: () => Promise.resolve({}),
  };
  repo.createQueryBuilder.mockReturnValue(qb);
  return repo;
}

function configWith(
  seedDemoData: boolean,
): ConfigService<ReminderConfig, true> {
  return {
    get: () => ({ seedDemoData }),
  } as unknown as ConfigService<ReminderConfig, true>;
}

describe('PostgresReminderPersistence (ghi phần thay đổi xuống reminder_db)', () => {
  let store: ReminderStore;
  let repos: Record<
    'event' | 'log' | 'push' | 'setting' | 'broadcast' | 'key',
    FakeRepo
  >;
  let query: jest.Mock;

  const build = () =>
    new PostgresReminderPersistence(
      store,
      configWith(true),
      { query } as unknown as DataSource,
      repos.event as unknown as Repository<RecipientEventEntity>,
      repos.log as unknown as Repository<NotificationLogEntity>,
      repos.push as unknown as Repository<PushSubscriptionEntity>,
      repos.setting as unknown as Repository<UserNotificationSettingEntity>,
      repos.broadcast as unknown as Repository<AdminBroadcastEntity>,
      repos.key as unknown as Repository<NotificationDeliveryKeyEntity>,
    );

  beforeEach(() => {
    store = new ReminderStore(configWith(true));
    query = jest.fn(() => Promise.resolve([]));
    repos = {
      event: fakeRepo(),
      log: fakeRepo(),
      push: fakeRepo(),
      setting: fakeRepo(),
      broadcast: fakeRepo(),
      key: fakeRepo(),
    };
  });

  it('should create the schema and write demo data when reminder_db is empty', async () => {
    const persistence = build();
    await persistence.onModuleInit();

    expect(query).toHaveBeenCalledTimes(REMINDER_SCHEMA_STATEMENTS.length);
    expect(persistence.status().hydratedFrom).toBe('seed');
    const writtenEvents = repos.event.upsert.mock.calls.flatMap(
      ([rows]) => rows,
    );
    expect(writtenEvents).toHaveLength(store.events.length);
    const writtenLogs = repos.log.upsert.mock.calls.flatMap(([rows]) => rows);
    expect(writtenLogs).toHaveLength(store.notificationLogs.length);
  });

  it('should write nothing when nothing changed since the last flush', async () => {
    const persistence = build();
    await persistence.onModuleInit();
    jest.clearAllMocks();

    await persistence.flush('test');

    expect(repos.event.upsert).not.toHaveBeenCalled();
    expect(repos.log.upsert).not.toHaveBeenCalled();
    expect(persistence.status().lastFlushWrites).toBe(0);
  });

  it('should upsert only changed rows and delete removed rows', async () => {
    const persistence = build();
    await persistence.onModuleInit();
    jest.clearAllMocks();

    store.events[0].title = 'Đã đổi tên';
    const removed = store.events.splice(1, 1)[0];
    store.deliveredKeys.add('event:1:2026-10-03:3:EMAIL');
    await persistence.flush('test');

    const upserted = repos.event.upsert.mock.calls.flatMap(([rows]) => rows);
    expect(upserted).toHaveLength(1);
    expect(upserted[0].id).toBe(store.events[0].id);
    expect(repos.event.delete).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(repos.event.delete.mock.calls[0][0])).toContain(
      String(removed.id),
    );
    expect(repos.key.inserted).toEqual([{ key: 'event:1:2026-10-03:3:EMAIL' }]);
  });

  it('should fall back to row-by-row writes so one bad row does not block the batch', async () => {
    const persistence = build();
    await persistence.onModuleInit();
    jest.clearAllMocks();

    const badId = store.events[0].id;
    store.events[0].title = 'Dòng lỗi';
    store.events[1].title = 'Dòng hợp lệ';
    repos.event.upsert.mockImplementation((rows) =>
      rows.some((r) => r.id === badId)
        ? Promise.reject(new Error('value too long'))
        : Promise.resolve({}),
    );

    await persistence.flush('test');
    expect(persistence.status().pendingFailures).toBe(1);
    expect(persistence.status().lastError).toContain('value too long');

    // Lần flush sau chỉ thử lại đúng dòng lỗi
    repos.event.upsert.mockClear();
    repos.event.upsert.mockResolvedValue({});
    await persistence.flush('retry');
    const retried = repos.event.upsert.mock.calls.flatMap(([rows]) => rows);
    expect(retried.map((r) => r.id)).toEqual([badId]);
    expect(persistence.status().pendingFailures).toBe(0);
  });

  it('should load existing rows from reminder_db instead of demo data', async () => {
    const saved = { ...store.events[0], title: 'Từ database' };
    repos.event = fakeRepo([eventToEntity(saved)]);
    const persistence = build();
    await persistence.onModuleInit();

    expect(persistence.status().hydratedFrom).toBe('database');
    expect(store.events).toHaveLength(1);
    expect(store.events[0].title).toBe('Từ database');

    await persistence.flush('test');
    expect(repos.event.upsert).not.toHaveBeenCalled();
  });

  it('should report a failed flush without throwing so requests keep working', async () => {
    const persistence = build();
    await persistence.onModuleInit();
    repos.log.delete.mockRejectedValue(new Error('connection lost'));
    store.removeLogs(() => true);

    await expect(persistence.flush('test')).resolves.toBeUndefined();
    expect(persistence.status().lastError).toContain('connection lost');
  });

  it('should keep booting when a DDL statement fails (no DDL permission)', async () => {
    query.mockImplementation((sql: string) =>
      sql.startsWith('ALTER TABLE push_subscription ALTER COLUMN')
        ? Promise.reject(new Error('must be owner of table push_subscription'))
        : Promise.resolve([]),
    );
    const persistence = build();

    await expect(persistence.onModuleInit()).resolves.toBeUndefined();
    expect(persistence.isReady()).toBe(true);
  });

  it('should start in limited mode without demo data when loading reminder_db fails', async () => {
    repos.event.count.mockRejectedValue(
      new Error(
        'column UserNotificationSettingEntity.checkin_changed_at does not exist',
      ),
    );
    const persistence = build();

    await expect(persistence.onModuleInit()).resolves.toBeUndefined();
    expect(persistence.isReady()).toBe(false);
    expect(persistence.status().lastError).toContain('checkin_changed_at');
    // Không giữ dữ liệu demo (tránh gửi nhắc giả cho user thật) và không ghi gì xuống DB
    expect(store.events).toHaveLength(0);
    await persistence.flush('test');
    expect(repos.event.upsert).not.toHaveBeenCalled();
    expect(repos.log.delete).not.toHaveBeenCalled();
  });

  it('should leave limited mode once reminder_db can be loaded again', async () => {
    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000_000);
    const saved = { ...store.events[0], title: 'Từ database' };
    repos.event = fakeRepo([eventToEntity(saved)]);
    repos.event.count.mockRejectedValueOnce(new Error('connection lost'));
    const persistence = build();
    await persistence.onModuleInit();
    expect(persistence.isReady()).toBe(false);

    // Chưa đủ 30s → chưa thử lại
    await persistence.flush('early');
    expect(persistence.isReady()).toBe(false);

    nowSpy.mockReturnValue(1_000_000 + 31_000);
    await persistence.flush('later');
    expect(persistence.isReady()).toBe(true);
    expect(store.events.map((e) => e.title)).toEqual(['Từ database']);
    nowSpy.mockRestore();
  });
});
