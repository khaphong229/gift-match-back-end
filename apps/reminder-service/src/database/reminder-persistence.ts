import { Injectable } from '@nestjs/common';
import type { ReminderStorageMode } from '../config/reminder-config.type';

export interface PersistenceStatus {
  mode: ReminderStorageMode;
  /** false = chưa nạp được dữ liệu từ DB: không ghi DB, bộ quét tạm dừng gửi, tự thử nạp lại */
  ready: boolean;
  /** Nguồn dữ liệu lúc khởi động */
  hydratedFrom: 'database' | 'seed' | 'empty' | 'memory';
  lastFlushAt: string | null;
  lastFlushDurationMs: number | null;
  lastFlushWrites: number;
  /** Số bản ghi đang ghi lỗi, sẽ thử lại ở lần flush sau */
  pendingFailures: number;
  lastError: string | null;
}

/**
 * Cổng lưu trữ của reminder-service (token DI).
 * - InMemoryReminderPersistence: không làm gì (unit test / demo không DB).
 * - PostgresReminderPersistence: nạp dữ liệu từ reminder_db và ghi phần thay đổi xuống DB.
 */
export abstract class ReminderPersistence {
  /** Ghi các thay đổi của ReminderStore xuống DB (an toàn khi gọi liên tục — chỉ ghi phần khác biệt) */
  abstract flush(reason: string): Promise<void>;
  /** Kiểm tra kết nối DB cho /health */
  abstract ping(): Promise<boolean>;
  abstract status(): PersistenceStatus;
  /** Dữ liệu trong RAM đã khớp DB, an toàn để bộ quét gửi thông báo theo lịch */
  abstract isReady(): boolean;
}

@Injectable()
export class InMemoryReminderPersistence extends ReminderPersistence {
  flush(): Promise<void> {
    return Promise.resolve();
  }

  ping(): Promise<boolean> {
    return Promise.resolve(true);
  }

  isReady(): boolean {
    return true;
  }

  status(): PersistenceStatus {
    return {
      mode: 'memory',
      ready: true,
      hydratedFrom: 'memory',
      lastFlushAt: null,
      lastFlushDurationMs: null,
      lastFlushWrites: 0,
      pendingFailures: 0,
      lastError: null,
    };
  }
}
