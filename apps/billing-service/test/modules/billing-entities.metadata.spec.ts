import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DataSource, EntityMetadata } from 'typeorm';
import { ColumnMetadata } from 'typeorm/metadata/ColumnMetadata';
import { BILLING_ENTITY_GLOB } from '../../src/database/typeorm-config.service';
import { BILLING_ENTITIES } from '../../src/modules/billing-entities';
import {
  PaymentTransactionEntity,
  SubscriptionPlanEntity,
  UserSubscriptionEntity,
} from '../../src/modules/subscription/entities';
import {
  CoinLedgerEntity,
  LuckySpinRewardEntity,
  toLedgerIdContract,
  UserWalletEntity,
} from '../../src/modules/wallet/entities';

/** DDL gốc (READ ONLY) — nguồn sự thật cho mapping entity. */
const DDL_PATH = resolve(
  __dirname,
  '../../../../docker/postgres/init-multi-db.sql',
);

interface DdlColumn {
  name: string;
  type: string;
  length?: string;
  precision?: number;
  scale?: number;
  nullable: boolean;
  hasDefault: boolean;
  primary: boolean;
  generated: boolean;
  unique: boolean;
  check: boolean;
  references?: { table: string; column: string; onDelete: string };
}

interface DdlTable {
  name: string;
  columns: DdlColumn[];
  compositeUniques: Array<{ name: string; columns: string[] }>;
}

const SQL_TYPE_MAP: Record<string, string> = {
  SERIAL: 'integer',
  INT: 'integer',
  BIGSERIAL: 'bigint',
  SMALLINT: 'smallint',
  BOOLEAN: 'boolean',
  DATE: 'date',
  TEXT: 'text',
  JSONB: 'jsonb',
  TIMESTAMPTZ: 'timestamp with time zone',
  UUID: 'uuid',
  VARCHAR: 'character varying',
  NUMERIC: 'numeric',
};

const COLUMN_PATTERN =
  /^(\w+)\s+(SERIAL|BIGSERIAL|UUID|INT|SMALLINT|BOOLEAN|DATE|TEXT|JSONB|TIMESTAMPTZ|VARCHAR\((\d+)\)|NUMERIC\((\d+),(\d+)\))(.*)$/;

