export interface DatabaseSslConfig {
  rejectUnauthorized: boolean;
  ca?: string;
  key?: string;
  cert?: string;
}

export interface DatabaseConfig {
  type: 'postgres';
  host: string;
  port: number;
  username: string;
  password: string;
  /** Luôn là DB riêng của Billing (mặc định `billing_db`), không bao giờ lấy từ DATABASE_NAME. */
  name: string;
  /** Cố định false: schema chỉ thay đổi qua migration/DDL đã duyệt. */
  synchronize: false;
  migrationsRun: boolean;
  logging: boolean;
  maxConnections: number;
  retryAttempts: number;
  retryDelayMs: number;
  connectTimeoutMs: number;
  statementTimeoutMs: number;
  /** null = không dùng SSL. */
  ssl: DatabaseSslConfig | null;
}
