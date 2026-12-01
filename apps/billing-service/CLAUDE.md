# SVC-5: Billing & Gift Coin Service Context (`apps/billing-service`)

Kế thừa quy tắc toàn dự án tại [`../../CLAUDE.md`](../../CLAUDE.md), [`../../docs/project-rules.md`](../../docs/project-rules.md) và [`../../docs/services-guide.md`](../../docs/services-guide.md). Báo cáo nghiệm thu đầy đủ Prompts 00–40 xem tại [`./IMPLEMENTATION_REPORT.md`](./IMPLEMENTATION_REPORT.md).

---

## 1. Vai trò, Ranh giới Sở hữu & Kiến trúc Cốt lõi

- **Phụ trách**: **Phúc** (`SVC-5: Billing & Gift Coin Service` — Modules `M09` & `M10`).
- **Cổng mặc định**: `3005` (`BILLING_SERVICE_PORT`, tự bảo vệ không bị ghi đè bởi `APP_PORT=3001` của `SVC-1`).
- **Database độc lập (`Database-per-Service`)**: `billing_db` (`BILLING_DATABASE_NAME=billing_db`, khóa cứng `synchronize: false` và `dropSchema: false`, lịch sử migration lưu tại `billing_migrations`).
- **Cô lập dữ liệu tuyệt đối**:
  - **CẤM** SQL `JOIN` chéo sang `user_db`, `catalog_db`, `matching_db`, `reminder_db` và **CẤM** khai báo `@ManyToOne` / ORM relation tới Entity của service khác.
  - Mọi khóa liên kết ngoài (`user_id`, `recipient_id`, `product_id`) lưu dạng scalar (`INT` / `INT[]`) kèm cột `_snapshot` JSONB bất biến.
  - Mọi giao tiếp HTTP liên service (`SVC-1..4`) **bắt buộc** đi qua `ResilientHttpService` (`@app/common`); kết nối ra cổng thanh toán/chi hộ ngoài (`payOS`) đi qua `PayosClient` + `payos-signer` (`HMAC-SHA256`), và danh sách ngân hàng / tra cứu tên chủ tài khoản đi qua `VietQR` (`GET /v2/banks`, `POST /v2/lookup`).

---

## 2. Cấu trúc Thư mục & Danh sách File Chính

- **Bootstrap & Root**:
  - `src/main.ts` — Khởi chạy microservice cổng `3005`, gắn Swagger `/docs` (`/docs/json`, `/docs/yaml`) và loại trừ `/health` khỏi tiền tố `/api/v1`.
  - `src/billing.module.ts` — Root module kết nối `ConfigModule`, `TypeOrmModule`, `BillingHttpModule`, `PaymentAdaptersModule`, `IntegrationModule`, `AdminReportingModule`, `SubscriptionModule`, `WalletModule`, `JobsModule` và chụp `rawBody` cho webhook.
  - `src/billing-health.controller.ts` — `GET /health` (`VERSION_NEUTRAL`, ngoài `/api/v1`) kiểm tra kết nối thật tới `billing_db` và trạng thái Circuit Breaker.
- **Cấu hình, Bảo mật & Tiện ích dùng chung (`src/config`, `src/common`, `src/database`)**:
  - `src/config/{app,database,security,tingee,cloudinary}.config.ts` — Xác thực biến môi trường fail-closed khi khởi động (`TINGEE` độc quyền + `CLOUDINARY` upload video nhận thưởng).
  - `src/common/guards/{jwt-auth,roles-ownership,service-auth,webhook-signature}.guard.ts` & `webhook-verifiers.ts` — Xác thực JWT HS256 (`USER`/`ADMIN`), token nội bộ theo dịch vụ (`SERVICE`) và chữ ký `HMAC-SHA512` của `TINGEE` (kèm `LEGACY_MOCK` chỉ cho local/test).
  - `src/common/utils/{mandate-crypto,log-mask,admin-redaction,structured-logger,return-url,date,transfer-content,numeric.transformer,typeorm-query}.ts` — Mã hóa `AES-256-GCM` (`enc:v1:...`), che PII/secret trên log & API Admin, chống SSRF/open-redirect, lịch ngày `Asia/Ho_Chi_Minh` kèm phép cộng Tháng Lịch thực tế (`30`/`31`/`28`/`29` ngày + `billingAnchorDay`), và sinh/trích xuất nội dung chuyển khoản cố định kèm mã đối soát (`GIFTMATCH <TEN_GOI> GM...`, `GIFTMATCH RUTCOIN WD...`).
  - `src/database/{typeorm-config.service,data-source,migration-helpers}.ts` & `src/database/migrations/1794096000000..1794096000026-*.ts` — 27 migrations chỉ mở rộng (`M001..M027`), có precheck dữ liệu và chặn `down` khi đã có dữ liệu.
