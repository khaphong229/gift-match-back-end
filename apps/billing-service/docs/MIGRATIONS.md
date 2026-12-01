# Billing (SVC-5) — Migration billing_db

Tài liệu triển khai migration **chỉ cho `billing_db`**. Không sửa `docker/postgres/init-multi-db.sql` và không sửa tooling ở root.

> Tài liệu nguồn `Phuc_GiftMatch_01_BACKEND_ChiTiet(1).md` **không có trong repo**. Danh sách bảng P2/P3 chi tiết (18 bảng) chưa được cung cấp, nên tài liệu này chỉ nêu nhóm chức năng, không tự đặt tên bảng.

## 1. Nguyên tắc

- Schema gốc gồm 9 bảng do `init-multi-db.sql` tạo. Migration chỉ **thêm** bảng, cột, index, constraint hoặc view.
- **Không** đổi tên, **không** xoá bảng/cột gốc. `coin_balance` (legacy) giữ nguyên ý nghĩa là **tổng** số Coin.
- `synchronize: false` luôn bật cứng. Bảng lịch sử migration là `billing_migrations`. Mỗi migration chạy trong một transaction riêng (`migrationsTransactionMode: 'each'`).
- Mọi CHECK/UNIQUE mới đều được **kiểm tra dữ liệu trước khi thêm** (`assertNoViolations`). Nếu có dòng vi phạm, migration dừng và rollback, **không tự sửa dữ liệu**.
- Lệnh `down` **từ chối chạy** (`BILLING_MIGRATION_DOWN_REFUSED`) nếu bảng hoặc cột mới đã có dữ liệu, để không xoá dữ liệu production.
- Không backfill nghiệp vụ: không tự kích hoạt PRO cho user 2, không cộng thưởng recipient cũ, không tạo ledger "số dư mở đầu". Các chênh lệch chỉ được báo qua view đối soát (read-only).

## 2. Migration map theo module

