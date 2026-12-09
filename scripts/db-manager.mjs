#!/usr/bin/env node
/**
 * GiftMatch 5-Database Manager (Pure Node.js + `pg`, không cần cài `psql.exe` hay `pg_dump.exe`!).
 *
 * Hoạt động đồng nhất trên Windows PowerShell, macOS, Linux, chạy trực tiếp trên VPS hoặc qua SSH Tunnel (`npm run tunnel:db`).
 *
 * Lệnh hỗ trợ:
 *   npm run db:sync-env                       # Tự động đồng bộ DATABASE_USERNAME, DATABASE_PASSWORD, AUTH_JWT_SECRET từ VPS về .env local
 *   npm run db:bootstrap                      # Tạo 5 DB, chạy DDL + Migrations + toàn bộ sản phẩm thật + 77 ngân hàng VietQR + đối soát
 *   npm run db:seed-catalog                   # Nạp bổ sung an toàn (idempotent) sản phẩm đã crawl & tag mới vào riêng catalog_db
 *   npm run db:verify                         # Kiểm tra sức khỏe & thống kê bản ghi thật trên toàn bộ 5 DB
 *   npm run db:backup [-- --out path.json]    # Xuất toàn bộ 5 DB ra 1 file snapshot dự phòng (lưu Server / USB)
 *   npm run db:restore [-- --in path.json]    # Khôi phục trọn vẹn cả 5 DB từ file snapshot trong vài giây
 */

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const BACKEND_ROOT = resolve(__dirname, '..');

const ALL_DATABASES = [
  'user_db',
  'catalog_db',
  'matching_db',
  'reminder_db',
  'billing_db',
];

function parseEnvValue(rawVal) {
  const trimmed = rawVal.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  const commentIdx = trimmed.indexOf(' #');
  return commentIdx >= 0 ? trimmed.slice(0, commentIdx).trim() : trimmed;
}

