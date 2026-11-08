import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertNoViolations, assertSafeToRollback } from '../migration-helpers';

/**
 * M002 — Ví: tách số dư khả dụng / đang khoá + bảng giữ chỗ (reservation).
 *
 * Bảo toàn tổng & chống double count:
 * - `coin_balance` (legacy) GIỮ NGUYÊN ý nghĩa = TỔNG số Coin, không bị đổi tên/xoá.
 * - `locked_coin` mới (mặc định 0 => không ví nào bị khoá khi migrate).
 * - `available_coin` là cột GENERATED = coin_balance - locked_coin (không thể lệch, không thể cộng trùng).
 * - CHECK locked_coin <= coin_balance => available_coin >= 0.
 *
 * LOCK/UNLOCK KHÔNG ghi coin_ledger (tổng không đổi) nên không vi phạm CHECK amount <> 0.
 * CAPTURE/PAYOUT ghi 1 dòng ledger âm (amount <> 0) và liên kết qua capture_ledger_id.
 */
export class BillingWalletReservation1794096000001 implements MigrationInterface {
  name = 'BillingWalletReservation1794096000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await assertNoViolations(
      queryRunner,
      'SELECT count(*) AS count FROM user_wallet WHERE coin_balance < 0',
      'user_wallet.coin_balance âm',
    );

    await queryRunner.query(
      'ALTER TABLE user_wallet ADD COLUMN locked_coin INT NOT NULL DEFAULT 0',
    );
    await queryRunner.query(
      'ALTER TABLE user_wallet ADD COLUMN available_coin INT GENERATED ALWAYS AS (coin_balance - locked_coin) STORED',
    );
    await queryRunner.query(
      'ALTER TABLE user_wallet ADD COLUMN version INT NOT NULL DEFAULT 1',
    );
    await queryRunner.query(`
      ALTER TABLE user_wallet
        ADD CONSTRAINT chk_user_wallet_locked_coin_non_negative CHECK (locked_coin >= 0),
        ADD CONSTRAINT chk_user_wallet_locked_within_balance CHECK (locked_coin <= coin_balance),
        ADD CONSTRAINT chk_user_wallet_version CHECK (version >= 1)
    `);

    await queryRunner.query(`
      CREATE TABLE coin_reservation (
        id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id INT NOT NULL,
        amount INT NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
        purpose VARCHAR(40) NOT NULL,
        ref_type VARCHAR(40),
        ref_id VARCHAR(64),
        idempotency_key VARCHAR(128) NOT NULL,
        request_fingerprint CHAR(64),
        capture_ledger_id BIGINT,
        expires_at TIMESTAMPTZ,
        captured_at TIMESTAMPTZ,
        released_at TIMESTAMPTZ,
        version INT NOT NULL DEFAULT 1,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT fk_coin_reservation_user
          FOREIGN KEY (user_id) REFERENCES user_wallet(user_id) ON DELETE RESTRICT,
        CONSTRAINT fk_coin_reservation_capture_ledger
          FOREIGN KEY (capture_ledger_id) REFERENCES coin_ledger(id) ON DELETE RESTRICT,
        CONSTRAINT uq_coin_reservation_idempotency_key UNIQUE (idempotency_key),
        CONSTRAINT uq_coin_reservation_capture_ledger UNIQUE (capture_ledger_id),
        CONSTRAINT chk_coin_reservation_amount_positive CHECK (amount > 0),
        CONSTRAINT chk_coin_reservation_status
          CHECK (status IN ('ACTIVE', 'CAPTURED', 'RELEASED', 'EXPIRED')),
        CONSTRAINT chk_coin_reservation_capture_consistency
          CHECK ((status = 'CAPTURED') = (capture_ledger_id IS NOT NULL AND captured_at IS NOT NULL)),
        CONSTRAINT chk_coin_reservation_release_consistency
          CHECK ((status IN ('RELEASED', 'EXPIRED')) = (released_at IS NOT NULL)),
        CONSTRAINT chk_coin_reservation_fingerprint
          CHECK (request_fingerprint IS NULL OR request_fingerprint ~ '^[0-9a-f]{64}$'),
        CONSTRAINT chk_coin_reservation_version CHECK (version >= 1)
      )
    `);
    await queryRunner.query(
      'CREATE INDEX idx_coin_reservation_user_status ON coin_reservation (user_id, status)',
    );
    await queryRunner.query(
      "CREATE INDEX idx_coin_reservation_active_expires ON coin_reservation (expires_at) WHERE status = 'ACTIVE'",
    );

    // Index theo owner/date cho các bảng M10 gốc (không đổi dữ liệu).
    await queryRunner.query(
      'CREATE INDEX idx_coin_ledger_user_created ON coin_ledger (user_id, created_at DESC)',
    );
    await queryRunner.query(
      'CREATE INDEX idx_coin_ledger_ref ON coin_ledger (ref_type, ref_id) WHERE ref_id IS NOT NULL',
    );
    await queryRunner.query(
      'CREATE INDEX idx_lucky_spin_log_user_spin_date ON lucky_spin_log (user_id, spin_date)',
    );
    await queryRunner.query(
      'CREATE INDEX idx_product_view_session_user_view_date ON product_view_session (user_id, view_date)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM coin_reservation',
      'coin_reservation',
    );
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM user_wallet WHERE locked_coin <> 0 OR version <> 1',
      'user_wallet có locked_coin/version đã sử dụng',
    );

    await queryRunner.query(
      'DROP INDEX idx_product_view_session_user_view_date',
    );
    await queryRunner.query('DROP INDEX idx_lucky_spin_log_user_spin_date');
    await queryRunner.query('DROP INDEX idx_coin_ledger_ref');
    await queryRunner.query('DROP INDEX idx_coin_ledger_user_created');
    await queryRunner.query('DROP TABLE coin_reservation');
    await queryRunner.query(`
      ALTER TABLE user_wallet
        DROP CONSTRAINT chk_user_wallet_version,
        DROP CONSTRAINT chk_user_wallet_locked_within_balance,
        DROP CONSTRAINT chk_user_wallet_locked_coin_non_negative
    `);
    // Chỉ xoá các cột MỚI; coin_balance (legacy) không bao giờ bị động tới.
    await queryRunner.query(
      'ALTER TABLE user_wallet DROP COLUMN available_coin',
    );
    await queryRunner.query('ALTER TABLE user_wallet DROP COLUMN version');
    await queryRunner.query('ALTER TABLE user_wallet DROP COLUMN locked_coin');
  }
}