| # | Migration | Module | Nội dung |
|---|---|---|---|
| M001 | `1794096000000-BillingIdempotencyFoundation` | Core | Bảng `idempotency_record`: UNIQUE(scope, idempotency_key), fingerprint SHA-256, trạng thái/response, TTL, version. Index theo owner và status/expires |
| M002 | `1794096000001-BillingWalletReservation` | M10 Wallet | `user_wallet`: thêm `locked_coin`, `available_coin` (GENERATED = coin_balance − locked_coin), `version` và CHECK. Bảng `coin_reservation` (LOCK/UNLOCK/CAPTURE). Index cho `coin_ledger`, `lucky_spin_log`, `product_view_session` |
| M003 | `1794096000002-BillingPaymentSnapshot` | M09 Payment | `payment_transaction`: thêm `currency`=VND, `plan_snapshot`, `idempotency_key` + `request_fingerprint` (UNIQUE một phần theo user), `expires_at`, `version`, `deleted_at`, CHECK amount ≥ 0 và các index owner/status/date. `user_subscription`: thêm `version` và index. `subscription_plan`: thêm `version`, `deleted_at`, CHECK price/cycle |
| M004 | `1794096000003-BillingInboxOutbox` | Integration | `inbox_message` có UNIQUE(source, message_id) để mỗi sự kiện provider chỉ được nhận một lần (kèm `signature_verified`, `payload_hash`). `outbox_event` có `dedupe_key` UNIQUE, retry/attempts |
| M005 | `1794096000004-BillingAuditLog` | Audit | `billing_audit_log` append-only, có trigger chặn UPDATE/DELETE/TRUNCATE |
| M006 | `1794096000005-BillingReconciliationViews` | Đối soát | `v_billing_wallet_reconciliation`, `v_billing_payment_reconciliation` (chỉ đọc) |
| M007 | `1794096000006-BillingSupportedBank` | M09 Direct Debit | Bảng `supported_bank` (`bank_bin` VARCHAR(16) UNIQUE giữ chữ số `0` đầu, `provider_supported`, `verified_at`, `source`, `enabled`, `display_order`, `version`, `audit_metadata`, CHECK không cho phép `provider_supported=true` khi `verified_at IS NULL`) |
| M008 | `1794096000007-BillingDirectDebitMandate` | M09 Direct Debit | Bảng `direct_debit_mandate` (Schema F3: `user_id` INT scalar, `provider_request_id` UNIQUE, `subscription_id` UNIQUE partial, `encrypted_token_ref` & `encrypted_phone` CHECK `^enc:v1:` AES-256-GCM at-rest, `masked_phone`, `masked_account`, `bank_bin` VARCHAR(16), `status`, `activation_source`, `requires_account_confirmation_per_charge`, `charge_confirmation_state`, `requires_reconciliation`) |
| M009 | `1794096000008-BillingSubscriptionRenewalAttempt` | M09 Auto-Renew | Bảng `subscription_renewal_attempt` (`subscription_id`, `user_id` scalar, `plan_id`, `mandate_id`, `billing_period_key`, `attempt`, `provider_request_id`, UNIQUE(`subscription_id`, `billing_period_key`, `attempt`), UNIQUE(`provider`, `provider_request_id`), partial UNIQUE `uq_sub_renewal_one_success_per_period` `WHERE status = 'SUCCEEDED'`, partial UNIQUE `uq_sub_renewal_one_active_in_progress_per_period` `WHERE status IN ('IN_PROGRESS', 'UNCERTAIN_PENDING_RECONCILE')`, lease/worker lock & `next_retry_at`) |
| M010 | `1794096000009-BillingLuckySpinConfigAndIdempotency` | M10 Lucky Spin | Bảng `lucky_spin_config` (free spins/ngày, paid cost, max paid/ngày, enabled, version) và cột `idempotency_key` + partial UNIQUE(`user_id`, `idempotency_key`) trên `lucky_spin_log` |
| M011 | `1794096000010-BillingProductViewSessionIndexes` | M10 Product View | Index `idx_product_view_session_user_date_rewarded` và `idx_product_view_session_user_product_date` trên `product_view_session` |
| M012 | `1794096000011-BillingRewardVideoAndSettings` | M10 Reward Video | Bảng `video_reward_settings` (versioned settings, partial UNIQUE `uq_video_reward_settings_single_active`), `reward_video` (metadata URL + `aspect_ratio = '9:16'`, `duration_seconds > 0`, `status`, `version`), và `reward_video_session` (`reward_snapshot JSONB` bất biến khi pause/unpublish) |
| M013 | `1794096000012-BillingReferralAndRewardRecord` | M10 Referral | Bảng `referral_reward_config` (versioned config, mặc định `enabled=false` / `POLICY_BLOCKED`), `referral_code_mapping` (`user_id` scalar -> `referral_code` UNIQUE), và `referral_reward_record` (`referrer_user_id <> referred_user_id`, UNIQUE(`referred_user_id`, `reward_stage`), partial UNIQUE `uq_referral_reward_event_id`) |
| M014 | `1794096000013-BillingCoinConversionRuleAndQuote` | M10 Coin Conversion | Bảng `coin_conversion_rule` (versioned `effective_at`, `coin_unit`/`vnd_unit` BIGINT, `rounding_mode = 'FLOOR'`, `min_coin_amount`/`max_coin_amount`, `fee_type`/`flat_fee_vnd`/`fee_bps`, `withdrawable_policy_enabled = FALSE` fail-closed, `auto_reject_enabled = FALSE`, `pending_auto_reject_after_hours`) và `coin_conversion_quote` (`user_id` scalar, `rate_version`, `gross_vnd`/`fee_vnd`/`net_vnd`, `rule_snapshot` JSONB, `expires_at`, partial UNIQUE(`user_id`, `idempotency_key`)) |
| M015 | `1794096000014-BillingUserBankAccount` | M10 Bank Account | Bảng `user_bank_account` (`user_id` scalar, `bank_bin` VARCHAR(16) giữ chữ số `0` đầu, `bank_name`, `account_name`, `account_number_encrypted` CHECK `^enc:v1:` AES-256-GCM, `account_number_hash` HMAC-SHA256, `account_last4`, `masked_account`, `is_verified = FALSE` mặc định, xóa mềm `disabled_at` bảo toàn lịch sử đối soát) |
| M016 | `1794096000015-BillingCoinWithdrawalAndPayout` | M10 Withdrawal | Bảng `coin_withdrawal_request` (`user_id` scalar, `quote_id` UNIQUE, `bank_account_id`, `reservation_id` UNIQUE FK tới `coin_reservation`, snapshot tỷ giá/phí + snapshot ngân hàng bất biến, `timeline`, `reject_reason`, `pending_expire_at`, trạng thái `AUTO_REJECTED`, partial UNIQUE(`user_id`, `idempotency_key`)), `coin_payout_transaction` (lưu lịch sử lệnh chi trả ngân hàng), và `withdrawal_auto_reject_job_lease` (khóa điều phối DB multi-instance cho tiến trình auto-reject `PENDING` quá hạn) |
| M017 | `1794096000016-BillingVoucherAndRedemption` | M10 Voucher | Bảng `voucher` (CRUD Admin, `source_type` INTERNAL/THIRD_PARTY kèm `partner_license_ref`, tồn kho `total_quantity`/`available_quantity`/`issued_count`/`redeemed_count` >= 0, `audit_trail` trước/sau, `version`), `voucher_code` (`code_fingerprint` HMAC-SHA256 UNIQUE toàn cục, `code_encrypted` AES-256-GCM `enc:v1:...`, `masked_code`), `user_voucher` và `voucher_redemption` (`user_id` scalar, snapshot quyền lợi/điều kiện cam kết bất biến) |
| M018 | `1794096000017-BillingSubscriptionPlanAdminConfig` | M09 Admin Plans | Bổ sung `tier` (`FREE`/`PLUS`/`PRO`), `trial_days` (`0..365`), `effective_at` (`TIMESTAMPTZ`), `created_by_admin_id`, `updated_by_admin_id`, `audit_trail` (`JSONB`), `updated_at`, CHECK `price = trunc(price)` và partial UNIQUE `uq_subscription_plan_active_tier_cycle` trên `subscription_plan` |
| M019 | `1794096000018-BillingSupportedBankAdminGovernance` | M09 Admin Direct Debit Banks | Bổ sung `note`, `existing_mandate_policy` (`PAUSE_RENEWAL_NOTIFY_USER` / `ALLOW_EXISTING_ACTIVE_MANDATES`), `audit_trail` (`JSONB`), CHECK chặn bật ngân hàng chưa có chứng nhận Direct Debit (`enabled = true` bắt buộc `provider_supported = true`, `verified_at IS NOT NULL`, nguồn chứng nhận Direct Debit; cấm suy diễn từ `GET /v1/get-banks`) trên `supported_bank` |
| M020 | `1794096000019-BillingAdminCoinAndWithdrawalSettings` | M10 Admin Coin, Conversion & Withdrawal Governance | Bảng `coin_settings` (versioned `effective_at` hợp nhất Check-in/Streak, Referral, Lucky Spin; mặc định Referral & Paid Spin fail-closed), bảng `withdrawal_settings` (versioned `effective_at`, `min_coin_amount` / `max_coin_amount` / `daily_max_coin` / `daily_max_count` / `cooldown_seconds` / `auto_reject_enabled` / `pending_auto_reject_after_hours`, mặc định `withdrawable_policy_enabled = FALSE` fail-closed), và mở rộng `coin_conversion_rule` hỗ trợ khoảng hiệu lực `[effective_at, expires_at)` không chồng lấn + chế độ làm tròn số nguyên (`FLOOR` / `HALF_UP` / `CEIL`) |
| M021 | `1794096000020-BillingAdminLuckySpinGovernance` | M10 Admin Lucky Spin | Mở rộng `lucky_spin_config` (`name`, `daily_free_spins`, `effective_at`, `created_by_admin_id`, `updated_by_admin_id`, `published_by_admin_id`, `change_reason`, `audit_trail`, partial UNIQUE `uq_lucky_spin_config_single_draft`), mở rộng `lucky_spin_reward` (`name`, `voucher_id`, CHECK `probability_weight > 0` và ràng buộc `COIN > 0` / `EXTRA_SPIN > 0` / `VOUCHER` / `NONE = 0`), bổ sung index thống kê `idx_lucky_spin_log_stats_date_version` |
| M022 | `1794096000021-BillingAdminReportingAuditIndexes` | M09/M10 Admin Dashboard, Reporting & Audit | Bổ sung các chỉ mục truy vấn báo cáo/lọc phân trang trên `billing_audit_log` (`created_at DESC, id DESC`, `action, created_at DESC`, `request_id`), `payment_transaction` (`status, created_at DESC`, `paid_at DESC`), `user_subscription` (`status, created_at DESC`), `referral_reward_record` (`status, created_at DESC`) và `coin_ledger` (`created_at DESC, id DESC`, `reason_code, created_at DESC`) |
| M023 | `1794096000022-BillingIntegrationOutboxJobsAndLocks` | Integration, Jobs & Resilience | Mở rộng `inbox_message` (`event_fingerprint` partial UNIQUE, `next_retry_at`, `max_attempts`, `locked_by`, `locked_until`, `request_id`, `updated_at`), mở rộng `outbox_event` (`next_retry_at`, `max_attempts`, `locked_by`, `last_status_code`, `failure_category`, `request_id`), tạo bảng `billing_failed_event_queue` (persistent failed-event queue cho lỗi 4xx/poison/quá hạn retry) và `billing_job_lock` + `billing_job_execution_log` (khóa phân tán có `fence_token` và lịch sử thực thi job) |
| M024 | `1794096000023-BillingPayoutTransactionSchemaReconciliation` | M10 Payout Reconciliation & Ledger | Bổ sung idempotent các cột đối soát chi hộ tự động bị thiếu trên `coin_payout_transaction` (`beneficiary_snapshot`, `provider_payload`, `error_code`, `error_message`, `idempotency_key` kèm partial UNIQUE `uq_coin_payout_transaction_idempotency_key`, `initiated_at`, `completed_at`, index `idx_coin_payout_transaction_reconcile_pending`), đồng bộ không phá hủy dữ liệu lịch sử từ `recipient_snapshot`/`failure_code`/`failure_message`, bổ sung `coin_ledger.metadata` (`JSONB` nullable) cho quyết toán rút tiền (`PAID`), mở rộng `chk_billing_audit_log_actor_type` (`SYSTEM_JOB`, `WEBHOOK`) + độ rộng cột định danh trên `billing_audit_log`, và đồng bộ `billing_job_lock.updated_at` + `billing_job_execution_log` |
| M025 | `1794096000024-BillingSupportedBankUnifiedFlagsAndSoftDelete` | M09/M10 Unified Supported Banks | Mở rộng bảng `supported_bank` với 2 cờ độc lập `supports_withdrawal BOOLEAN NOT NULL DEFAULT true` (rút tiền) và `supports_auto_renew BOOLEAN NOT NULL DEFAULT false` (Direct Debit), thêm `deleted_at TIMESTAMPTZ`, và nới điều kiện constraint chứng nhận Direct Debit để chỉ bắt buộc khi `enabled = true AND supports_auto_renew = true` (cho phép bật ngân hàng chỉ phục vụ rút tiền mà không vướng chứng nhận Direct Debit) |
| M026 | `1794096000025-BillingSubscriptionPlanProStandardization` | M09 Pro Plan Standardization | Chuẩn hóa không phá hủy trên `subscription_plan`: giữ nguyên `FREE`, vô hiệu hóa an toàn gói `PLUS_MONTHLY` (`is_active = false`, bảo toàn 100% snapshot giao dịch lịch sử), và đảm bảo 2 gói trả phí chuẩn `PRO_MONTHLY` (`30` ngày, `tier = 'PRO'`) & `PRO_YEARLY` (`365` ngày, `tier = 'PRO'`) luôn sẵn sàng |
| M027 | `1794096000026-BillingRewardVideoPerVideoCoinAndLifetimeUnique` | M10 Reward Video Cloudinary & Lifetime Once | Mở rộng `reward_video` thêm `reward_coin INT` (`CHECK (reward_coin IS NULL OR reward_coin > 0)`), `cloudinary_public_id VARCHAR(255)`, `deleted_at TIMESTAMPTZ` kèm index lọc video active; thêm partial UNIQUE index `uq_reward_video_session_once_per_user_video` trên `reward_video_session (user_id, video_id) WHERE is_rewarded = TRUE` đảm bảo 1 user chỉ nhận xu tối đa 1 lần trọn đời cho mỗi video |
| M029 | `1794096000028-BillingLuckySpinMultipleDraftWheels` | M10 Admin Lucky Spin — Nhiều vòng quay | Gỡ partial UNIQUE `uq_lucky_spin_config_single_draft` để Admin chuẩn bị nhiều vòng quay `DRAFT` song song (giới hạn tối đa 4 bản nháp ở tầng service, `PUBLISHED` vẫn duy nhất), bổ sung index `idx_lucky_spin_config_draft_version`; `down()` từ chối rollback khi đang có hơn 1 bản nháp |
| M030 | `1794096000029-BillingRewardVideoDetectedAspectRatio` | M10 Reward Video — Tự nhận diện tỉ lệ khung hình | Nới `chk_reward_video_aspect_ratio` từ cố định `'9:16'` sang định dạng `W:H` (số nguyên dương) để lưu tỉ lệ thực tế đọc từ video gốc; service chỉ chấp nhận video dọc/vuông (W ≤ H); `down()` từ chối rollback khi còn video có tỉ lệ khác `9:16` |
| M031 | `1794096000030-BillingLuckySpinWheelSoftDelete` | M10 Admin Lucky Spin — Xóa vòng quay | Bổ sung `deleted_at TIMESTAMPTZ` và partial index `idx_lucky_spin_config_active_version` trên `lucky_spin_config` để Admin xóa an toàn cả vòng quay `DRAFT` lẫn `PUBLISHED`/`ARCHIVED` mà không vi phạm khóa ngoại `lucky_spin_log` |
| M032 | `1794096000031-BillingProductViewMultiTurnPerDay` | M10 Lướt Quà Nhận Xu — 5 lượt lũy tiến/ngày | Gỡ partial UNIQUE `uq_product_view_session_rewarded_once_per_day` trên `product_view_session` để hỗ trợ 5 lượt lướt quà nhận xu lũy tiến mỗi ngày không phụ thuộc số lượng sản phẩm riêng biệt; `down()` từ chối rollback nếu đã có nhiều phiên thưởng trên cùng sản phẩm trong ngày |
| M033 | `1794096000032-BillingRewardVideoOncePerDayPerUser` | M10 Reward Video — 1 lần / tài khoản / ngày | Thay `uq_reward_video_session_once_per_user_video` bằng `uq_reward_video_session_once_per_user_video_day` trên `(user_id, video_id, watch_date) WHERE is_rewarded = TRUE` để mỗi tài khoản nhận xu tối đa 1 lần/ngày cho mỗi video và sang ngày mới được xem lại nhận xu; `down()` kiểm tra an toàn trước khi khôi phục ràng buộc trọn đời |
| M034 | `1794096000033-BillingPayosVietqrAndRenewalReminder` | M09/M10 payOS, VietQR & Renewal Reminder | Bổ sung không phá hủy `payment_transaction.payos_order_code` (partial UNIQUE), `user_subscription.renewal_reminder_sent_at` & `renewal_reminder_for_expires_at` + index vòng đời hết hạn, chuyển default provider sang `PAYOS`/`VIETQR`, nới `chk_supported_bank_source` và giữ nguyên toàn bộ dữ liệu/bảng lịch sử Tingee & Direct Debit |