function loadDotEnv() {
  const envPath = resolve(BACKEND_ROOT, '.env');
  if (!existsSync(envPath)) return;
  const preExistingKeys = new Set(Object.keys(process.env));
  const content = readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const eqIndex = line.indexOf('=');
    const key = line.slice(0, eqIndex).trim();
    const val = parseEnvValue(line.slice(eqIndex + 1));
    if (key && !preExistingKeys.has(key)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function getConnectionConfig(database) {
  const sslEnabled = process.env.DATABASE_SSL_ENABLED === 'true';
  const rejectUnauthorized = process.env.DATABASE_REJECT_UNAUTHORIZED === 'true';
  return {
    host: process.env.DATABASE_HOST ?? 'localhost',
    port: process.env.DATABASE_PORT
      ? parseInt(process.env.DATABASE_PORT, 10)
      : 5432,
    user: process.env.DATABASE_USERNAME ?? 'postgres',
    password: process.env.DATABASE_PASSWORD ?? 'secret',
    database,
    connectionTimeoutMillis: 10000,
    ssl: sslEnabled ? { rejectUnauthorized } : false,
  };
}

async function withDbClient(database, fn) {
  const client = new Client(getConnectionConfig(database));
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

function splitSqlByConnect(filePath, defaultDb = 'postgres') {
  const raw = readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
  const sections = [];
  let currentDb = defaultDb;
  let buffer = [];

  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    const connectMatch = trimmed.match(/^\\connect\s+([a-zA-Z0-9_]+)/i);
    if (connectMatch) {
      if (buffer.length > 0) {
        sections.push({ db: currentDb, sql: buffer.join('\n').trim() });
        buffer = [];
      }
      currentDb = connectMatch[1];
      continue;
    }
    // Bỏ qua các dòng meta-command chỉ dành riêng cho psql (\gexec)
    if (trimmed.includes('\\gexec')) {
      continue;
    }
    buffer.push(line);
  }

  if (buffer.length > 0) {
    sections.push({ db: currentDb, sql: buffer.join('\n').trim() });
  }

  return sections.filter((s) => s.sql.length > 0);
}

async function executeMultiDbSqlFile(relativePath) {
  const absPath = resolve(BACKEND_ROOT, relativePath);
  if (!existsSync(absPath)) {
    console.warn(`  [SKIP] Không tìm thấy file: ${relativePath}`);
    return;
  }
  const sections = splitSqlByConnect(absPath);
  for (const section of sections) {
    if (section.db === 'postgres') {
      continue;
    }
    console.log(`  -> Thực thi ${relativePath} trên [${section.db}]...`);
    await withDbClient(section.db, async (client) => {
      await client.query(section.sql);
    });
  }
}

function runTypeOrmMigration(dataSourceRelPath, label) {
  console.log(`  -> Chạy TypeORM Migrations [${label}]...`);
  const result = spawnSync(
    process.execPath,
    [
      '-r',
      'ts-node/register',
      '-r',
      'tsconfig-paths/register',
      './node_modules/typeorm/cli.js',
      `--dataSource=${dataSourceRelPath}`,
      'migration:run',
    ],
    {
      cwd: BACKEND_ROOT,
      stdio: 'inherit',
      env: process.env,
    },
  );
  if (result.error) {
    throw new Error(`Migration [${label}] không chạy được: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Migration [${label}] thất bại với mã lỗi ${result.status}`);
  }
}

async function ensureAllDatabasesExist() {
  console.log('==> [1/5] Kiểm tra và khởi tạo 5 Databases (Database-per-Service)...');
  await withDbClient('postgres', async (client) => {
    const existingRes = await client.query('SELECT datname FROM pg_database');
    const existing = new Set(existingRes.rows.map((r) => r.datname));
    for (const db of ALL_DATABASES) {
      if (!existing.has(db)) {
        await client.query(`CREATE DATABASE "${db}"`);
        console.log(`  + Đã tạo database mới: ${db}`);
      } else {
        console.log(`  = Database đã tồn tại: ${db}`);
      }
    }
  });
}

async function commandBootstrap() {
  const cfg = getConnectionConfig('postgres');
  console.log(`Kết nối tới PostgreSQL: ${cfg.user}@${cfg.host}:${cfg.port}\n`);

  await ensureAllDatabasesExist();

  console.log('\n==> [2/5] Nạp DDL gốc từ docker/postgres/init-multi-db.sql...');
  await executeMultiDbSqlFile('docker/postgres/init-multi-db.sql');

  console.log('\n==> [3/5] Chạy toàn bộ TypeORM Migrations cho catalog_db và billing_db...');
  runTypeOrmMigration(
    'apps/catalog-service/src/database/data-source.ts',
    'catalog_db (SVC-2)',
  );
  runTypeOrmMigration(
    'apps/billing-service/src/database/data-source.ts',
    'billing_db (SVC-5)',
  );

  console.log('\n==> [4/5] Nạp 100% dữ liệu thật (Shopee 450 + Lazada + VietQR + đối soát)...');
  await executeMultiDbSqlFile('docker/postgres/seed-catalog-450.sql');
  await executeMultiDbSqlFile('docker/postgres/seed-crawled-multiplatform.sql');
  await executeMultiDbSqlFile('docker/postgres/seed-real-data.sql');

  console.log('\n==> [5/5] Xác minh dữ liệu sau khi bootstrap...');
  await commandVerify();
}

async function commandSeedCatalog() {
  const cfg = getConnectionConfig('catalog_db');
  console.log(`Kết nối tới catalog_db: ${cfg.user}@${cfg.host}:${cfg.port}\n`);

  console.log('==> [1/4] Làm mới 110 SP Shopee tuyển chọn & thẻ tag chuẩn CSV v3 (seed-catalog-450.sql)...');
  await executeMultiDbSqlFile('docker/postgres/seed-catalog-450.sql');

  console.log('\n==> [2/4] Làm mới 390 SP đa sàn (Website, Lazada, TikTok) & dọn sạch SP thừa ngoài bộ 500 SP (seed-crawled-multiplatform.sql)...');
  await executeMultiDbSqlFile('docker/postgres/seed-crawled-multiplatform.sql');

  console.log('\n==> [3/4] Đối soát đủ 5 nhóm tag, làm mới Discovery trang chủ & dọn wishlist cũ (seed-real-data.sql)...');
  const realDataPath = resolve(BACKEND_ROOT, 'docker/postgres/seed-real-data.sql');
  if (existsSync(realDataPath)) {
    const sections = splitSqlByConnect(realDataPath).filter(
      (s) => s.db === 'catalog_db' || s.db === 'user_db',
    );
    for (const section of sections) {
      await withDbClient(section.db, async (client) => {
        await client.query(section.sql);
      });
    }
  }

  console.log('\n==> [4/4] Thống kê độ đa dạng catalog_db sau khi nạp:');
  await withDbClient('catalog_db', async (c) => {
    const byMerchant = await c.query(
      "SELECT merchant_source, COUNT(*)::int AS cnt FROM product WHERE deleted_at IS NULL AND status = 'ACTIVE' GROUP BY merchant_source ORDER BY cnt DESC",
    );
    const byPriceTier = await c.query(`
      SELECT tier, COUNT(*)::int AS cnt FROM (
        SELECT CASE
          WHEN price < 50000 THEN '1_under_50k'
          WHEN price <= 100000 THEN '2_50k_100k'
          WHEN price <= 300000 THEN '3_100k_300k'
          WHEN price <= 700000 THEN '4_300k_700k'
          WHEN price <= 1500000 THEN '5_700k_1.5M'
          WHEN price <= 5000000 THEN '6_1.5M_5M'
          ELSE '7_over_5M'
        END AS tier
        FROM product
        WHERE deleted_at IS NULL AND status = 'ACTIVE'
      ) t GROUP BY tier ORDER BY tier
    `);
    const byLocation = await c.query(`
      SELECT t.slug, t.name, COUNT(DISTINCT pt.product_id)::int AS cnt
      FROM tag t
      LEFT JOIN product_tag pt ON pt.tag_id = t.id
      LEFT JOIN product p ON p.id = pt.product_id AND p.deleted_at IS NULL AND p.status = 'ACTIVE'
      WHERE t.category = 'LOCATION' AND t.is_active = true
      GROUP BY t.slug, t.name
      ORDER BY cnt DESC, t.slug ASC
    `);
    const totalRes = await c.query(
      "SELECT COUNT(*)::int AS cnt FROM product WHERE deleted_at IS NULL AND status = 'ACTIVE'",
    );
    console.log(
      JSON.stringify(
        {
          totalActiveProducts: totalRes.rows[0].cnt,
          byMerchant: Object.fromEntries(byMerchant.rows.map((r) => [r.merchant_source, r.cnt])),
          byPriceTier: Object.fromEntries(byPriceTier.rows.map((r) => [r.tier, r.cnt])),
          byLocation: Object.fromEntries(byLocation.rows.map((r) => [r.slug, r.cnt])),
        },
        null,
        2,
      ),
    );
  });
}

async function queryCountIfRelationExists(client, relationName, whereSql = '') {
  const reg = await client.query('SELECT to_regclass($1) IS NOT NULL AS ok', [
    `public.${relationName}`,
  ]);
  if (!reg.rows[0]?.ok) {
    return 0;
  }
  const suffix = whereSql ? ` ${whereSql}` : '';
  const res = await client.query(
    `SELECT COUNT(*)::int AS cnt FROM "${relationName}"${suffix}`,
  );
  return res.rows[0].cnt;
}

async function commandVerify() {
  const summary = {};

  await withDbClient('user_db', async (c) => {
    const users = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM "user" WHERE deleted_at IS NULL',
    );
    const recipients = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM recipient WHERE deleted_at IS NULL',
    );
    const wishlists = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM wishlist_item',
    );
    summary.user_db = {
      users: users.rows[0].cnt,
      recipients: recipients.rows[0].cnt,
      wishlists: wishlists.rows[0].cnt,
    };
  });

  await withDbClient('catalog_db', async (c) => {
    const byMerchant = await c.query(
      "SELECT merchant_source, COUNT(*)::int AS cnt FROM product WHERE deleted_at IS NULL AND status = 'ACTIVE' GROUP BY merchant_source ORDER BY cnt DESC",
    );
    const fakeCheck = await c.query(
      "SELECT COUNT(*)::int AS cnt FROM product WHERE sku IN ('GM-TEA-101','GM-SILK-102','GM-CANDLE-103','GM-PEN-104','GM-SACHET-105') OR affiliate_url LIKE '%giftmatch-%' OR thumbnail_url LIKE '%images.unsplash.com%'",
    );
    const tags = await c.query('SELECT COUNT(*)::int AS cnt FROM tag');
    const meanings = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM gift_meaning',
    );
    const collections = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM discovery_collection',
    );
    const colItems = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM discovery_collection_item',
    );
    summary.catalog_db = {
      activeProductsByMerchant: Object.fromEntries(
        byMerchant.rows.map((r) => [r.merchant_source, r.cnt]),
      ),
      fakePlaceholderProductsRemaining: fakeCheck.rows[0].cnt,
      tags: tags.rows[0].cnt,
      meanings: meanings.rows[0].cnt,
      discoveryCollections: collections.rows[0].cnt,
      discoveryItems: colItems.rows[0].cnt,
    };
  });

  await withDbClient('matching_db', async (c) => {
    const rules = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM matching_rule_config',
    );
    const sessions = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM matching_session',
    );
    summary.matching_db = {
      rules: rules.rows[0].cnt,
      sessions: sessions.rows[0].cnt,
    };
  });

  await withDbClient('reminder_db', async (c) => {
    const events = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM recipient_event',
    );
    const logs = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM notification_log',
    );
    const settingsCount = await queryCountIfRelationExists(
      c,
      'user_notification_setting',
    );
    summary.reminder_db = {
      events: events.rows[0].cnt,
      notificationLogs: logs.rows[0].cnt,
      userSettings: settingsCount,
    };
  });

  await withDbClient('billing_db', async (c) => {
    const plans = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM subscription_plan WHERE is_active = true',
    );
    const wallets = await c.query(
      'SELECT COUNT(*)::int AS cnt FROM user_wallet',
    );
    const ledger = await c.query('SELECT COUNT(*)::int AS cnt FROM coin_ledger');
    const banksCount = await queryCountIfRelationExists(
      c,
      'supported_bank',
      'WHERE deleted_at IS NULL AND enabled = true',
    );
    const unexplainedCount = await queryCountIfRelationExists(
      c,
      'v_billing_wallet_reconciliation',
      'WHERE unexplained_balance <> 0',
    );
    summary.billing_db = {
      activePlans: plans.rows[0].cnt,
      wallets: wallets.rows[0].cnt,
      ledgerEntries: ledger.rows[0].cnt,
      enabledVietQrBanks: banksCount,
      unexplainedWalletBalances: unexplainedCount,
    };
  });

  console.log('\n=== BÁO CÁO XÁC MINH 5 DATABASES GIFTMATCH ===');
  console.log(JSON.stringify(summary, null, 2));
}