- **Module M09 — Gói Dịch Vụ (`PRO` Tháng/Năm), VietQR, Direct Debit & Quản trị Ngân hàng Hợp nhất (`src/modules/subscription`, `src/modules/tingee`, `src/modules/payments`)**:
  - `subscription.controller.ts` (gồm `SubscriptionController`, `PaymentWebhookController`, `InternalSubscriptionController`, `AdminPaymentController`, `AdminSubscriptionPlanController`, `AdminDirectDebitBankController`, `AdminBankController`), `subscription.service.ts`, `subscription.repository.ts`, `subscription-entitlement.policy.ts`, `tingee-webhook.router.ts`, `payment-provider.adapter.ts`.
  - `tingee/{tingee.client,tingee-signer,tingee-http.transport,tingee.errors,tingee.types}.ts` & `payments/adapters/{tingee-payment-gateway,tingee-direct-debit,tingee-payout,tingee-error.mapper}.ts`.
- **Module M10 — Ví Gift Coin, Nhiệm vụ, Video Cloudinary, Quy đổi, Rút tiền Chi hộ Tự động & Voucher (`src/modules/wallet`)**:
  - Controllers: `wallet.controller.ts`, `reward-video.controller.ts`, `referral.controller.ts`, `voucher.controller.ts`, `admin-coin-governance.controller.ts`, `admin-lucky-spin.controller.ts`, `admin-reward-video.controller.ts`, `admin-withdrawal.controller.ts`, `tingee-payout-webhook.controller.ts`, `admin-voucher.controller.ts`.
  - Core: `coin-ledger.service.ts`, `wallet.service.ts`, `wallet.repository.ts`, `checkin-reward-policy.ts`, `recipient-completed-consumer.adapter.ts`, `cloudinary/{cloudinary-http.transport,cloudinary-video.service}.ts`.
- **Tích hợp Bền vững, Tác vụ Nền & Báo cáo Quản trị (`src/modules/integration`, `src/modules/jobs`, `src/modules/admin-reporting`)**:
  - `durable-inbox.service.ts`, `durable-outbox.service.ts`, `billing-monitoring.service.ts`.
  - `billing-jobs.controller.ts`, `billing-jobs.service.ts`, `billing-distributed-lock.service.ts`, `billing-reconciliation.service.ts`.
  - `admin-billing-reporting.{controller,service,repository}.ts`.
- **Kiểm thử & Tài liệu chuyên sâu (`test/`, `docs/`)**:
  - Toàn bộ `60` suites kiểm thử (`*.spec.ts`) đặt tập trung trong `test/` (`test/billing-test-app.ts`, `test/contract-scenario.ts`, `test/billing-contract.regression.spec.ts`, `test/billing-full-flow.e2e.spec.ts`, `test/billing-concurrency-failure.e2e.spec.ts`, `test/billing-final-verification.spec.ts`, `test/billing-full-flow.postgres.integration.spec.ts`, `test/tingee-uat.smoke.spec.ts`, `test/tingee-full-automation.e2e.spec.ts`, `test/billing-auth.e2e.spec.ts`, `test/billing-health.controller.spec.ts` + `50` suites theo cấu trúc module dưới `test/{common,config,database,modules}/**/*.spec.ts`); thư mục `src/` chỉ chứa mã nguồn sản xuất (`0` file `*.spec.ts` trong `src/`).
  - `docs/{MIGRATIONS,SECURITY,OPERATIONS_RESILIENCE,SUBSCRIPTION_RECONCILIATION,E2E_CONCURRENCY_TEST_MATRIX,TINGEE_FULL_MIGRATION_HANDOFF}.md`, `AUDIT_P00_P15_PROJECT_RULES.md`, `IMPLEMENTATION_REPORT.md`.

