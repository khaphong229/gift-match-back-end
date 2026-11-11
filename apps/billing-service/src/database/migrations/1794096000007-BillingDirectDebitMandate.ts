import { MigrationInterface, QueryRunner } from 'typeorm';
import { assertSafeToRollback } from '../migration-helpers';

/**
 * M007 — Bảng uỷ quyền thu hộ định kỳ `direct_debit_mandate` (Schema F3):
 * - Lưu liên kết uỷ quyền Direct Debit theo `user_id` (INT scalar, không FK chéo DB).
 * - `bank_bin` giữ kiểu `VARCHAR(16)` (bảo toàn chữ số `0` ở đầu như `'01201001'`).
 * - `encrypted_token_ref` và `encrypted_phone` bắt buộc lưu ở dạng mã hoá `AES-256-GCM` (`enc:v1:...`),
 *   cấm lưu plaintext `tokenRef` hoặc số điện thoại thô xuống DB.
 * - Chỉ hiển thị thông tin đã mask (`masked_phone`, `masked_account`, `bank_name`) ra API.
 * - Cấm chuyển `status = 'ACTIVE'` từ redirect trình duyệt; bắt buộc có `activation_source`
 *   từ signed `register` webhook và/hoặc `get-subscription-status` của provider.
 * - Phản ánh trạng thái xác nhận trừ tiền theo từng kỳ (`requires_account_confirmation_per_charge`,
 *   `charge_confirmation_state`) theo cơ chế xác thực của ngân hàng/provider.
 */
export class BillingDirectDebitMandate1794096000007 implements MigrationInterface {
  name = 'BillingDirectDebitMandate1794096000007';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS direct_debit_mandate (
        id                                       UUID         PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id                                  INT          NOT NULL,
        provider                                 VARCHAR(30)  NOT NULL DEFAULT 'TINGEE',
        provider_request_id                      VARCHAR(100) NOT NULL,
        subscription_id                          VARCHAR(120),
        encrypted_token_ref                      TEXT,
        encrypted_phone                          TEXT         NOT NULL,
        masked_phone                             VARCHAR(20)  NOT NULL,
        bank_bin                                 VARCHAR(16)  NOT NULL,
        bank_code                                VARCHAR(40)  NOT NULL,
        bank_name                                VARCHAR(150) NOT NULL,
        masked_account                           VARCHAR(24),
        account_holder_name                      VARCHAR(120),
        return_url                               TEXT         NOT NULL,
        authorization_url                        TEXT,
        status                                   VARCHAR(30)  NOT NULL DEFAULT 'PENDING',
        activation_source                        VARCHAR(40),
        requires_account_confirmation_per_charge BOOLEAN      NOT NULL DEFAULT true,
        charge_confirmation_state                VARCHAR(40)  NOT NULL DEFAULT 'AWAITING_ACCOUNT_CONFIRMATION',
        requires_reconciliation                  BOOLEAN      NOT NULL DEFAULT false,
        last_reconciliation_error                VARCHAR(120),
        activated_at                             TIMESTAMPTZ,
        revoked_at                               TIMESTAMPTZ,
        revoke_reason                            VARCHAR(120),
        expires_at                               TIMESTAMPTZ,
        audit_metadata                           JSONB        NOT NULL DEFAULT '{}'::jsonb,
        created_at                               TIMESTAMPTZ  NOT NULL DEFAULT now(),
        updated_at                               TIMESTAMPTZ  NOT NULL DEFAULT now(),
        CONSTRAINT uq_dd_mandate_provider_request_id UNIQUE (provider, provider_request_id),
        CONSTRAINT chk_dd_mandate_user_id_positive CHECK (user_id > 0),
        CONSTRAINT chk_dd_mandate_bank_bin_digits CHECK (bank_bin ~ '^[0-9]{6,12}$'),
        CONSTRAINT chk_dd_mandate_encrypted_token_ref CHECK (
          encrypted_token_ref IS NULL OR encrypted_token_ref ~ '^enc:v1:'
        ),
        CONSTRAINT chk_dd_mandate_encrypted_phone CHECK (
          encrypted_phone ~ '^enc:v1:'
        ),
        CONSTRAINT chk_dd_mandate_masked_phone CHECK (
          masked_phone ~ '^\\*+[0-9]{2,4}$'
        ),
        CONSTRAINT chk_dd_mandate_masked_account CHECK (
          masked_account IS NULL OR masked_account ~ '^\\*+[0-9A-Za-z]{2,4}$'
        ),
        CONSTRAINT chk_dd_mandate_status CHECK (
          status IN (
            'PENDING',
            'ACTIVE',
            'REVOKED',
            'EXPIRED',
            'FAILED',
            'UNLINK_UNKNOWN'
          )
        ),
        CONSTRAINT chk_dd_mandate_activation_source CHECK (
          activation_source IS NULL OR activation_source IN (
            'SIGNED_REGISTER_WEBHOOK',
            'PROVIDER_STATUS_API',
            'SIGNED_WEBHOOK_AND_STATUS_API'
          )
        ),
        CONSTRAINT chk_dd_mandate_active_requires_verified_source CHECK (
          status <> 'ACTIVE' OR (
            activation_source IS NOT NULL
            AND activated_at IS NOT NULL
            AND encrypted_token_ref IS NOT NULL
          )
        ),
        CONSTRAINT chk_dd_mandate_charge_confirmation_state CHECK (
          charge_confirmation_state IN (
            'AWAITING_ACCOUNT_CONFIRMATION',
            'PROVIDER_MANAGED',
            'CONFIRMED_FOR_CURRENT_CYCLE',
            'NOT_APPLICABLE'
          )
        )
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_dd_mandate_provider_subscription_id
        ON direct_debit_mandate (provider, subscription_id)
        WHERE subscription_id IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_dd_mandate_user_status
        ON direct_debit_mandate (user_id, status, updated_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await assertSafeToRollback(
      queryRunner,
      'SELECT count(*) AS count FROM direct_debit_mandate',
      'direct_debit_mandate',
    );
    await queryRunner.query(`DROP INDEX IF EXISTS idx_dd_mandate_user_status`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS uq_dd_mandate_provider_subscription_id`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS direct_debit_mandate`);
  }
}
