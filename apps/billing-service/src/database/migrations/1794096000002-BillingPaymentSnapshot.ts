import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M003 — M09 Payment/Order snapshot, idempotency checkout, version/soft-delete và index owner/status/date.
 * - Chỉ THÊM cột nullable hoặc NOT NULL có DEFAULT (an toàn với dữ liệu cũ).
 * - CHECK mới được kiểm tra dữ liệu trước; vi phạm => dừng migration, không sửa dữ liệu.
 * - Không tạo "1 ACTIVE subscription/user" (policy chưa chốt [ĐỀ XUẤT]).
 */
export class BillingPaymentSnapshot1794096000002 implements MigrationInterface {
  name = 'BillingPaymentSnapshot1794096000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await assertNoViolations(
      queryRunner,
      'SELECT count(*) AS count FROM payment_transaction WHERE amount < 0 OR amount_paid < 0',
      'payment_transaction có amount/amount_paid âm',
    );
    await assertNoViolations(
      queryRunner,
      'SELECT count(*) AS count FROM subscription_plan WHERE price < 0 OR billing_cycle_days <= 0',
      'subscription_plan có price âm hoặc billing_cycle_days <= 0',
    );

    // --- payment_transaction ---
    await queryRunner.query(`
      ALTER TABLE payment_transaction
        ADD COLUMN currency CHAR(3) NOT NULL DEFAULT 'VND',
        ADD COLUMN plan_snapshot JSONB,
        ADD COLUMN idempotency_key VARCHAR(128),
        ADD COLUMN request_fingerprint CHAR(64),
        ADD COLUMN expires_at TIMESTAMPTZ,
        ADD COLUMN version INT NOT NULL DEFAULT 1,
        ADD COLUMN deleted_at TIMESTAMPTZ
    `);
    await queryRunner.query(`
      ALTER TABLE payment_transaction
        ADD CONSTRAINT chk_payment_transaction_currency CHECK (currency = 'VND'),
        ADD CONSTRAINT chk_payment_transaction_amount_non_negative CHECK (amount >= 0) NOT VALID,
        ADD CONSTRAINT chk_payment_transaction_amount_paid_non_negative CHECK (amount_paid >= 0) NOT VALID,
        ADD CONSTRAINT chk_payment_transaction_fingerprint
          CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$'),
        ADD CONSTRAINT chk_payment_transaction_version CHECK (version >= 1)
    `);
    await queryRunner.query(
      'ALTER TABLE payment_transaction VALIDATE CONSTRAINT chk_payment_transaction_amount_non_negative',
    );
    await queryRunner.query(
      'ALTER TABLE payment_transaction VALIDATE CONSTRAINT chk_payment_transaction_amount_paid_non_negative',
    );
    // Idempotency-Key checkout theo chủ sở hữu (legacy NULL không bị ảnh hưởng).
    await queryRunner.query(`
      CREATE UNIQUE INDEX uq_payment_transaction_user_idempotency
        ON payment_transaction (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);
    await queryRunner.query(
      'CREATE INDEX idx_payment_transaction_user_created ON payment_transaction (user_id, created_at DESC)',
    );
    await queryRunner.query(
      'CREATE INDEX idx_payment_transaction_status_created ON payment_transaction (status, created_at)',
    );
    await queryRunner.query(
      'CREATE INDEX idx_payment_transaction_subscription ON payment_transaction (subscription_id) WHERE subscription_id IS NOT NULL',
    );
    await queryRunner.query(
      "CREATE INDEX idx_payment_transaction_pending_expires ON payment_transaction (expires_at) WHERE status = 'PENDING'",
    );

    // --- user_subscription ---
    await queryRunner.query(`
      ALTER TABLE user_subscription
        ADD COLUMN version INT NOT NULL DEFAULT 1,
        ADD CONSTRAINT chk_user_subscription_version CHECK (version >= 1)
    `);
    await queryRunner.query(
      'CREATE INDEX idx_user_subscription_user_status ON user_subscription (user_id, status)',
    );
    await queryRunner.query(
      'CREATE INDEX idx_user_subscription_status_expires ON user_subscription (status, expires_at)',
    );
    await queryRunner.query(`
      CREATE INDEX idx_user_subscription_next_billing
        ON user_subscription (next_billing_at)
        WHERE auto_renew = true AND next_billing_at IS NOT NULL
    `);

    // --- subscription_plan ---
    await queryRunner.query(`
      ALTER TABLE subscription_plan
        ADD COLUMN version INT NOT NULL DEFAULT 1,
        ADD COLUMN deleted_at TIMESTAMPTZ,
        ADD CONSTRAINT chk_subscription_plan_version CHECK (version >= 1),
        ADD CONSTRAINT chk_subscription_plan_price_non_negative CHECK (price >= 0) NOT VALID,
        ADD CONSTRAINT chk_subscription_plan_cycle_positive CHECK (billing_cycle_days > 0) NOT VALID
    `);
    await queryRunner.query(
      'ALTER TABLE subscription_plan VALIDATE CONSTRAINT chk_subscription_plan_price_non_negative',
    );
    await queryRunner.query(
      'ALTER TABLE subscription_plan VALIDATE CONSTRAINT chk_subscription_plan_cycle_positive',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      `SELECT count(*) AS count FROM payment_transaction
        WHERE plan_snapshot IS NOT NULL OR idempotency_key IS NOT NULL
          OR request_fingerprint IS NOT NULL OR expires_at IS NOT NULL
          OR deleted_at IS NOT NULL OR version <> 1 OR currency <> 'VND'`,
      'payment_transaction có dữ liệu snapshot/idempotency/version',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM user_subscription WHERE version <> 1',
      'user_subscription có version đã sử dụng',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM subscription_plan WHERE version <> 1 OR deleted_at IS NOT NULL',
      'subscription_plan có version/soft-delete đã sử dụng',
    );

    await queryRunner.query(`
      ALTER TABLE subscription_plan
        DROP CONSTRAINT chk_subscription_plan_cycle_positive,
        DROP CONSTRAINT chk_subscription_plan_price_non_negative,
        DROP CONSTRAINT chk_subscription_plan_version,
        DROP COLUMN deleted_at,
        DROP COLUMN version
    `);

    await queryRunner.query('DROP INDEX idx_user_subscription_next_billing');
    await queryRunner.query('DROP INDEX idx_user_subscription_status_expires');
    await queryRunner.query('DROP INDEX idx_user_subscription_user_status');
    await queryRunner.query(`
      ALTER TABLE user_subscription
        DROP CONSTRAINT chk_user_subscription_version,
        DROP COLUMN version
    `);

    await queryRunner.query(
      'DROP INDEX idx_payment_transaction_pending_expires',
    );
    await queryRunner.query('DROP INDEX idx_payment_transaction_subscription');
    await queryRunner.query(
      'DROP INDEX idx_payment_transaction_status_created',
    );
    await queryRunner.query('DROP INDEX idx_payment_transaction_user_created');
    await queryRunner.query(
      'DROP INDEX uq_payment_transaction_user_idempotency',
    );
    await queryRunner.query(`
      ALTER TABLE payment_transaction
        DROP CONSTRAINT chk_payment_transaction_version,
        DROP CONSTRAINT chk_payment_transaction_fingerprint,
        DROP CONSTRAINT chk_payment_transaction_amount_paid_non_negative,
        DROP CONSTRAINT chk_payment_transaction_amount_non_negative,
        DROP CONSTRAINT chk_payment_transaction_currency,
        DROP COLUMN deleted_at,
        DROP COLUMN version,
        DROP COLUMN expires_at,
        DROP COLUMN request_fingerprint,
        DROP COLUMN idempotency_key,
        DROP COLUMN plan_snapshot,
        DROP COLUMN currency
    `);
  }
}