**Hoãn sang prompt chức năng tương ứng** (mỗi nhóm một migration riêng, không gộp): Direct Debit, Renewal, Video reward, Referral, Withdrawal, Voucher, Lucky Spin mở rộng.

## 3. Mô hình ví sau M002 (chống cộng trùng)

```
coin_balance (tổng, legacy) = available_coin + locked_coin
available_coin = GENERATED (coin_balance - locked_coin)   -- không thể lệch
CHECK 0 <= locked_coin <= coin_balance
```

| Thao tác | user_wallet | coin_reservation | coin_ledger |
|---|---|---|---|
| LOCK X | `locked_coin += X` | INSERT ACTIVE (amount X > 0) | **không ghi** (tổng không đổi) |
| UNLOCK | `locked_coin -= X` | status = RELEASED/EXPIRED, `released_at` | **không ghi** |
| CAPTURE/PAYOUT | `coin_balance -= X`, `locked_coin -= X` | status = CAPTURED, `capture_ledger_id` | 1 dòng `amount = -X` (≠ 0) |

Nhờ vậy không bao giờ phát sinh ledger có `amount = 0`, đúng với CHECK gốc `amount <> 0`. Mọi thao tác phải chạy trong transaction và dùng `SELECT ... FOR UPDATE` trên `user_wallet`; phần này sẽ được triển khai ở prompt ví.

