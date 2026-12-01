import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M016 — Bảng yêu cầu rút Coin thành tiền (`coin_withdrawal_request`) và giao dịch chi hộ (`coin_payout_transaction`),
 * liên kết chặt với bảng giữ chỗ Coin (`coin_reservation`) từ M002:
 * 1. `coin_withdrawal_request` lưu `user_id` scalar, `quote_id` UNIQUE (chống tái sử dụng báo giá),
 *    `bank_account_id`, `reservation_id` UNIQUE (liên kết 1-1 tới `coin_reservation`),
 *    snapshot tỷ giá/phí bất biến (`coin_amount`, `rate_version`, `coin_unit`, `vnd_unit`, `gross_vnd`, `fee_vnd`, `net_vnd`),
 *    snapshot tài khoản ngân hàng thụ hưởng bất biến (`bank_account_snapshot` chứa `maskedAccount` + `accountNumberEncrypted`),
 *    timeline trạng thái và `idempotency_key` chống bấm đúp.
 * 2. `coin_payout_transaction` lưu nhật ký đối soát lệnh chi trả ngân hàng (chỉ thực thi khi Admin duyệt ở bước sau;
 *    tạo withdrawal ở trạng thái `PENDING` tuyệt đối không tự gọi ngân hàng).
 */
export class BillingCoinWithdrawalAndPayout1794096000015 implements MigrationInterface {
  name = 'BillingCoinWithdrawalAndPayout1794096000015';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS coin_withdrawal_request (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id INT NOT NULL,
        quote_id UUID NOT NULL,
        bank_account_id UUID NOT NULL,
        reservation_id UUID NOT NULL,
        coin_amount BIGINT NOT NULL,
        rate_version INT NOT NULL DEFAULT 1,
        coin_unit BIGINT NOT NULL DEFAULT 1,
        vnd_unit BIGINT NOT NULL DEFAULT 1000,
        gross_vnd BIGINT NOT NULL,
        fee_vnd BIGINT NOT NULL DEFAULT 0,
        net_vnd BIGINT NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
        bank_account_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        quote_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
        reject_reason VARCHAR(500),
        reviewed_by_admin_id INT,
        reviewed_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        paid_at TIMESTAMPTZ,
        pending_expire_at TIMESTAMPTZ,
        bank_transfer_reference VARCHAR(120),
        payout_evidence JSONB,
        capture_ledger_id BIGINT,
        idempotency_key VARCHAR(160),
        request_fingerprint VARCHAR(128),
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT uq_coin_withdrawal_request_quote UNIQUE (quote_id),
        CONSTRAINT uq_coin_withdrawal_request_reservation UNIQUE (reservation_id),
        CONSTRAINT fk_coin_withdrawal_request_reservation
          FOREIGN KEY (reservation_id) REFERENCES coin_reservation(id) ON DELETE RESTRICT,
        CONSTRAINT chk_coin_withdrawal_request_user_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_coin_withdrawal_request_coin_amount_positive
          CHECK (coin_amount > 0),
        CONSTRAINT chk_coin_withdrawal_request_rate_version_positive
          CHECK (rate_version >= 1),
        CONSTRAINT chk_coin_withdrawal_request_coin_unit_positive
          CHECK (coin_unit > 0),
        CONSTRAINT chk_coin_withdrawal_request_vnd_unit_positive
          CHECK (vnd_unit > 0),
        CONSTRAINT chk_coin_withdrawal_request_gross_non_negative
          CHECK (gross_vnd >= 0),
        CONSTRAINT chk_coin_withdrawal_request_fee_non_negative
          CHECK (fee_vnd >= 0),
        CONSTRAINT chk_coin_withdrawal_request_net_positive
          CHECK (net_vnd > 0 AND gross_vnd - fee_vnd = net_vnd),
        CONSTRAINT chk_coin_withdrawal_request_status
          CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'AUTO_REJECTED', 'PROCESSING_PAYOUT', 'PAID', 'FAILED', 'CANCELLED')),
        CONSTRAINT chk_coin_withdrawal_request_version
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_withdrawal_request_user_idem
        ON coin_withdrawal_request (user_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_withdrawal_request_transfer_ref
        ON coin_withdrawal_request (bank_transfer_reference)
        WHERE bank_transfer_reference IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_withdrawal_request_user_created
        ON coin_withdrawal_request (user_id, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_withdrawal_request_status_created
        ON coin_withdrawal_request (status, created_at ASC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_withdrawal_request_pending_expire
        ON coin_withdrawal_request (status, pending_expire_at, created_at ASC)
        WHERE status = 'PENDING'
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS withdrawal_auto_reject_job_lease (
        job_name VARCHAR(64) PRIMARY KEY,
        worker_id VARCHAR(120),
        lease_until TIMESTAMPTZ,
        last_run_at TIMESTAMPTZ,
        last_updated_count INT NOT NULL DEFAULT 0,
        last_error_count INT NOT NULL DEFAULT 0,
        version INT NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT chk_withdrawal_auto_reject_job_lease_counts
          CHECK (last_updated_count >= 0 AND last_error_count >= 0),
        CONSTRAINT chk_withdrawal_auto_reject_job_lease_version
          CHECK (version >= 1)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS coin_payout_transaction (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        withdrawal_id UUID NOT NULL,
        user_id INT NOT NULL,
        provider VARCHAR(40) NOT NULL DEFAULT 'MANUAL_OR_TINGEE',
        provider_request_id VARCHAR(120),
        provider_tx_id VARCHAR(120),
        amount_vnd BIGINT NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
        recipient_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        beneficiary_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
        provider_payload JSONB,
        failure_code VARCHAR(80),
        failure_message VARCHAR(500),
        error_code VARCHAR(80),
        error_message VARCHAR(500),
        idempotency_key VARCHAR(160),
        initiated_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT fk_coin_payout_transaction_withdrawal
          FOREIGN KEY (withdrawal_id) REFERENCES coin_withdrawal_request(id) ON DELETE RESTRICT,
        CONSTRAINT uq_coin_payout_transaction_provider_req
          UNIQUE (provider_request_id),
        CONSTRAINT chk_coin_payout_transaction_user_positive
          CHECK (user_id > 0),
        CONSTRAINT chk_coin_payout_transaction_amount_positive
          CHECK (amount_vnd > 0),
        CONSTRAINT chk_coin_payout_transaction_status
          CHECK (status IN ('PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'UNCERTAIN_PENDING_RECONCILE'))
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_coin_payout_transaction_withdrawal
        ON coin_payout_transaction (withdrawal_id, created_at DESC)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_coin_payout_transaction_provider_tx
        ON coin_payout_transaction (provider_tx_id)
        WHERE provider_tx_id IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM coin_payout_transaction',
      'coin_payout_transaction',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM coin_withdrawal_request',
      'coin_withdrawal_request',
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_coin_payout_transaction_provider_tx`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_coin_payout_transaction_withdrawal`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS coin_payout_transaction`);
    await queryRunner.query(
      `DROP TABLE IF EXISTS withdrawal_auto_reject_job_lease`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_coin_withdrawal_request_pending_expire`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_coin_withdrawal_request_status_created`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS idx_coin_withdrawal_request_user_created`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_coin_withdrawal_request_transfer_ref`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_coin_withdrawal_request_user_idem`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS coin_withdrawal_request`);
  }
}
