import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthRateLimitEntity } from './entities/auth-rate-limit.entity';

export enum AuthRateLimitAction {
  OTP_VERIFY = 'OTP_VERIFY',
  OTP_RESEND = 'OTP_RESEND',
  PASSWORD_RESET = 'PASSWORD_RESET',
  PASSWORD_RESET_OTP_VERIFY = 'PASSWORD_RESET_OTP_VERIFY',
}

export type WindowLimits = {
  /** Khoảng cách tối thiểu giữa 2 lần liên tiếp. */
  cooldownSeconds: number;
  /** Số lần tối đa trong một cửa sổ. */
  maxRequests: number;
  /** Độ dài cửa sổ đếm. */
  windowSeconds: number;
};

export type WindowResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

export type FailureResult = {
  failedAttempts: number;
  lockedUntil: Date | null;
};

type WindowRow = {
  count: number | string;
  window_started_at: Date | string | null;
  last_attempt_at: Date | string | null;
};

type FailureRow = {
  count: number | string;
  locked_until: Date | string | null;
};

/**
 * Bộ đếm giới hạn tần suất lưu trong bảng `auth_rate_limit` của user_db.
 * Mọi thao tác đếm là một câu `INSERT ... ON CONFLICT DO UPDATE` nguyên tử,
 * nên các request song song không thể cùng lọt qua giới hạn.
 */
@Injectable()
export class AuthRateLimitService {
  constructor(
    @InjectRepository(AuthRateLimitEntity)
    private readonly repository: Repository<AuthRateLimitEntity>,
  ) {}

  static userKey(userId: number | string): string {
    return `user:${userId}`;
  }

  /**
   * Giữ một lượt cho thao tác có cooldown + cửa sổ đếm (gửi mail OTP, mail đặt lại mật khẩu).
   * Chỉ thành công khi đã qua `cooldownSeconds` kể từ lần trước và chưa dùng hết
   * `maxRequests` lượt trong cửa sổ `windowSeconds`.
   */
  async consumeWindow(
    action: AuthRateLimitAction,
    subjectKey: string,
    limits: WindowLimits,
  ): Promise<WindowResult> {
    const cooldown = Math.max(1, Math.trunc(limits.cooldownSeconds));
    const max = Math.max(1, Math.trunc(limits.maxRequests));
    const windowSecs = Math.max(1, Math.trunc(limits.windowSeconds));
    const windowExpired = `(t.window_started_at IS NULL OR t.window_started_at <= now() - ($4::int * interval '1 second'))`;

    const rows: unknown = await this.repository.query(
      `INSERT INTO auth_rate_limit AS t
         (action, subject_key, count, window_started_at, last_attempt_at, updated_at)
       VALUES ($1, $2, 1, now(), now(), now())
       ON CONFLICT (action, subject_key) DO UPDATE SET
         count = CASE WHEN ${windowExpired} THEN 1 ELSE t.count + 1 END,
         window_started_at = CASE WHEN ${windowExpired} THEN now() ELSE t.window_started_at END,
         last_attempt_at = now(),
         updated_at = now()
       WHERE (t.last_attempt_at IS NULL OR t.last_attempt_at <= now() - ($3::int * interval '1 second'))
         AND (${windowExpired} OR t.count < $5::int)
       RETURNING t.count`,
      [action, subjectKey, cooldown, windowSecs, max],
    );
    if (Array.isArray(rows) && rows.length > 0) {
      return { allowed: true };
    }

    const state = await this.findRow<WindowRow>(
      `SELECT count, window_started_at, last_attempt_at FROM auth_rate_limit
       WHERE action = $1 AND subject_key = $2`,
      [action, subjectKey],
    );
    const now = Date.now();
    let waitMs = cooldown * 1000;
    if (state?.last_attempt_at) {
      waitMs =
        new Date(state.last_attempt_at).getTime() + cooldown * 1000 - now;
    }
    if (state?.window_started_at && Number(state.count) >= max) {
      const windowEndsIn =
        new Date(state.window_started_at).getTime() + windowSecs * 1000 - now;
      waitMs = Math.max(waitMs, windowEndsIn);
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    };
  }

