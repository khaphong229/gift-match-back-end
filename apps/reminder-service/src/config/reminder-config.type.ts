/** Nơi lưu dữ liệu của reminder-service */
export type ReminderStorageMode = 'postgres' | 'memory';

export interface ReminderAppConfig {
  nodeEnv: string;
  serviceName: string;
  port: number;
  /** postgres = lưu bền vào reminder_db; memory = chỉ RAM (unit test / demo không cần DB) */
  storage: ReminderStorageMode;
  /** Nạp dữ liệu demo khi reminder_db còn trống */
  seedDemoData: boolean;
  /** Bật bộ quét nền (cron) */
  cronEnabled: boolean;
  cronIntervalMs: number;
  userServiceUrl: string;
  catalogServiceUrl: string;
  matchingServiceUrl: string;
  billingServiceUrl: string;
  internalServiceToken?: string;
  appUrl: string;
  mailFrom: string;
  smtp: {
    host?: string;
    port: number;
    secure: boolean;
    user?: string;
    pass?: string;
  };
  vapid: {
    publicKey: string;
    privateKey: string;
    subject: string;
  };
}

export interface ReminderDatabaseConfig {
  host: string;
  port: number;
  username: string;
  password?: string;
  name: string;
  maxConnections: number;
  logging: boolean;
  sslEnabled: boolean;
  rejectUnauthorized: boolean;
}

export interface ReminderConfig {
  app: ReminderAppConfig;
  database: ReminderDatabaseConfig;
}