---

## 3. Tổng quan 117 REST Endpoints theo Nhóm Yêu cầu

Tổng cộng **117 endpoints** (`1` `GET /health` ngoài `/api/v1` + `116` endpoints dưới `/api/v1/*`), 100% có `@ApiTags` và `@ApiOperation` tiếng Việt, 0 route trùng lặp:

| Nhóm Requirement | Số lượng | Đường dẫn chính | Actor / Guard |
|---|---:|---|---|
| **Health & OpenAPI** | `1` (+ `/docs`) | `GET /health` (ngoài `/api/v1`), `GET /docs`, `GET /docs/json` | Public |
| **`S01–S16` (+ Webhooks)** | `20` | `/api/v1/subscriptions/{plans,me,checkout,checkout/:orderId,direct-debit/*,trial,change-plan,cancel,auto-renew,payment-method}`, `/api/v1/payments/{history,:paymentId/receipt,:paymentId/status,tingee/gateway-webhook,tingee/direct-debit-webhook,tingee/payout-webhook,webhook}` | Public / `@UserOwned` / `@UserAuth` / `@SignedWebhook` |
| **`W01–W07`** | `10` | `/api/v1/wallet`, `/ledger`, `/checkin/status`, `/checkin`, `/lucky-spin/{config,rewards,history}`, `POST /lucky-spin`, `/product-views/{start,:sessionId/complete}` | Public (config/rewards) / `@UserOwned` / `@UserAuth` |
| **`V01–V05`** | `5` | `GET /api/v1/videos/feed`, `POST /videos/:videoId/view-sessions`, `POST /videos/view-sessions/:sessionId/{heartbeat,claim}`, `GET /wallet/video-rewards/status` | Public (`feed`) / `@UserAuth` |
| **`R01–R03`** | `3` | `GET /api/v1/referrals/me`, `POST /referrals/apply`, `GET /referrals/history` | `@UserAuth` |
| **`C01–C02`** | `2` | `GET /api/v1/wallet/conversion-rate`, `POST /api/v1/wallet/conversion/quote` | `@UserAuth` |
| **`B01–B04`** | `4` | `GET /api/v1/wallet/bank-accounts/supported-banks`, `GET / POST / DELETE /api/v1/wallet/bank-accounts(/:id)` | `@UserAuth` |
| **`X01–X03`** | `3` | `POST / GET /api/v1/wallet/withdrawals`, `GET /wallet/withdrawals/:id` | `@UserAuth` |
| **`Q01–Q04`** | `4` | `GET /api/v1/vouchers`, `GET /vouchers/me`, `GET /vouchers/:id`, `POST /vouchers/:id/redeem` | Public / `@UserAuth` |
| **`D5` (Internal/Saga)** | `5` | `POST /api/v1/wallet/{deduct,refund,events/recipient-completed}`, `POST /internal/referrals/eligible-event`, `POST /internal/subscriptions/renew` (+ outbound `PATCH /api/v1/internal/users/:userId/subscription-tier` sang `SVC-1`) | `@ServiceOnly` / `@ServiceAuth` |
| **`A01–A42` + Admin Enhancements + Ops Addenda** | `60` | `/api/v1/admin/{subscription-plans,banks,banks/bulk,direct-debit/banks,coin-settings,coin-conversion-rules,withdrawal-settings,lucky-spin/*,reward-videos,reward-videos/upload,video-reward-settings,withdrawals/*,vouchers/*,voucher-redemptions,payments,subscriptions,referrals,wallets,wallet/ledger,billing/*}` | `@AdminAuth` |

> Danh mục chi tiết từng endpoint (Method, Path, DTO, Error Codes, Gateway status) xem tại Mục 4 & Mục 5 của [`./IMPLEMENTATION_REPORT.md`](./IMPLEMENTATION_REPORT.md) và hướng dẫn bàn giao Tingee/Cloudinary tại [`./docs/TINGEE_FULL_MIGRATION_HANDOFF.md`](./docs/TINGEE_FULL_MIGRATION_HANDOFF.md).