  /**
   * Đánh dấu vừa thực hiện thao tác mà không tính vào số lượt
   * (ví dụ mail OTP lúc đăng ký: bắt đầu tính cooldown cho nút "gửi lại").
   */
  async markAttempt(
    action: AuthRateLimitAction,
    subjectKey: string,
  ): Promise<void> {
    await this.repository.query(
      `INSERT INTO auth_rate_limit AS t (action, subject_key, last_attempt_at, updated_at)
       VALUES ($1, $2, now(), now())
       ON CONFLICT (action, subject_key) DO UPDATE SET last_attempt_at = now(), updated_at = now()`,
      [action, subjectKey],
    );
  }

  /** Thời điểm hết khóa nếu đối tượng đang bị khóa, ngược lại `null`. */
  async getActiveLock(
    action: AuthRateLimitAction,
    subjectKey: string,
  ): Promise<Date | null> {
    const row = await this.findRow<{ locked_until: Date | string | null }>(
      `SELECT locked_until FROM auth_rate_limit
       WHERE action = $1 AND subject_key = $2 AND locked_until > now()`,
      [action, subjectKey],
    );
    return row?.locked_until ? new Date(row.locked_until) : null;
  }

  /**
   * Ghi nhận một lần thất bại (ví dụ nhập sai OTP). Khi chạm `maxAttempts`: khóa
   * `lockSeconds` giây và đặt lại bộ đếm về 0, để hết khóa người dùng có lại đủ lượt.
   * Trả `null` nếu đối tượng đang bị khóa sẵn (một request song song vừa khóa trước).
   */
  async registerFailure(
    action: AuthRateLimitAction,
    subjectKey: string,
    maxAttempts: number,
    lockSeconds: number,
  ): Promise<FailureResult | null> {
    const max = Math.max(1, Math.trunc(maxAttempts));
    const lockSecs = Math.max(1, Math.trunc(lockSeconds));
    const reachesLimit = `t.count + 1 >= $3::int`;

    const rows: unknown = await this.repository.query(
      `INSERT INTO auth_rate_limit AS t
         (action, subject_key, count, last_attempt_at, locked_until, updated_at)
       VALUES (
         $1, $2,
         CASE WHEN 1 >= $3::int THEN 0 ELSE 1 END,
         now(),
         CASE WHEN 1 >= $3::int THEN now() + ($4::int * interval '1 second') ELSE NULL END,
         now()
       )
       ON CONFLICT (action, subject_key) DO UPDATE SET
         count = CASE WHEN ${reachesLimit} THEN 0 ELSE t.count + 1 END,
         locked_until = CASE WHEN ${reachesLimit} THEN now() + ($4::int * interval '1 second') ELSE t.locked_until END,
         last_attempt_at = now(),
         updated_at = now()
       WHERE t.locked_until IS NULL OR t.locked_until <= now()
       RETURNING t.count, t.locked_until`,
      [action, subjectKey, max, lockSecs],
    );
    if (!Array.isArray(rows) || rows.length === 0) {
      return null;
    }
    const row = rows[0] as FailureRow;
    return {
      failedAttempts: Number(row.count),
      lockedUntil: row.locked_until ? new Date(row.locked_until) : null,
    };
  }

  /** Xóa bộ đếm (ví dụ khi nhập OTP đúng). */
  async reset(action: AuthRateLimitAction, subjectKey: string): Promise<void> {
    await this.repository.delete({ action, subjectKey });
  }

  private async findRow<T>(sql: string, params: unknown[]): Promise<T | null> {
    const rows: unknown = await this.repository.query(sql, params);
    return Array.isArray(rows) && rows.length > 0 ? (rows[0] as T) : null;
  }
}