## 4. Lệnh chạy

TypeORM CLI dùng DataSource riêng của Billing: `apps/billing-service/src/database/data-source.ts`. DataSource này đọc `DATABASE_HOST/PORT/USERNAME/PASSWORD` và `BILLING_DATABASE_NAME` (mặc định `billing_db`). Nó **không** dùng `DATABASE_NAME`.

Dùng script `typeorm` có sẵn ở root (không sửa root):

```bash
# bash / Git Bash
npm run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:show
npm run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:run
npm run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:revert
```

```powershell
# Windows PowerShell: BẮT BUỘC dùng npm.cmd, vì npm.ps1 nuốt mất dấu "--" khiến --dataSource bị bỏ qua
npm.cmd run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:show
```

> [!CAUTION]
> `migration:show` / `migration:run` sẽ **tạo bảng `billing_migrations`** nếu chưa có. Không chạy vào `billing_db` có dữ liệu thật khi chưa có phê duyệt quy trình, chưa backup và chưa xem trước kết quả trên bản sao.

Quy trình đề xuất [ĐỀ XUẤT]:

1. Backup `billing_db`.
2. Chạy trên bản sao, với `BILLING_DATABASE_NAME=<bản sao>`.
3. Xem lại kết quả và các view đối soát.
4. Có phê duyệt, rồi mới chạy trên `billing_db`.

