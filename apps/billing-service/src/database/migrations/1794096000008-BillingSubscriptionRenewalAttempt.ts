import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M009 — Bảng theo dõi các lần thu hộ gia hạn định kỳ `subscription_renewal_attempt`:
 * - Khoá định danh kỳ thu `billing_period_key` kết hợp `attempt` (1..N) và `provider_request_id` UNIQUE.
 * - Partial UNIQUE index `uq_sub_renewal_one_success_per_period`: cam kết mỗi kỳ (`subscription_id`, `billing_period_key`)
 *   chỉ có tối đa 1 lần thu `SUCCEEDED` (chống double charge tuyệt đối ở tầng DB).
 * - Partial UNIQUE index `uq_sub_renewal_one_active_in_progress_per_period`: chặn 2 worker xử lý song song hoặc
 *   retry mù khi đang có lượt thu `IN_PROGRESS` hoặc `UNCERTAIN_PENDING_RECONCILE` trong cùng kỳ.
 * - Lưu `price_snapshot`, `worker_id`, `lease_until`, `next_retry_at` để hỗ trợ multi-instance scheduler,
 *   bounded retry sequence và đối soát `get-transaction-status` trước khi retry.
 */
export class BillingSubscriptionRenewalAttempt1794096000008 implements MigrationInterface {
  name = 'BillingSubscriptionRenewalAttempt1794096000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS subscription_renewal_attempt (
        id                     UUID           PRIMARY KEY DEFAULT uuid_generate_v4(),
        subscription_id        INT            NOT NULL,
        user_id                INT            NOT NULL,
        plan_id                INT            NOT NULL,
        mandate_id             UUID           NOT NULL,
        billing_period_key     VARCHAR(80)    NOT NULL,
        attempt                INT            NOT NULL DEFAULT 1,
        provider               VARCHAR(30)    NOT NULL DEFAULT 'TINGEE',
        provider_request_id    VARCHAR(100)   NOT NULL,
        provider_tx_id         VARCHAR(120),
        payment_transaction_id UUID,
        amount                 NUMERIC(12, 0) NOT NULL,
        currency               VARCHAR(10)    NOT NULL DEFAULT 'VND',
        price_snapshot         JSONB          NOT NULL DEFAULT '{}'::jsonb,
        status                 VARCHAR(40)    NOT NULL DEFAULT 'IN_PROGRESS',
        failure_code           VARCHAR(80),
        failure_message        VARCHAR(255),
        worker_id              VARCHAR(80),
        lease_until            TIMESTAMPTZ,
        next_retry_at          TIMESTAMPTZ,
        period_start_at        TIMESTAMPTZ    NOT NULL,
        period_end_at          TIMESTAMPTZ    NOT NULL,
        completed_at           TIMESTAMPTZ,
        created_at             TIMESTAMPTZ    NOT NULL DEFAULT now(),
        updated_at             TIMESTAMPTZ    NOT NULL DEFAULT now(),
        CONSTRAINT fk_sub_renewal_subscription
          FOREIGN KEY (subscription_id) REFERENCES user_subscription(id) ON DELETE CASCADE,
        CONSTRAINT uq_sub_renewal_period_attempt
          UNIQUE (subscription_id, billing_period_key, attempt),
        CONSTRAINT uq_sub_renewal_provider_request_id
          UNIQUE (provider, provider_request_id),
        CONSTRAINT chk_sub_renewal_user_id_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_sub_renewal_attempt_range
          CHECK (attempt >= 1 AND attempt <= 10),
        CONSTRAINT chk_sub_renewal_amount_positive
          CHECK (amount > 0),
        CONSTRAINT chk_sub_renewal_status
          CHECK (
            status IN (
              'IN_PROGRESS',
              'UNCERTAIN_PENDING_RECONCILE',
              'SUCCEEDED',
              'FAILED_RETRYABLE',
              'FAILED_TERMINAL',
              'SKIPPED'
            )
          )
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_sub_renewal_one_success_per_period
        ON subscription_renewal_attempt (subscription_id, billing_period_key)
        WHERE status = 'SUCCEEDED'
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_sub_renewal_one_active_in_progress_per_period
        ON subscription_renewal_attempt (subscription_id, billing_period_key)
        WHERE status IN ('IN_PROGRESS', 'UNCERTAIN_PENDING_RECONCILE')
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_sub_renewal_retry_queue
        ON subscription_renewal_attempt (status, next_retry_at ASC)
        WHERE status IN ('FAILED_RETRYABLE', 'UNCERTAIN_PENDING_RECONCILE')
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM subscription_renewal_attempt',
      'subscription_renewal_attempt',
    );
    await queryRunner.query(`DROP INDEX IF EXISTS idx_sub_renewal_retry_queue`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_sub_renewal_one_active_in_progress_per_period`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_sub_renewal_one_success_per_period`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS subscription_renewal_attempt`,
    );
  }
}
