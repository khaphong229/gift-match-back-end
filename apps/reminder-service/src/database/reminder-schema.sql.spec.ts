import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { REMINDER_ENTITIES } from './entities';
import { REMINDER_SCHEMA_STATEMENTS } from './reminder-schema.sql';

const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('reminder_db schema (DDL)', () => {
  it('should keep docker/postgres/init-multi-db.sql in sync with REMINDER_SCHEMA_STATEMENTS', () => {
    const initSql = readFileSync(
      resolve(__dirname, '../../../../docker/postgres/init-multi-db.sql'),
      'utf8',
    );
    const section = normalize(
      initSql
        .split('\\connect reminder_db')[1]
        .split('\\connect billing_db')[0],
    );
    for (const statement of REMINDER_SCHEMA_STATEMENTS) {
      expect(section).toContain(normalize(statement));
    }
  });

  it('should only use IF NOT EXISTS / IF EXISTS statements so boot-time DDL is idempotent', () => {
    for (const statement of REMINDER_SCHEMA_STATEMENTS) {
      const s = normalize(statement);
      const idempotent =
        /IF NOT EXISTS|IF EXISTS/.test(s) ||
        /^ALTER TABLE \w+ ALTER COLUMN \w+ TYPE/.test(s);
      expect(idempotent).toBe(true);
    }
  });

  it('should create a table for every TypeORM entity and never reference another database', () => {
    const ddl = REMINDER_SCHEMA_STATEMENTS.join('\n');
    expect(REMINDER_ENTITIES).toHaveLength(6);
    for (const table of [
      'recipient_event',
      'notification_log',
      'push_subscription',
      'user_notification_setting',
      'admin_broadcast',
      'notification_delivery_key',
    ]) {
      expect(ddl).toContain(`CREATE TABLE IF NOT EXISTS ${table}`);
    }
    // Khóa ngoại duy nhất là nội bộ reminder_db
    const references = ddl.match(/REFERENCES \w+/g) ?? [];
    expect(references).toEqual(['REFERENCES recipient_event']);
  });
});
