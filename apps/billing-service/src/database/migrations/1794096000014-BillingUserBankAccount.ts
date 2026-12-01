import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M015 — Bảng tài khoản ngân hàng nhận tiền của người dùng (`user_bank_account`):
 * 1. Lưu `user_id` scalar (không FK chéo sang service khác), `bank_bin` kiểu chuỗi giữ nguyên chữ số `0` ở đầu,
 *    `bank_name`, `account_name`, `account_number_encrypted` (`AES-256-GCM` định dạng `enc:v1:...`),
 *    `account_number_hash` (`HMAC-SHA256` chống trùng lặp không lộ plaintext), `account_last4`, `masked_account`.
 * 2. Không tự gán `is_verified = TRUE` khi chưa có xác minh từ provider (`CHECK (is_verified = FALSE OR verified_at IS NOT NULL)`).
 * 3. Hỗ trợ xóa mềm (`status = 'DISABLED'`, `disabled_at IS NOT NULL`), tuyệt đối không xóa cứng làm mất bằng chứng
 *    đối soát của các lệnh rút tiền (`withdrawal_request`) lịch sử.
 */
export class BillingUserBankAccount1794096000014 implements MigrationInterface {
  name = 'BillingUserBankAccount1794096000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_bank_account (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id INT NOT NULL,
        bank_bin VARCHAR(16) NOT NULL,
        bank_name VARCHAR(120) NOT NULL,
        account_name VARCHAR(120) NOT NULL,
        account_number_encrypted TEXT NOT NULL,
        account_number_hash VARCHAR(64) NOT NULL,
        account_last4 VARCHAR(4) NOT NULL,
        masked_account VARCHAR(24) NOT NULL,
        is_verified BOOLEAN NOT NULL DEFAULT FALSE,
        verification_status VARCHAR(24) NOT NULL DEFAULT 'UNVERIFIED',
        verified_at TIMESTAMPTZ,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        disabled_at TIMESTAMPTZ,
        disable_reason VARCHAR(255),
        idempotency_key VARCHAR(160),
        audit_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_user_bank_account_user_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_user_bank_account_bin_digits
          CHECK (bank_bin ~ '^[0-9]{6,12}$'),
        CONSTRAINT chk_user_bank_account_bank_name_nonempty
          CHECK (length(btrim(bank_name)) >= 2),
        CONSTRAINT chk_user_bank_account_holder_nonempty
          CHECK (length(btrim(account_name)) >= 2),
        CONSTRAINT chk_user_bank_account_encrypted_format
          CHECK (account_number_encrypted ~ '^enc:v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$'),
        CONSTRAINT chk_user_bank_account_hash_format
          CHECK (account_number_hash ~ '^[0-9a-f]{64}$'),
        CONSTRAINT chk_user_bank_account_last4_digits
          CHECK (account_last4 ~ '^[0-9]{4}$'),
        CONSTRAINT chk_user_bank_account_masked_format
          CHECK (masked_account ~ '^\\*{4,16}[0-9]{4}$'),
        CONSTRAINT chk_user_bank_account_verification_status
          CHECK (verification_status IN ('UNVERIFIED', 'PENDING_PROVIDER', 'VERIFIED', 'FAILED')),
        CONSTRAINT chk_user_bank_account_verified_timestamp
          CHECK (is_verified = FALSE OR verified_at IS NOT NULL),
        CONSTRAINT chk_user_bank_account_status
          CHECK (status IN ('ACTIVE', 'DISABLED')),
        CONSTRAINT chk_user_bank_account_disabled_consistency
          CHECK (
            (status = 'ACTIVE' AND disabled_at IS NULL)
            OR (status = 'DISABLED' AND disabled_at IS NOT NULL)
          )
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_user_bank_account_active_dedupe
        ON user_bank_account (user_id, bank_bin, account_number_hash)
        WHERE disabled_at IS NULL
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_user_bank_account_user_idem
        ON user_bank_account (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_user_bank_account_user_status
        ON user_bank_account (user_id, status, created_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM user_bank_account',
      'user_bank_account',
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_user_bank_account_user_status`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_user_bank_account_user_idem`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_user_bank_account_active_dedupe`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS user_bank_account`);
  }
}
