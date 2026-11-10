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
npx jest apps/billing-service/src/database/billing-migrations.static.spec.ts

# Up/down trên DATABASE TẠM billing_mig_test_<ts> (cần Postgres local và quyền CREATEDB; DB tạm bị xoá sau test)
$env:BILLING_DB_MIGRATION_TEST='true'; npx jest apps/billing-service/src/database/billing-migrations.integration.spec.ts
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