async function getTopologicalTables(client) {
  const tablesRes = await client.query(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN (
        'migrations',
        'catalog_migrations',
        'billing_migrations',
        'billing_audit_log',
        'billing_job_execution_log',
        'billing_job_lock',
        'withdrawal_auto_reject_job_lease'
      )
    ORDER BY tablename
  `);
  const tables = tablesRes.rows.map((r) => r.tablename);
  const fkRes = await client.query(`
    SELECT tc.table_name AS child_table, ccu.table_name AS parent_table
    FROM information_schema.table_constraints tc
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name
     AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY'
      AND tc.table_schema = 'public'
  `);

  const deps = new Map(tables.map((t) => [t, new Set()]));
  for (const row of fkRes.rows) {
    if (
      deps.has(row.child_table) &&
      deps.has(row.parent_table) &&
      row.child_table !== row.parent_table
    ) {
      deps.get(row.child_table).add(row.parent_table);
    }
  }

  const ordered = [];
  const visited = new Set();
  const visit = (t) => {
    if (visited.has(t)) return;
    visited.add(t);
    for (const parent of deps.get(t) ?? []) {
      visit(parent);
    }
    ordered.push(t);
  };
  for (const t of tables) visit(t);
  return ordered;
}

async function commandBackup(customOutPath) {
  const backupDir = resolve(BACKEND_ROOT, 'backups');
  mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const targetPath = customOutPath
    ? resolve(process.cwd(), customOutPath)
    : resolve(backupDir, `giftmatch-5db-snapshot-${stamp}.json`);
  const latestPath = resolve(backupDir, 'giftmatch-5db-latest.json');

  const snapshot = {
    version: 1,
    exportedAt: new Date().toISOString(),
    databases: {},
  };

  for (const db of ALL_DATABASES) {
    console.log(`==> Đang backup [${db}]...`);
    await withDbClient(db, async (client) => {
      const orderedTables = await getTopologicalTables(client);
      const dbData = { tables: orderedTables, rows: {}, sequences: {} };

      for (const table of orderedTables) {
        // Loại bỏ cột GENERATED ALWAYS khỏi bản dump để restore không bị lỗi
        const colsRes = await client.query(
          `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER' ORDER BY ordinal_position`,
          [table],
        );
        const cols = colsRes.rows.map((r) => r.column_name);
        if (cols.length === 0) continue;
        const colSql = cols.map((c) => `"${c}"`).join(', ');
        const rowsRes = await client.query(`SELECT ${colSql} FROM "${table}"`);
        dbData.rows[table] = { columns: cols, data: rowsRes.rows };
      }

      const seqRes = await client.query(
        `SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = 'public'`,
      );
      for (const seq of seqRes.rows) {
        if (seq.last_value !== null) {
          dbData.sequences[seq.sequencename] = Number(seq.last_value);
        }
      }

      snapshot.databases[db] = dbData;
    });
  }

  const serialized = JSON.stringify(snapshot, null, 2);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, serialized, 'utf8');
  writeFileSync(latestPath, serialized, 'utf8');
  console.log(`\n==> Đã backup thành công toàn bộ 5 Databases:`);
  console.log(`  - Bản lưu có timestamp: ${targetPath}`);
  console.log(`  - Bản mới nhất:         ${latestPath}`);
  console.log('  (Có thể copy file này ra USB hoặc Server để khôi phục nhanh trước giờ bảo vệ)');
}

