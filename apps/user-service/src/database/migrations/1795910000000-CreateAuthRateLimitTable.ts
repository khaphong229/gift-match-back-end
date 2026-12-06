import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Chuyển các bộ đếm chống spam / brute-force (OTP, mail đặt lại mật khẩu) từ bảng `user`
 * sang bảng riêng `auth_rate_limit`. Dùng IF EXISTS / IF NOT EXISTS để chạy được cả trên DB
 * đã có và chưa có các cột cũ.
 */
export class CreateAuthRateLimitTable1795910000000 implements MigrationInterface {
  name = 'CreateAuthRateLimitTable1795910000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "auth_rate_limit" (
        "action" varchar(40) NOT NULL,
        "subject_key" varchar(255) NOT NULL,
        "count" integer NOT NULL DEFAULT 0,
        "window_started_at" TIMESTAMPTZ,
        "last_attempt_at" TIMESTAMPTZ,
        "locked_until" TIMESTAMPTZ,
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT "PK_auth_rate_limit" PRIMARY KEY ("action", "subject_key")
      )
    `);
    for (const column of LEGACY_USER_COLUMNS) {
      await queryRunner.query(
        `ALTER TABLE "user" DROP COLUMN IF EXISTS "${column}"`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
        ADD COLUMN IF NOT EXISTS "otp_failed_attempts" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "otp_locked_until" TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS "otp_resend_count" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "otp_resend_window_started_at" TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS "otp_last_sent_at" TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS "password_reset_request_count" integer NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "password_reset_window_started_at" TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS "password_reset_last_sent_at" TIMESTAMPTZ
    `);
    await queryRunner.query(`DROP TABLE IF EXISTS "auth_rate_limit"`);
  }
}

const LEGACY_USER_COLUMNS = [
  'otp_failed_attempts',
  'otp_locked_until',
  'otp_resend_count',
  'otp_resend_window_started_at',
  'otp_last_sent_at',
  'password_reset_request_count',
  'password_reset_window_started_at',
  'password_reset_last_sent_at',
];