Muốn tự chạy migration khi khởi động app thì đặt `BILLING_DATABASE_MIGRATIONS_RUN=true`; mặc định là tắt.

## 5. Kiểm thử

```powershell
# Static (luôn chạy trong npm test): thứ tự/tên migration, không DROP/TRUNCATE/DELETE bảng gốc, không backfill
npx jest apps/billing-service/test/database/billing-migrations.static.spec.ts

# Up/down trên DATABASE TẠM billing_mig_test_<ts> (cần Postgres local và quyền CREATEDB; DB tạm bị xoá sau test)
$env:BILLING_DB_MIGRATION_TEST='true'; npx jest apps/billing-service/test/database/billing-migrations.integration.spec.ts
```

## 6. Đối soát read-only (không tự sửa)

```sql
-- Ví: số dư không giải thích được bằng ledger (seed gốc: user 1 = 120, user 2 = 500 không có ledger)
SELECT * FROM v_billing_wallet_reconciliation
WHERE unexplained_balance <> 0 OR locked_mismatch <> 0 OR last_balance_mismatch;

-- Thanh toán: lệch số tiền hoặc đã trả nhưng chưa có subscription ACTIVE
SELECT * FROM v_billing_payment_reconciliation
WHERE amount_mismatch OR paid_without_active_subscription;
```

Việc so khớp tier người dùng ở SVC-1 (`user_db`) với `user_subscription` **không thể JOIN chéo DB**. Phải đối soát qua API/kịch bản riêng sau khi được phê duyệt.

## 7. Việc cần phối hợp

- Entity TypeORM của `user_wallet`, `payment_transaction`, `user_subscription`, `subscription_plan` sẽ được bổ sung các cột mới ở prompt chức năng, **sau khi** migration được phê duyệt chạy. Đến lúc đó, smoke drift test của Prompt 02 sẽ báo cột thừa nếu DB đã migrate mà entity chưa cập nhật.
- Policy chưa chốt: một user có được nhiều subscription ACTIVE không, TTL của idempotency, và cách xử lý số dư seed không có ledger.