async function commandRestore(customInPath) {
  const inputPath = customInPath
    ? resolve(process.cwd(), customInPath)
    : resolve(BACKEND_ROOT, 'backups/giftmatch-5db-latest.json');

  if (!existsSync(inputPath)) {
    throw new Error(`Không tìm thấy file snapshot để restore: ${inputPath}`);
  }

  const snapshot = JSON.parse(readFileSync(inputPath, 'utf8'));
  console.log(
    `==> Đang khôi phục 5 Databases từ snapshot (${snapshot.exportedAt})...`,
  );

  for (const db of ALL_DATABASES) {
    const dbData = snapshot.databases?.[db];
    if (!dbData) continue;
    console.log(`  -> Đang restore [${db}]...`);
    await withDbClient(db, async (client) => {
      await client.query('BEGIN');
      try {
        // Không xóa bảng append-only có trigger (billing_audit_log)
        const truncatable = [...dbData.tables]
          .reverse()
          .filter((t) => t !== 'billing_audit_log');
        if (truncatable.length > 0) {
          await client.query(
            `TRUNCATE TABLE ${truncatable.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`,
          );
        }

        for (const table of dbData.tables) {
          if (table === 'billing_audit_log') continue;
          const entry = dbData.rows?.[table];
          if (!entry || !Array.isArray(entry.data) || entry.data.length === 0) {
            continue;
          }
          const cols = entry.columns;
          const colSql = cols.map((c) => `"${c}"`).join(', ');
          const placeholders = cols.map((_, idx) => `$${idx + 1}`).join(', ');
          const insertSql = `INSERT INTO "${table}" (${colSql}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

          for (const row of entry.data) {
            const values = cols.map((col) => {
              const val = row[col];
              if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
                return JSON.stringify(val);
              }
              return val;
            });
            await client.query(insertSql, values);
          }
        }

        for (const [seqName, lastVal] of Object.entries(
          dbData.sequences ?? {},
        )) {
          await client.query(
            `SELECT setval($1, GREATEST($2::bigint, 1), true)`,
            [`public."${seqName}"`, lastVal],
          );
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    });
  }

  console.log('\n==> Khôi phục toàn bộ 5 Databases thành công!');
  await commandVerify();
}

const SYNCABLE_ENV_KEYS = [
  'DATABASE_USERNAME',
  'DATABASE_PASSWORD',
  'AUTH_JWT_SECRET',
  'AUTH_REFRESH_SECRET',
  'INTERNAL_SERVICE_TOKEN',
  'BILLING_INTERNAL_SERVICE_TOKENS',
  'BILLING_BANK_ACCOUNT_ENCRYPTION_KEY',
  'BILLING_VOUCHER_ENCRYPTION_KEY',
];

function checkLocalPortOccupied(port) {
  return new Promise((resolveCheck) => {
    const tester = net.createServer();
    tester.once('error', (err) => {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err.code === 'EADDRINUSE' || err.code === 'EACCES')
      ) {
        resolveCheck(true);
      } else {
        resolveCheck(false);
      }
    });
    tester.once('listening', () => {
      tester.close(() => resolveCheck(false));
    });
    tester.listen({ port, host: '127.0.0.1', exclusive: true });
  });
}

function formatEnvValue(val) {
  if (/[\s#'"\\]/.test(val)) {
    return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  }
  return val;
}

function upsertEnvFile(envPath, updates) {
  const examplePath = resolve(BACKEND_ROOT, 'env-example-relational');
  if (!existsSync(envPath) && existsSync(examplePath)) {
    copyFileSync(examplePath, envPath);
  }
  const existingContent = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const lineEnding = existingContent.includes('\r\n') ? '\r\n' : '\n';
  const lines = existingContent.length > 0 ? existingContent.split(/\r?\n/) : [];

  const writtenKeys = new Set();
  const nextLines = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) {
      nextLines.push(rawLine);
      continue;
    }
    const eqIndex = trimmed.indexOf('=');
    const key = trimmed.slice(0, eqIndex).trim();
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      if (!writtenKeys.has(key)) {
        nextLines.push(`${key}=${formatEnvValue(updates[key])}`);
        writtenKeys.add(key);
      }
      // Loại bỏ các dòng trùng key phía dưới nếu có
    } else {
      nextLines.push(rawLine);
    }
  }

  for (const [key, val] of Object.entries(updates)) {
    if (!writtenKeys.has(key)) {
      nextLines.push(`${key}=${formatEnvValue(val)}`);
      writtenKeys.add(key);
    }
  }

  writeFileSync(envPath, nextLines.join(lineEnding), 'utf8');
}

function buildRemoteEnvProbeScript() {
  return [
    'emit_kv() {',
    '  prefix="$1"; k="$2"; v="$3"',
    '  if [ -n "$v" ]; then printf "%s:%s=%s\\n" "$prefix" "$k" "$v"; fi',
    '}',
    'read_env_file() {',
    '  f="$1"',
    '  if [ -f "$f" ] && [ -r "$f" ]; then',
    '    while IFS= read -r line || [ -n "$line" ]; do',
    '      case "$line" in ""|\\#*) continue ;; esac',
    '      case "$line" in',
    '        DATABASE_USERNAME=*|DATABASE_PASSWORD=*|POSTGRES_USER=*|POSTGRES_PASSWORD=*|AUTH_JWT_SECRET=*|AUTH_REFRESH_SECRET=*|INTERNAL_SERVICE_TOKEN=*|BILLING_INTERNAL_SERVICE_TOKENS=*|BILLING_BANK_ACCOUNT_ENCRYPTION_KEY=*|BILLING_VOUCHER_ENCRYPTION_KEY=*)',
    '          printf "__GM_FILE_KV__:%s\\n" "$line"',
    '          ;;',
    '      esac',
    '    done < "$f"',
    '  fi',
    '}',
    'for f in /var/www/gift_match/gift-match-back-end/.env "$HOME/gift-match-back-end/.env" /opt/giftmatch/.env; do',
    '  read_env_file "$f"',
    'done',
    'DOCKER_BIN=""',
    'if docker ps >/dev/null 2>&1; then',
    '  DOCKER_BIN="docker"',
    'elif sudo -n docker ps >/dev/null 2>&1; then',
    '  DOCKER_BIN="sudo -n docker"',
    'fi',
    'if [ -n "$DOCKER_BIN" ]; then',
    '  PG_CONTAINERS=$($DOCKER_BIN ps --filter publish=5432 --format "{{.Names}}" 2>/dev/null)',
    '  for cname in $PG_CONTAINERS giftmatch-postgres giftmatch-user-service giftmatch-billing-service; do',
    '    $DOCKER_BIN inspect --format "{{range .Config.Env}}{{println .}}{{end}}" "$cname" 2>/dev/null | while IFS= read -r line; do',
    '      case "$line" in',
    '        POSTGRES_USER=*) emit_kv "__GM_DOCKER_KV__" "DATABASE_USERNAME" "${line#POSTGRES_USER=}" ;;',
    '        POSTGRES_PASSWORD=*) emit_kv "__GM_DOCKER_KV__" "DATABASE_PASSWORD" "${line#POSTGRES_PASSWORD=}" ;;',
    '        DATABASE_USERNAME=*|DATABASE_PASSWORD=*|AUTH_JWT_SECRET=*|AUTH_REFRESH_SECRET=*|INTERNAL_SERVICE_TOKEN=*|BILLING_INTERNAL_SERVICE_TOKENS=*|BILLING_BANK_ACCOUNT_ENCRYPTION_KEY=*|BILLING_VOUCHER_ENCRYPTION_KEY=*)',
    '          printf "__GM_DOCKER_KV__:%s\\n" "$line"',
    '          ;;',
    '      esac',
    '    done',
    '  done',
    'fi',
  ].join('\n');
}

async function commandSyncEnv(dryRun = false) {
  const sshHost = process.env.SSH_TUNNEL_HOST?.trim() || '103.72.97.84';
  const sshPort = process.env.SSH_TUNNEL_PORT?.trim() || '24700';
  const sshUser = process.env.SSH_TUNNEL_USER?.trim() || 'vantu';

  const remoteScript = buildRemoteEnvProbeScript();
  const payloadB64 = Buffer.from(remoteScript, 'utf8').toString('base64');
  const remoteCmd = `echo ${payloadB64} | base64 -d | sh`;
  const sshArgs = [
    '-p',
    sshPort,
    '-o',
    'ConnectTimeout=10',
    `${sshUser}@${sshHost}`,
    remoteCmd,
  ];

  console.log('====================================================================');
  console.log('GiftMatch Sync VPS Env -> Local .env (Option A)');
  console.log(`Server: ssh -p ${sshPort} ${sshUser}@${sshHost} (giftmatch.io.vn)`);
  console.log(`Các biến đồng bộ: ${SYNCABLE_ENV_KEYS.join(', ')}`);
  console.log('====================================================================');

  if (dryRun) {
    console.log(`[DRY-RUN] Lệnh SSH: ssh -p ${sshPort} -o ConnectTimeout=10 ${sshUser}@${sshHost} "echo <base64:${payloadB64.length}B> | base64 -d | sh"`);
    return;
  }

  console.log('Đang kết nối SSH tới VPS để đọc cấu hình DB thật... (Nhập mật khẩu SSH nếu được hỏi)\n');

  const stdoutText = await new Promise((resolveRun, rejectRun) => {
    const child = spawn('ssh', sshArgs, { stdio: ['inherit', 'pipe', 'inherit'] });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (err) => rejectRun(new Error(`Không thể chạy lệnh ssh: ${err.message}`)));
    child.on('close', (code) => {
      if (code !== 0) {
        rejectRun(new Error(`SSH thoát với mã lỗi ${code}. Kiểm tra mật khẩu SSH hoặc quyền truy cập VPS.`));
        return;
      }
      resolveRun(Buffer.concat(chunks).toString('utf8'));
    });
  });

  const fileValues = {};
  const dockerValues = {};

  for (const rawLine of stdoutText.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('__GM_FILE_KV__:')) {
      const kv = line.slice('__GM_FILE_KV__:'.length);
      const eq = kv.indexOf('=');
      if (eq > 0) {
        const key = kv.slice(0, eq).trim();
        const val = parseEnvValue(kv.slice(eq + 1));
        if (val) {
          if (key === 'POSTGRES_USER' && !fileValues.DATABASE_USERNAME) {
            fileValues.DATABASE_USERNAME = val;
          } else if (key === 'POSTGRES_PASSWORD' && !fileValues.DATABASE_PASSWORD) {
            fileValues.DATABASE_PASSWORD = val;
          } else if (SYNCABLE_ENV_KEYS.includes(key)) {
            fileValues[key] = val;
          }
        }
      }
    } else if (line.startsWith('__GM_DOCKER_KV__:')) {
      const kv = line.slice('__GM_DOCKER_KV__:'.length);
      const eq = kv.indexOf('=');
      if (eq > 0) {
        const key = kv.slice(0, eq).trim();
        const val = kv.slice(eq + 1);
        if (val && SYNCABLE_ENV_KEYS.includes(key)) {
          dockerValues[key] = val;
        }
      }
    }
  }

  const synced = { ...fileValues, ...dockerValues };
  const syncedKeys = Object.keys(synced);
  if (syncedKeys.length === 0) {
    throw new Error(
      'Không đọc được biến DB/JWT nào từ VPS (không đọc được /var/www/gift_match/gift-match-back-end/.env và không có quyền docker inspect). Hãy kiểm tra lại quyền user SSH trên VPS.',
    );
  }

  const envPath = resolve(BACKEND_ROOT, '.env');
  const updatesToWrite = {
    DATABASE_HOST: 'localhost',
    DATABASE_PORT: process.env.DATABASE_PORT || '5432',
    ...synced,
  };
  upsertEnvFile(envPath, updatesToWrite);

  for (const [k, v] of Object.entries(updatesToWrite)) {
    process.env[k] = v;
  }

  console.log(`\n✅ Đã đồng bộ cấu hình từ VPS vào ${envPath}:`);
  for (const key of syncedKeys) {
    const isSensitive = /PASSWORD|SECRET|TOKEN|KEY/i.test(key);
    const display = isSensitive
      ? `<đã cập nhật, len=${synced[key].length}>`
      : synced[key];
    console.log(`  - ${key}=${display}`);
  }
  console.log('  - DATABASE_HOST=localhost (giữ nguyên cho SSH Tunnel)');
  console.log(`  - DATABASE_PORT=${updatesToWrite.DATABASE_PORT}`);

  const dbPort = parseInt(updatesToWrite.DATABASE_PORT, 10) || 5432;
  const tunnelOpen = await checkLocalPortOccupied(dbPort);
  if (tunnelOpen) {
    console.log('\n==> Phát hiện SSH Tunnel đang mở trên localhost:' + dbPort + ' — tự động kiểm tra 5 DB ngay...');
    await commandVerify();
  } else {
    console.log('\nBước tiếp theo: Mở SSH Tunnel ở Terminal 1 (`npm run tunnel:db`), rồi chạy `npm run db:verify` ở Terminal 2.');
  }
}

async function main() {
  const args = process.argv.slice(2);
  const subcommand = (args[0] ?? 'verify').toLowerCase();
  const dryRun = args.includes('--dry-run');
  const outIdx = args.indexOf('--out');
  const inIdx = args.indexOf('--in');
  const customOut = outIdx >= 0 ? args[outIdx + 1] : undefined;
  const customIn = inIdx >= 0 ? args[inIdx + 1] : undefined;

  if (subcommand === 'sync-env') {
    await commandSyncEnv(dryRun);
  } else if (subcommand === 'bootstrap') {
    await commandBootstrap();
  } else if (subcommand === 'seed-catalog') {
    await commandSeedCatalog();
  } else if (subcommand === 'verify') {
    await commandVerify();
  } else if (subcommand === 'backup') {
    await commandBackup(customOut);
  } else if (subcommand === 'restore') {
    await commandRestore(customIn);
  } else {
    console.error(
      `Lệnh không hợp lệ: "${subcommand}". Dùng: sync-env | bootstrap | seed-catalog | verify | backup | restore`,
    );
    process.exit(1);
  }
}

function formatDbErrorMessage(err) {
  if (err && typeof err === 'object' && Array.isArray(err.errors) && err.errors.length > 0) {
    const inner = err.errors
      .map((e) => (e instanceof Error ? e.message || e.code : String(e)))
      .filter(Boolean)
      .join('; ');
    return inner || err.code || 'ECONNREFUSED';
  }
  if (err instanceof Error) {
    return err.message || err.code || err.name;
  }
  return String(err);
}

main().catch((err) => {
  const msg = formatDbErrorMessage(err);
  console.error('\n[LỖI DB MANAGER]:', msg);
  if (/ECONNREFUSED|connect/i.test(msg)) {
    const activeHost = process.env.DATABASE_HOST ?? 'localhost';
    const activePort = process.env.DATABASE_PORT ?? '5432';
    console.error(
      `\nKhông kết nối được PostgreSQL tại ${activeHost}:${activePort}.`,
    );
    console.error(
      '  - Nếu nạp lên VPS Production: mở SSH Tunnel ở Terminal 1 (`npm run tunnel:db`), sau đó chạy lại lệnh ở Terminal 2.',
    );
    console.error(
      '  - Nếu chạy local Docker: khởi động Postgres bằng `docker compose up -d postgres`.',
    );
  }
  if (
    (err && typeof err === 'object' && 'code' in err && err.code === '28P01') ||
    msg.includes('password authentication failed')
  ) {
    const activeUser = process.env.DATABASE_USERNAME ?? 'postgres';
    const activeHost = process.env.DATABASE_HOST ?? 'localhost';
    const activePort = process.env.DATABASE_PORT ?? '5432';
    console.error(
      `\nGợi ý khắc phục (sai user/mật khẩu PostgreSQL so với VPS):`,
    );
    console.error(
      `  - Hiện file gift-match-back-end/.env đang gửi: DATABASE_USERNAME="${activeUser}" tới ${activeHost}:${activePort}`,
    );
    console.error(
      '  - Cách nhanh nhất (tự động đồng bộ từ VPS về .env local): chạy lệnh:',
    );
    console.error('      npm run db:sync-env');
    console.error(
      '  - Hoặc mở gift-match-back-end/.env sửa DATABASE_USERNAME & DATABASE_PASSWORD khớp VPS rồi bấm Ctrl+S lưu file.',
    );
  }
  process.exit(1);
});