function parseBillingDdl(): DdlTable[] {
  const sql = readFileSync(DDL_PATH, 'utf8').replace(/\r\n/g, '\n');
  const section = sql.split('\\connect billing_db')[1];
  if (!section) {
    throw new Error('Không tìm thấy section billing_db trong DDL');
  }
  const tables: DdlTable[] = [];
  const tablePattern = /CREATE TABLE IF NOT EXISTS (\w+) \(\n([\s\S]*?)\n\);/g;
  let match: RegExpExecArray | null;
  while ((match = tablePattern.exec(section)) !== null) {
    const table: DdlTable = {
      name: match[1],
      columns: [],
      compositeUniques: [],
    };
    for (const rawLine of match[2].split('\n')) {
      const line = rawLine.trim().replace(/,$/, '');
      if (!line) {
        continue;
      }
      const constraint = /^CONSTRAINT (\w+) UNIQUE \(([^)]+)\)$/.exec(line);
      if (constraint) {
        table.compositeUniques.push({
          name: constraint[1],
          columns: constraint[2].split(',').map((c) => c.trim()),
        });
        continue;
      }
      const col = COLUMN_PATTERN.exec(line);
      if (!col) {
        throw new Error(`Không parse được dòng DDL: ${line}`);
      }
      const baseType = col[2].replace(/\(.*$/, '');
      const rest = col[6];
      const ref =
        /REFERENCES (\w+)\((\w+)\)(?: ON DELETE (SET NULL|CASCADE))?/.exec(
          rest,
        );
      const primary = /PRIMARY KEY/.test(rest);
      const generated =
        baseType === 'SERIAL' ||
        baseType === 'BIGSERIAL' ||
        /DEFAULT uuid_generate_v4\(\)/.test(rest);
      table.columns.push({
        name: col[1],
        type: SQL_TYPE_MAP[baseType],
        length: col[3],
        precision: col[4] ? Number(col[4]) : undefined,
        scale: col[5] ? Number(col[5]) : undefined,
        nullable: !/NOT NULL/.test(rest) && !primary,
        hasDefault: /DEFAULT/.test(rest) || generated,
        primary,
        generated,
        unique: /\bUNIQUE\b/.test(rest),
        check: /CHECK \(/.test(rest),
        references: ref
          ? { table: ref[1], column: ref[2], onDelete: ref[3] ?? 'NO ACTION' }
          : undefined,
      });
    }
    tables.push(table);
  }
  return tables;
}

async function buildMetadataDataSource(): Promise<DataSource> {
  const dataSource = new DataSource({
    type: 'postgres',
    entities: [...BILLING_ENTITIES],
    synchronize: false,
  });
  // Dựng metadata mà KHÔNG kết nối DB.
  await (
    dataSource as unknown as { buildMetadatas(): Promise<void> }
  ).buildMetadatas();
  return dataSource;
}

function uniqueColumns(metadata: EntityMetadata): ColumnMetadata[] {
  const seen = new Map<string, ColumnMetadata>();
  for (const column of metadata.columns) {
    if (!seen.has(column.databaseName)) {
      seen.set(column.databaseName, column);
    }
  }
  return [...seen.values()];
}

describe('Billing entities ↔ DDL billing_db', () => {
  let dataSource: DataSource;
  let ddl: DdlTable[];

  beforeAll(async () => {
    dataSource = await buildMetadataDataSource();
    ddl = parseBillingDdl();
  });

  it('should register exactly the 9 billing_db tables', () => {
    const ddlNames = ddl.map((t) => t.name).sort();
    const entityNames = dataSource.entityMetadatas
      .map((m) => m.tableName)
      .sort();

    expect(ddlNames).toHaveLength(9);
    expect(entityNames).toEqual(ddlNames);
  });

  it('should map DDL columns and constraints', () => {
    for (const table of ddl) {
      const metadata = dataSource.entityMetadatas.find(
        (m) => m.tableName === table.name,
      );
      expect(metadata).toBeDefined();
      if (!metadata) {
        continue;
      }
      const columns = uniqueColumns(metadata);

      // Không thiếu, không bịa cột.
      expect(columns.map((c) => c.databaseName).sort()).toEqual(
        table.columns.map((c) => c.name).sort(),
      );

      for (const ddlColumn of table.columns) {
        const column = columns.find((c) => c.databaseName === ddlColumn.name);
        if (!column) {
          throw new Error(`${table.name}.${ddlColumn.name} thiếu trong entity`);
        }
        const where = `${table.name}.${ddlColumn.name}`;
        expect({
          where,
          type: dataSource.driver.normalizeType(column),
        }).toEqual({ where, type: ddlColumn.type });
        expect({ where, nullable: column.isNullable }).toEqual({
          where,
          nullable: ddlColumn.nullable,
        });
        expect({ where, primary: column.isPrimary }).toEqual({
          where,
          primary: ddlColumn.primary,
        });
        expect({ where, generated: column.isGenerated }).toEqual({
          where,
          generated: ddlColumn.generated,
        });
        const hasDefault =
          column.default !== undefined ||
          column.isGenerated ||
          column.isCreateDate ||
          column.isUpdateDate;
        expect({ where, hasDefault }).toEqual({
          where,
          hasDefault: ddlColumn.hasDefault,
        });
        if (ddlColumn.length) {
          expect({ where, length: column.length }).toEqual({
            where,
            length: ddlColumn.length,
          });
        }
        if (ddlColumn.precision !== undefined) {
          expect({
            where,
            precision: column.precision,
            scale: column.scale,
          }).toEqual({
            where,
            precision: ddlColumn.precision,
            scale: ddlColumn.scale,
          });
        }
        if (ddlColumn.primary) {
          expect(column.primaryKeyConstraintName).toBe(`${table.name}_pkey`);
        }
      }

      // UNIQUE: inline (<table>_<col>_key) + CONSTRAINT đặt tên.
      const expectedUniques = [
        ...table.columns
          .filter((c) => c.unique)
          .map((c) => ({
            name: `${table.name}_${c.name}_key`,
            columns: [c.name],
          })),
        ...table.compositeUniques,
      ].sort((a, b) => a.name.localeCompare(b.name));
      const actualUniques = metadata.uniques
        .map((u) => ({
          name: u.name,
          columns: u.columns.map((c) => c.databaseName),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      expect({ table: table.name, uniques: actualUniques }).toEqual({
        table: table.name,
        uniques: expectedUniques,
      });

      // CHECK: chỉ những cột có CHECK trong DDL.
      expect({
        table: table.name,
        checks: metadata.checks.map((c) => c.name).sort(),
      }).toEqual({
        table: table.name,
        checks: table.columns
          .filter((c) => c.check)
          .map((c) => `${table.name}_${c.name}_check`)
          .sort(),
      });

      // FK: chỉ trong billing_db, đúng ON DELETE.
      const expectedFks = table.columns
        .filter((c) => c.references)
        .map((c) => ({
          name: `${table.name}_${c.name}_fkey`,
          column: c.name,
          refTable: c.references?.table,
          refColumn: c.references?.column,
          onDelete: c.references?.onDelete,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const actualFks = metadata.foreignKeys
        .map((fk) => ({
          name: fk.name,
          column: fk.columnNames[0],
          refTable: fk.referencedEntityMetadata.tableName,
          refColumn: fk.referencedColumnNames[0],
          onDelete: fk.onDelete ?? 'NO ACTION',
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      expect({ table: table.name, fks: actualFks }).toEqual({
        table: table.name,
        fks: expectedFks,
      });

      // DDL không khai báo index phụ -> entity cũng không.
      expect({ table: table.name, indices: metadata.indices.length }).toEqual({
        table: table.name,
        indices: 0,
      });
    }
  });

  it('should keep external references (user/product) as scalar columns without cross-DB FK', () => {
    const subscription = dataSource.getMetadata(UserSubscriptionEntity);
    const payment = dataSource.getMetadata(PaymentTransactionEntity);
    const billingTables = new Set(
      dataSource.entityMetadatas.map((m) => m.tableName),
    );

    for (const metadata of dataSource.entityMetadatas) {
      for (const fk of metadata.foreignKeys) {
        expect(billingTables.has(fk.referencedEntityMetadata.tableName)).toBe(
          true,
        );
      }
    }
    expect(
      subscription.foreignKeys.some((fk) => fk.columnNames.includes('user_id')),
    ).toBe(false);
    expect(
      payment.foreignKeys.some((fk) => fk.columnNames.includes('user_id')),
    ).toBe(false);
  });

  it('should default a new wallet to 0 Coin as in the DDL', () => {
    const wallet = dataSource.getMetadata(UserWalletEntity);
    const coinBalance = wallet.findColumnWithDatabaseName('coin_balance');
    const streak = wallet.findColumnWithDatabaseName('current_streak');

    expect(coinBalance?.default).toBe(0);
    expect(streak?.default).toBe(0);
  });

  it('should be discoverable by the TypeORM entity glob', () => {
    expect(BILLING_ENTITY_GLOB).toContain('*.entity{.ts,.js}');
  });
});

describe('Billing entity numeric transformers', () => {
  let dataSource: DataSource;

  beforeAll(async () => {
    dataSource = await buildMetadataDataSource();
  });

  function transformerOf(
    entity: Parameters<DataSource['getMetadata']>[0],
    column: string,
  ) {
    const meta = dataSource
      .getMetadata(entity)
      .findColumnWithDatabaseName(column);
    const transformer = meta?.transformer;
    if (!transformer || Array.isArray(transformer)) {
      throw new Error(`Cột ${column} thiếu transformer đơn`);
    }
    return transformer;
  }

  it('should transform numeric safely for VND NUMERIC(12,0) columns', () => {
    const price = transformerOf(SubscriptionPlanEntity, 'price');
    const amount = transformerOf(PaymentTransactionEntity, 'amount');
    const amountPaid = transformerOf(PaymentTransactionEntity, 'amount_paid');

    expect(price.from('49000')).toBe(49000);
    expect(price.from('399000')).toBe(399000);
    expect(amount.from('999999999999')).toBe(999999999999);
    expect(amountPaid.from('0')).toBe(0);
    expect(price.to(49000)).toBe('49000');
    expect(() => amount.to(1.5)).toThrow(RangeError);
  });

  it('should keep BIGSERIAL ledger ids exact and refuse lossy ledgerId contract', () => {
    const id = transformerOf(CoinLedgerEntity, 'id');

    expect(id.from('42')).toBe(42);
    expect(id.from('9223372036854775807')).toBe('9223372036854775807');
    expect(toLedgerIdContract(42)).toBe(42);
    expect(() => toLedgerIdContract('9223372036854775807')).toThrow(RangeError);
  });

  it('should keep probability_weight NUMERIC(5,2) without float drift', () => {
    const weight = transformerOf(LuckySpinRewardEntity, 'probability_weight');

    expect(weight.from('45.00')).toBe(45);
    expect(weight.from('12.50')).toBe('12.50');
    expect(weight.to('12.50')).toBe('12.50');
  });
});