---

## 4. Bảng Dữ liệu (`billing_db`) & 27 Safe Migrations (`M001..M027`)

- **9 bảng gốc (`init-multi-db.sql`)**: `subscription_plan`, `user_subscription`, `payment_transaction`, `user_wallet`, `coin_ledger`, `daily_checkin`, `lucky_spin_reward`, `lucky_spin_log`, `product_view_session` (+ `coin_package_order` bảo toàn DDL).
- **Bảng mở rộng qua Migrations `M001..M027`**: `idempotency_record`, `coin_reservation`, `inbox_message`, `outbox_event`, `billing_audit_log` (append-only trigger), `supported_bank` (`supports_withdrawal`, `supports_auto_renew`, `deleted_at`), `direct_debit_mandate`, `subscription_renewal_attempt`, `lucky_spin_config`, `video_reward_settings`, `reward_video` (`reward_coin`, `cloudinary_public_id`, `deleted_at`), `reward_video_session` (`uq_reward_video_session_once_per_user_video`), `referral_reward_config`, `referral_code_mapping`, `referral_reward_record`, `coin_conversion_rule`, `coin_conversion_quote`, `user_bank_account`, `coin_withdrawal_request`, `coin_payout_transaction`, `withdrawal_auto_reject_job_lease`, `voucher`, `voucher_code`, `user_voucher`, `voucher_redemption`, `coin_settings`, `withdrawal_settings`, `billing_failed_event_queue`, `billing_job_lock`, `billing_job_execution_log`.
- **2 view đối soát chỉ đọc (`M006`)**: `v_billing_wallet_reconciliation`, `v_billing_payment_reconciliation`.
- **Bất biến ví & sổ cái**: `coin_balance = available_coin + locked_coin` (`available_coin` là cột `GENERATED ALWAYS`), `coin_ledger.amount <> 0`, thao tác `LOCK`/`UNLOCK` ghi qua `coin_reservation` (không tạo dòng ledger `0`), mọi cập nhật số dư khóa dòng `SELECT ... FOR UPDATE`.

---

## 5. Danh mục Biến Môi trường (Chỉ nêu tên biến — KHÔNG lưu giá trị bí mật)

- **Cổng & Ứng dụng**: `NODE_ENV`, `BILLING_SERVICE_PORT` (`3005`), `BILLING_HEALTH_DB_TIMEOUT_MS`, `BILLING_RETURN_URL_ALLOWED_HOSTS`, `BILLING_REWARD_VIDEO_ALLOWED_HOSTS` (mặc định mở `cdn.giftmatch.vn`, `res.cloudinary.com`), `BILLING_BACKGROUND_WORKERS_ENABLED`.
- **Cloudinary Video Upload (`M10` Reward Videos)**: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_REWARD_VIDEO_FOLDER` (`giftmatch/reward-videos`), `CLOUDINARY_MAX_VIDEO_BYTES` (`104857600`), `CLOUDINARY_TIMEOUT_MS` (`60000`).
- **Database (`billing_db`)**: `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `BILLING_DATABASE_NAME` (`billing_db`), `BILLING_DATABASE_MIGRATIONS_RUN` (`false`), `BILLING_DATABASE_MAX_CONNECTIONS`, `BILLING_DATABASE_CONNECT_TIMEOUT_MS`, `BILLING_DATABASE_STATEMENT_TIMEOUT_MS`, `DATABASE_SSL_ENABLED`, `DATABASE_REJECT_UNAUTHORIZED`, `DATABASE_CA`, `DATABASE_KEY`, `DATABASE_CERT`.
- **Xác thực, Nội bộ & Mã hóa At-Rest (`AES-256-GCM`)**: `AUTH_JWT_SECRET`, `BILLING_INTERNAL_SERVICE_TOKENS`, `BILLING_OUTBOUND_SERVICE_TOKEN`, `BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS` (chỉ local dev), `BILLING_MANDATE_ENCRYPTION_KEY`, `BILLING_BANK_ACCOUNT_ENCRYPTION_KEY`, `BILLING_VOUCHER_ENCRYPTION_KEY`.
- **Liên kết Microservices**: `USER_SERVICE_URL` (`:3001`), `CATALOG_SERVICE_URL` (`:3002`), `MATCHING_SERVICE_URL` (`:3003`), `REMINDER_SERVICE_URL` (`:3004`), `BILLING_SERVICE_URL` (`:3005`), `BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED`.
- **Provider Thanh toán & Chi hộ (`Tingee` độc quyền — đã gỡ bỏ `SePay` / `PayOS`)**: `TINGEE_ENV` (`uat` | `production`), `TINGEE_BASE_URL`, `TINGEE_API_VERSION`, `TINGEE_ALLOWED_HOSTS`, `TINGEE_CLIENT_ID`, `TINGEE_SECRET_TOKEN`, `TINGEE_WEBHOOK_CLIENT_ID`, `TINGEE_WEBHOOK_SECRET_TOKEN`, `TINGEE_TIMEOUT_MS`, `TINGEE_MAX_RETRIES`, `TINGEE_TRANSFER_CONTENT_PREFIX`, `TINGEE_VIETQR_ENABLED`, `TINGEE_VIETQR_BANK_NAME`, `TINGEE_VIETQR_BANK_BIN`, `TINGEE_VIETQR_ACCOUNT_NUMBER`, `TINGEE_PAYOUT_ENABLED`, `TINGEE_PAYOUT_AUTO_ON_APPROVE`, `TINGEE_PAYOUT_BANK_BIN`, `TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER`, `BILLING_WEBHOOK_MAX_BODY_BYTES`, `BILLING_WEBHOOK_MAX_AGE_SECONDS`, `BILLING_WEBHOOK_MAX_FUTURE_SKEW_SECONDS`.
- **Cổng Phê duyệt Chính sách Rủi ro Cao (Fail-Closed mặc định `false`)**: `BILLING_TRIAL_ENABLED`, `BILLING_CHANGE_PLAN_PRORATION_POLICY`, `BILLING_PAID_SPIN_POLICY_APPROVED`, `BILLING_VIDEO_REWARD_POLICY_APPROVED`, `BILLING_REFERRAL_REWARD_POLICY_APPROVED`, `BILLING_WITHDRAWABLE_POLICY_ENABLED`, `BILLING_WITHDRAWAL_POLICY_APPROVED`, `BILLING_PROMO_CASHOUT_POLICY_APPROVED`.

---

## 6. Lệnh Kiểm chứng, Triển khai & Handoff Nhanh

```powershell
# 1. Kiểm tra ESLint (chỉ fix trong phạm vi Billing) & kiểm tra toàn repo
npx eslint --fix "apps/billing-service/**/*.ts"
npm run lint

# 2. Biên dịch riêng Billing và toàn bộ 6 ứng dụng
npm run build:billing
npm run build

# 3. Chạy toàn bộ Unit / Contract / Full-Flow / Concurrency / Final Verification Tests
npm test

# 4. Chạy Migration an toàn cho billing_db (Windows PowerShell bắt buộc dùng npm.cmd)
npm.cmd run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:show
npm.cmd run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:run
```

- **Lưu ý cho Frontend (FE) & Gateway**:
  - Mọi request của người dùng gửi `Authorization: Bearer <accessToken>` (không tự dựa vào `x-user-id` giả mạo); các thao tác ghi tiền/Coin/Voucher/Rút tiền nên kèm `Idempotency-Key` (UUID v4).
  - Sau khi thanh toán VietQR hoặc ủy quyền Direct Debit, FE **không bao giờ** tự kích hoạt gói từ `returnUrl`; luôn gọi `GET /api/v1/subscriptions/checkout/:orderId`, `GET /api/v1/payments/:paymentId/status` hoặc `GET /api/v1/subscriptions/direct-debit/status` để nhận trạng thái đã xác thực từ DB/webhook.
  - Các nhóm route `/api/v1/videos/*`, `/api/v1/referrals/*`, `/api/v1/vouchers/*` và `/api/v1/admin/*` cần **Phong** bổ sung vào bảng định tuyến `apps/api-gateway` trước khi FE gọi qua cổng `:8080` (xem chi tiết tại [`./IMPLEMENTATION_REPORT.md`](./IMPLEMENTATION_REPORT.md)).
