# Báo Cáo Audit & Sửa Lỗi Thực Tế Prompts 00–15 (`SVC-5: Billing Service`)

- **Ngày thực hiện**: `2026-11-09`
- **Nhánh làm việc**: `Phuc`
- **Phạm vi được phép ghi**: Chỉ trong `apps/billing-service/**`
- **Các thành phần chỉ đọc (Read-only)**: `apps/api-gateway`, `apps/user-service`, `apps/catalog-service`, `apps/matching-service`, `apps/reminder-service`, `libs/common`, `docker/`, `docs/`, `package.json`, `docker-compose.yaml`, `env-example-relational`

---

## PHẦN A — BASELINE & KIỂM KÊ PROMPTS 00–15

### 1. Snapshot Git & Tài Liệu Nguồn Trước Khi Sửa

- **Nhánh hiện tại**: `Phuc`
- **Working tree ban đầu**:
  - `git status --short`: trống (clean)
  - `git diff --name-only`: trống
  - `git diff --cached --name-only`: trống
- **Lịch sử commit Prompts 00–15 trên nhánh `Phuc`**:
  - `c8c1b00`: `refactor(billing): modularize controllers and preserve contracts` (P00–P01)
  - `ca7c772`: `feat(billing): connect billing_db with typeorm entities` (P02)
  - `a66838d`: `feat(billing): add safe migrations for billing_db` (P03)
  - `2da5218`: `feat(billing): enforce jwt, service and webhook auth guards` (P04)
  - `0947f7c`: `feat(billing): add atomic coin ledger service` (P05)
  - `dd90837`: `feat(billing): implement wallet and ledger read APIs` (P06)
  - `1f1de8a`: `feat(billing): persist daily check-in in billing_db` (P07)
  - `c5da5a7`: `feat(billing): harden matching deduct and refund saga` (P08)
  - `db764f9`: `feat(billing): persist recipient completed coin reward` (P09)
  - `2c459dc`: `feat(billing): add tingee open api client and signer` (P10)
  - `f91beeb`: `feat(billing): load subscription plans and me from db` (P11)
  - `52c97f2`: `feat(billing): harden subscription checkout and order verification` (P12)
  - `ef96e35`: `feat(billing): add tingee gateway and direct debit adapters` (P13)
  - `f52ffeb`: `feat(billing): handle signed tingee gateway webhooks` (P14)
  - `a10673a`: `feat(billing): add direct debit supported banks query` (P15)
- **Tài liệu đã kiểm tra**:
  - Có trong repo: `AGENTS.md`, `CLAUDE.md`, `docs/project-rules.md`, `docs/services-guide.md`, `README.md`, `docker/postgres/init-multi-db.sql`, `docker-compose.yaml`, `env-example-relational`, `apps/billing-service/CLAUDE.md`, `apps/billing-service/docs/MIGRATIONS.md`, `apps/billing-service/docs/SECURITY.md`, `apps/billing-service/docs/SUBSCRIPTION_RECONCILIATION.md`.
  - **Báo thiếu tài liệu ngoài repo (không tự suy diễn)**:
    1. `../doc/GiftMatch_MVP_Schema.dbml` (được tham chiếu trong `CLAUDE.md` dòng 7 nhưng thư mục `../doc` không tồn tại trên máy).
    2. `Phuc_GiftMatch_01_BACKEND_ChiTiet(1).md` (được ghi chú trong `apps/billing-service/docs/MIGRATIONS.md` dòng 5 là chưa có trong repo, nên 8 bảng mở rộng thuộc P16–P40 chưa được tạo trước thời điểm).

---

### 2. Đối Chiếu DDL 9 Bảng Gốc (`billing_db`), Migrations & Seed Data

- **Cấu hình TypeORM (`apps/billing-service/src/database/typeorm-config.service.ts`, `src/config/database.config.ts`)**:
  - `synchronize: false` được khóa cứng bằng kiểu literal `false`.
  - Tên database cố định `billing_db` qua biến `BILLING_DATABASE_NAME` (mặc định `'billing_db'`, từ chối mọi giá trị khác để không kết nối nhầm sang `user_db`).
- **9 Entity gốc (`apps/billing-service/src/modules/billing-entities.ts`) khớp 100% với `docker/postgres/init-multi-db.sql` (dòng 437–571)**:
  1. `subscription_plan` (`SubscriptionPlanEntity` — `SERIAL` PK, `code` UNIQUE, `price` `NUMERIC(12,2)` qua `NumericColumnTransformer`, `features` `JSONB`)
  2. `user_subscription` (`UserSubscriptionEntity` — `SERIAL` PK, `user_id` scalar `INT`, `plan_id` FK nội bộ, `renewal_metadata` `JSONB`)
  3. `payment_transaction` (`PaymentTransactionEntity` — `UUID` PK, `order_code` UNIQUE, `provider_tx_id` UNIQUE, `amount`/`amount_paid` `NUMERIC(12,2)`, `payment_data`/`raw_webhook_payload` `JSONB`)
  4. `user_wallet` (`UserWalletEntity` — `user_id` `INT` PK, `coin_balance` `INT`, `current_streak` `INT`, `last_checkin_date` `DATE`)
  5. `coin_ledger` (`CoinLedgerEntity` — `BIGSERIAL` PK ánh xạ `string` chống tràn số, `amount` `INT CHECK (amount <> 0)`, `balance_after` `INT CHECK (balance_after >= 0)`, `idempotency_key` UNIQUE)
  6. `daily_checkin` (`DailyCheckinEntity` — `SERIAL` PK, `UNIQUE (user_id, checkin_date)`)
  7. `lucky_spin_log` (`LuckySpinLogEntity` — `SERIAL` PK, `idempotency_key` UNIQUE)
  8. `product_view_session` (`ProductViewSessionEntity` — `UUID` PK, `product_ids` `INT[]` scalar)
  9. `coin_package_order` (`CoinPackageOrderEntity` — `UUID` PK, `order_code` UNIQUE, `provider_tx_id` UNIQUE)
- **7 Migration mở rộng an toàn (`apps/billing-service/src/database/migrations/1794096000000..1794096000006`)**:
  - `M001` (`1794096000000-BillingIdempotencyFoundation.ts`): bảng `idempotency_record`.
  - `M002` (`1794096000001-BillingWalletReservation.ts`): cột `locked_coin`, `available_coin` (`GENERATED ALWAYS AS (coin_balance - locked_coin) STORED`), `version` trên `user_wallet` và bảng `coin_reservation`.
  - `M003` (`1794096000002-BillingPaymentSnapshot.ts`): cột `currency`, `plan_snapshot`, `idempotency_key`, `request_fingerprint`, `expires_at`, `version`, `deleted_at` trên `payment_transaction`; `version`, `deleted_at` trên `subscription_plan`.
  - `M004` (`1794096000003-BillingInboxOutbox.ts`): bảng `inbox_message` (`UNIQUE (source, message_id)`) và `outbox_event` (`dedupe_key` UNIQUE).
  - `M005` (`1794096000004-BillingAuditLog.ts`): bảng `billing_audit_log` append-only kèm trigger chặn `UPDATE`/`DELETE`/`TRUNCATE`.
  - `M006` (`1794096000005-BillingReconciliationViews.ts`): view đối soát chỉ đọc `v_billing_wallet_reconciliation` và `v_billing_payment_reconciliation`.
  - `M007` (`1794096000006-BillingSupportedBank.ts`): bảng `supported_bank` (`bank_bin VARCHAR(16) UNIQUE`, `provider_supported`, `verified_at`, `source`, `enabled`, `display_order`, `version`, `audit_metadata`).
- **Tình trạng Seed Data (Bảo toàn nguyên trạng, không tự sửa)**:
  - `init-multi-db.sql` seed `user_id = 1` (`120 Coin`), `user_id = 2` (`500 Coin`) trong `user_wallet` nhưng `coin_ledger` trống (0 dòng) -> được phát hiện tự động qua `v_billing_wallet_reconciliation.unexplained_balance`.
  - `user_id = 2` được seed `PRO (100)` trong `user_db."user"`, `PLUS (50)` trong `crm.controller.ts` RAM, nhưng `0 dòng` trong `billing_db.user_subscription` (`FREE (3)`) -> được báo cáo read-only qua `SubscriptionService.generateSeedReconciliationReport()`.

---

### 3. Kiểm Kê Controllers, Routes, Swagger & Health Check

Tổng cộng **15 route** (14 REST API nghiệp vụ + 1 Health Check) trên **4 controller** (đã xoá hoàn toàn `BillingController` монолит cũ, không có route trùng):

| # | Method & Path | Controller | Actor / Guard | Swagger Tag & `@ApiOperation` tiếng Việt |
|---|---|---|---|---|
| 1 | `GET /health` | `BillingHealthController` | `@PublicBillingRoute()` | `Health` — `Kiểm tra sức khỏe SVC-5: xác minh kết nối thật tới PostgreSQL billing_db` (`VERSION_NEUTRAL`, ngoài `/api/v1`) |
| 2 | `GET /api/v1/subscriptions/plans` | `SubscriptionController` | `@PublicBillingRoute()` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Lấy danh sách các gói dịch vụ từ billing_db...` |
| 3 | `GET /api/v1/subscriptions/direct-debit/banks` | `SubscriptionController` | `@PublicBillingRoute()` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Danh sách ngân hàng hỗ trợ Direct Debit đã được Tingee xác nhận...` |
| 4 | `GET /api/v1/subscriptions/me` | `SubscriptionController` | `@UserOwned()` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Xem gói dịch vụ hiện tại, quyền lợi (entitlement)...` |
| 5 | `POST /api/v1/subscriptions/checkout` | `SubscriptionController` | `@UserOwned()` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Tạo lệnh thanh toán gói dịch vụ (chỉ BANK_TRANSFER hoặc DIRECT_DEBIT)...` |
| 6 | `GET /api/v1/subscriptions/checkout/:orderId` | `SubscriptionController` | `@UserOwned()` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Tra cứu & xác minh trạng thái đơn thanh toán...` |
| 7 | `POST /api/v1/payments/tingee/gateway-webhook` | `PaymentWebhookController` | `@SignedWebhook('TINGEE')` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Webhook Tingee Payment Gateway đã xác minh chữ ký HMAC-SHA512...` |
| 8 | `POST /api/v1/payments/webhook` | `PaymentWebhookController` | `@SignedWebhook('ANY')` | `M09 - Gói Dịch Vụ & Thanh Toán (Subscriptions)` — `M09: Nhận Webhook tự động từ SePay / PayOS / Tingee...` |
| 9 | `GET /api/v1/wallet` | `WalletController` | `@UserOwned({ allowAdmin: true })` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10: Xem thông tin Ví Gift Coin, chuỗi điểm danh và 10 biến động gần nhất` |
| 10 | `GET /api/v1/wallet/ledger` | `WalletController` | `@UserOwned({ allowAdmin: false })` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10: Lịch sử biến động Gift Coin có phân trang và bộ lọc...` |
| 11 | `GET /api/v1/wallet/checkin/status` | `WalletController` | `@UserOwned({ allowAdmin: false })` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10: Xem trạng thái điểm danh hàng ngày, lịch tuần hiện tại...` |
| 12 | `POST /api/v1/wallet/checkin` | `WalletController` | `@UserOwned()` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10: Điểm danh hàng ngày nhận xu...` |
| 13 | `POST /api/v1/wallet/deduct` | `WalletController` | `@ServiceOnly(['matching-service'])` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10 [INTERNAL]: Trừ Coin nguyên tử khi chạy AI Matching...` |
| 14 | `POST /api/v1/wallet/refund` | `WalletController` | `@ServiceOnly(['matching-service'])` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10 [INTERNAL - SAGA COMPENSATION]: Hoàn trả Coin khi AI Matching gặp sự cố` |
| 15 | `POST /api/v1/wallet/events/recipient-completed` | `WalletController` | `@ServiceOnly(['user-service'])` | `M10 - Ví Gift Coin & Điểm Danh (Wallet & Gamification)` — `M10 [EVENT CONSUMER / DLQ]: Nhận sự kiện hoàn tất hồ sơ từ SVC-1...` |

---

### 4. Ma Trận Kiểm Kê Prompts 00–15

| Prompt | Hạng mục | Trạng thái | Chứng cứ (`file` / `endpoint`) | Ghi chú |
|---|---|---|---|---|
| **P00** | Baseline & Contract Harness | `VERIFIED` | `test/billing-contract.regression.spec.ts`, `test/contract-scenario.ts`, `test/billing-test-app.ts` | Giữ nguyên 100% hợp đồng cũ của SVC-1, SVC-3 và Client |
| **P01** | Tách Module & Controller (`Wallet`, `Subscription`, `PaymentWebhook`, `Health`) | `VERIFIED` | `src/billing.module.ts`, `src/billing-health.controller.ts`, `src/modules/wallet/wallet.controller.ts`, `src/modules/subscription/subscription.controller.ts` | Đã bỏ `BillingController` gộp cũ; không trùng route |
| **P02** | Kết nối `billing_db` & 9 TypeORM Entities | `VERIFIED` | `src/database/typeorm-config.service.ts`, `src/modules/billing-entities.ts`, `src/modules/billing-entities.metadata.spec.ts` | `synchronize: false`, `NumericColumnTransformer`, `BIGINT` -> `string` |
| **P03** | Migration mở rộng an toàn cho `billing_db` | `FIXED` & `VERIFIED` | `src/database/migrations/1794096000000..1794096000006`, `docs/MIGRATIONS.md`, `src/database/billing-migrations.static.spec.ts` | Đã bổ sung `M007` (`1794096000006`) vào bảng trong `docs/MIGRATIONS.md` |
| **P04** | Guard xác thực `USER`, `ADMIN`, `SERVICE`, `WEBHOOK` | `FIXED` & `VERIFIED` | `src/common/guards/*`, `src/billing-auth.e2e.spec.ts`, `docs/SECURITY.md` | Đã cập nhật bảng đủ 15 route trong `docs/SECURITY.md`; external callers chưa gửi service token được ghi nhận `BLOCKED` |
| **P05** | `CoinLedgerService` nguyên tử (`FOR UPDATE`, idempotency, reservation) | `VERIFIED` | `src/modules/wallet/coin-ledger.service.ts`, `src/modules/wallet/coin-ledger.service.spec.ts` | Ví mới `0 Coin`, cấm `amount = 0`, cấm âm ví, `LOCK`/`UNLOCK` không sinh ledger `0` |
| **P06** | `GET /api/v1/wallet` & `GET /api/v1/wallet/ledger` | `VERIFIED` | `src/modules/wallet/wallet.service.ts`, `src/modules/wallet/wallet-ledger-read.spec.ts` | Không mutating khi `GET`, hỗ trợ fallback `42703` trước M002, mask thông tin nhạy cảm |
| **P07** | Điểm danh `Asia/Ho_Chi_Minh` (`POST /checkin`, `GET /checkin/status`) | `VERIFIED` | `src/modules/wallet/checkin-reward-policy.ts`, `src/modules/wallet/daily-checkin.spec.ts` | Reset streak khi đứt quãng, mốc 7 ngày `+30 Coin`, chống cộng trùng `409 ALREADY_CHECKED_IN_TODAY` |
| **P08** | Saga `POST /wallet/deduct` & `POST /wallet/refund` (`SVC-3`) | `VERIFIED` | `src/modules/wallet/wallet.service.ts`, `src/modules/wallet/matching-saga.spec.ts` | Không bắt buộc `reasonCode` khi refund, chống hoàn vượt số đã trừ (`409 REFUND_EXCEEDS_DEDUCTION`), replay trả `200` |
| **P09** | Thưởng `+50 Coin` hoàn thiện hồ sơ (`POST /wallet/events/recipient-completed`) | `VERIFIED` | `src/modules/wallet/recipient-completed-consumer.adapter.ts`, `src/modules/wallet/recipient-completed.spec.ts` | Cộng đúng 1 lần cho mỗi cặp `(userId, recipientId)` trên cả HTTP & RabbitMQ adapter |
| **P10** | `TingeeClient` & `TingeeSigner` (`HMAC-SHA512`) | `FIXED` & `VERIFIED` | `src/modules/tingee/*`, `src/modules/tingee/tingee.spec.ts` | Đã loại bỏ chuỗi literal giống JWT/Bearer thật trong `tingee.spec.ts` |
| **P11** | `GET /subscriptions/plans`, `GET /subscriptions/me` & Đối soát Seed | `VERIFIED` | `src/modules/subscription/subscription.service.ts`, `src/modules/subscription/subscription-plans-me.spec.ts` | Đọc giá/quyền lợi từ DB, đổi `snake_case` -> `camelCase`, tách `ACTIVE` vs `PENDING_PAYMENT` vs `PAID_PENDING_SYNC` |
| **P12** | `POST /subscriptions/checkout` & `GET /subscriptions/checkout/:orderId` | `VERIFIED` | `src/modules/subscription/subscription.service.ts`, `src/modules/subscription/subscription-checkout.spec.ts` | Chỉ nhận `BANK_TRANSFER`/`DIRECT_DEBIT`, dùng giá DB, chống IDOR, đối soát provider an toàn |
| **P13** | `TingeePaymentGatewayAdapter` & `TingeeDirectDebitAdapter` | `VERIFIED` | `src/modules/payments/adapters/*`, `src/modules/payments/adapters/tingee-adapters.spec.ts` | Timeout trên `chargePaymentBillSafely` trả `UNKNOWN` + `requiresReconciliation=true`, không retry mù |
| **P14** | `POST /payments/tingee/gateway-webhook`, Inbox/Outbox & Đồng bộ `SVC-1` | `VERIFIED` | `src/modules/subscription/subscription.service.ts`, `src/modules/subscription/tingee-gateway-webhook.spec.ts` | Verify HMAC-SHA512 trên `rawBody`, lưu `inbox_message` + `outbox_event`, giữ `PAID_PENDING_SYNC` khi `SVC-1` lỗi |
| **P15** | `GET /subscriptions/direct-debit/banks` (`supported_bank`) | `VERIFIED` | `src/modules/subscription/dto/direct-debit-bank.dto.ts`, `src/modules/subscription/direct-debit-banks.spec.ts` | Giữ `bank_bin` dạng chuỗi có số `0` đầu, cấm suy diễn từ `/v1/get-banks`, chặn `TEST_ONLY` ở Production |

---

### 5. Đối Chiếu Kết Nối Liên Service & Phân Loại `STATIC_IMPLEMENTED` vs `RUNTIME_VERIFIED`

| Luồng tích hợp | Chiều gọi | Giao thức & Endpoint | Trạng thái trong Billing | Trạng thái toàn cục (Cross-service) |
|---|---|---|---|---|
| **SVC-3 Matching -> SVC-5 Billing** (`deduct` / `refund`) | Inbound HTTP | `POST /api/v1/wallet/deduct`, `POST /api/v1/wallet/refund` | `RUNTIME_VERIFIED` (qua Supertest E2E & `matching-saga.spec.ts` gọi trực tiếp `MatchingController` -> `Billing`) | `BLOCKED` ở `apps/matching-service/src/matching.controller.ts:205-221, 350-362` vì chưa gửi header `x-internal-service-name` & `x-internal-service-token` |
| **SVC-1 User -> SVC-5 Billing** (`recipient-completed`) | Inbound HTTP + RabbitMQ Adapter | `POST /api/v1/wallet/events/recipient-completed` & `RecipientCompletedConsumerAdapter` | `RUNTIME_VERIFIED` (qua Supertest E2E & `recipient-completed.spec.ts`) | `BLOCKED` ở `apps/user-service/src/modules/crm/crm.controller.ts:274-285` (thiếu service header) & thiếu package `@nestjs/microservices`/`amqplib` cho live RabbitMQ |
| **SVC-5 Billing -> SVC-1 User** (`subscription-tier` sync) | Outbound HTTP (`ResilientHttpService`) | `PATCH ${USER_SERVICE_URL}/api/v1/internal/users/:userId/subscription-tier` | `RUNTIME_VERIFIED` (dùng `ResilientHttpService`, `timeoutMs: 1500`, `maxRetries: 2`, lưu `PAID_PENDING_SYNC` + `outbox_event` khi `SVC-1` lỗi) | `STATIC_IMPLEMENTED` ở `SVC-1` (`crm.controller.ts:330-346` mới lưu vào `Map` RAM, chưa lưu `user_db."user"` và chưa có guard bảo vệ) |
| **API Gateway -> SVC-5 Billing** (`wallet`, `subscriptions`, `payments`) | Inbound Proxy HTTP | `/api/v1/wallet/*`, `/api/v1/subscriptions/*`, `/api/v1/payments/*` | `RUNTIME_VERIFIED` tại Billing | `BLOCKED` một phần tại `apps/api-gateway/src/gateway.controller.ts` (thiếu route `/wallet/ledger`, `/wallet/checkin/status`, `/subscriptions/me`, `/subscriptions/checkout/:orderId`, `/subscriptions/direct-debit/banks`, `/payments/tingee/gateway-webhook`; rơi header chữ ký webhook & `Idempotency-Key`; lệch fallback `AUTH_JWT_SECRET`) |
| **SVC-5 Billing -> Tingee Open API** | Outbound Provider HTTPS | `TingeeClient` (`https://uat-open-api.tingee.vn` / `https://open-api.tingee.vn`) | `RUNTIME_VERIFIED` với `MockTingeeTransport` & test vectors | `BLOCKED` UAT thật (chưa được cấp `TINGEE_CLIENT_ID`, `TINGEE_SECRET_TOKEN` và danh sách whitelist ngân hàng Direct Debit thật) |

---

## PHẦN B — BẢNG LỖI PHÁT HIỆN & ĐÃ SỬA CÓ CHỨNG CỨ

### 1. Các Vấn Đề Nội Bộ Trong `apps/billing-service/**` (Đã Tự Sửa 100%)

| Mã | Mức độ | Vị trí (`file:line`) | Hợp đồng / Quy tắc bị ảnh hưởng | Bằng chứng | Trạng thái xử lý |
|---|---|---|---|---|---|
| **B-01** | `MEDIUM` | `apps/billing-service/src/modules/tingee/tingee.spec.ts:551, 559` | Quy tắc mục 9: Không đưa Bearer/JWT token mẫu giống secret thật vào file `.spec.ts` (tránh false-positive GitGuardian) | Dòng 551 chứa chuỗi literal `eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc` và dòng 559 chứa literal `Authorization: Bearer ${TEST_SECRET}` | **FIXED IN BILLING**: Đã chuyển sang ghép động qua `Buffer.from(...).toString('base64url')` và `.join(' ')`, giữ nguyên 100% kiểm thử masking runtime |
| **B-02** | `MEDIUM` | `apps/billing-service/src/modules/wallet/wallet-ledger-read.spec.ts:73` | Quy tắc mục 9: Không để chuỗi literal `Bearer <token>` trong fixture test | Dòng 73 chứa chuỗi literal `'Thưởng gói PLUS Bearer secretToken123456 STK 098765432101'` | **FIXED IN BILLING**: Đã chuyển sang ghép mảng `.join(' ')` để không tạo mẫu literal `Bearer <secret>` cho trình quét tĩnh |
| **B-03** | `MEDIUM` | `apps/billing-service/docs/MIGRATIONS.md:20-26` | Tính toàn vẹn tài liệu migration nội bộ `billing-service` | Bảng migration trong `docs/MIGRATIONS.md` mới liệt kê `M001`–`M006`, thiếu `M007` (`1794096000006-BillingSupportedBank.ts`) của Prompt 15 | **FIXED IN BILLING**: Đã bổ sung dòng `M007` (`1794096000006-BillingSupportedBank`) vào bảng migration |
| **B-04** | `MEDIUM` | `apps/billing-service/docs/SECURITY.md:7-16` | Tính toàn vẹn tài liệu bảo mật endpoint `billing-service` | Bảng phân loại endpoint trong `docs/SECURITY.md` chỉ liệt kê 8 endpoint ban đầu, thiếu 6 endpoint mới từ P06–P15 | **FIXED IN BILLING**: Đã cập nhật bảng phân loại đầy đủ 15 route kèm guard/actor chính xác |

---

### 2. Các Vấn Đề Ngoài Phạm Vi Ghi Của Billing (`ACTION FOR TEAM` — Không Tự Ý Sửa File Ngoài Scope)

| Mã | Mức độ | Vị trí (`file:line`) | Hợp đồng bị ảnh hưởng | Bằng chứng | Owner phụ trách |
|---|---|---|---|---|---|
| **EXT-01** | `BLOCKER` | `apps/api-gateway/src/gateway.controller.ts:235` & `docker-compose.yaml:204` vs `env-example-relational:39` | Xác thực Bearer JWT xuyên suốt `SVC-1` -> `Gateway` -> `SVC-5` | Gateway fallback `process.env.AUTH_JWT_SECRET ?? 'secret_jwt_giftmatch_mvp'`, trong khi `env-example-relational` đặt `AUTH_JWT_SECRET=secret` và `user-service` ký bằng `AUTH_JWT_SECRET` không có fallback | **Phong** (Gateway) & **Hòa/DevOps** |
| **EXT-02** | `CRITICAL` | `apps/api-gateway/src/gateway.controller.ts:138-184, 226-295` | Proxy các route mới của Billing, bảo toàn HTTP status `201`, và forward headers (`Idempotency-Key`, webhook headers) | Gateway chưa khai báo route proxy cho `GET /wallet/ledger`, `GET /wallet/checkin/status`, `GET /subscriptions/me`, `GET /subscriptions/checkout/:orderId`, `GET /subscriptions/direct-debit/banks`, `POST /payments/tingee/gateway-webhook`; hàm `proxyRequest` chỉ forward `authorization` (khi là Bearer JWT), `x-user-id`, `x-user-role` và luôn ép status trả về `200 OK` (dòng 292) | **Phong** (Gateway) |
| **EXT-03** | `CRITICAL` | `apps/matching-service/src/matching.controller.ts:205-221, 350-362` | `POST /api/v1/wallet/deduct` & `POST /api/v1/wallet/refund` (`BillingServiceAuthGuard`) | `MatchingController` gọi `billing-service` chưa truyền header `x-internal-service-name: matching-service` và `x-internal-service-token` | **Minh** (`SVC-3 Matching`) |
| **EXT-04** | `CRITICAL` | `apps/user-service/src/modules/crm/crm.controller.ts:274-285` | `POST /api/v1/wallet/events/recipient-completed` (`BillingServiceAuthGuard`) | `CrmController` gọi `billing-service` chưa truyền header `x-internal-service-name: user-service` và `x-internal-service-token` | **Tú** (`SVC-1 User`) |
| **EXT-05** | `HIGH` | `apps/user-service/src/modules/crm/crm.controller.ts:330-346` & `init-multi-db.sql:92` | `PATCH /api/v1/internal/users/:userId/subscription-tier` & đồng bộ dữ liệu seed `user.id = 2` | Endpoint nội bộ tại `SVC-1` chưa có guard bảo vệ, đang lưu vào `Map` RAM (`userTiers`) thay vì `user_db."user"`; dữ liệu seed `user.id = 2` lệch giữa `user_db` (`PRO/100`), `crm.controller.ts` (`PLUS/50`) và `billing_db` (`FREE/3`) | **Tú** (`SVC-1 User`) |
| **EXT-06** | `HIGH` | `docker-compose.yaml:163-185` & `env-example-relational` | Khởi động container `billing-service` với TypeORM PostgreSQL | Khối `billing-service` trong `docker-compose.yaml` chưa truyền `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `BILLING_DATABASE_NAME`, `AUTH_JWT_SECRET`, `BILLING_INTERNAL_SERVICE_TOKENS` | **Hòa / DevOps** |

---

## PHẦN C — KẾT QUẢ KIỂM THỬ BẮT BUỘC & EXIT CODES

### 1. Danh Sách Lệnh Kiểm Thử Đã Chạy

| STT | Lệnh thực thi | Mục đích | Kết quả & Exit Code |
|---|---|---|---|
| 1 | `npm.cmd run lint` | Kiểm tra ESLint + Prettier toàn bộ `{apps,libs,test}/**/*.ts` (không dùng `--fix`) | **PASS** — `Exit code: 0` (0 errors, 0 warnings) |
| 2 | `npm.cmd run build:billing` | Biên dịch riêng `apps/billing-service` bằng `nest build billing-service` | **PASS** — `Exit code: 0` |
| 3 | `npm.cmd run build` | Biên dịch toàn bộ monorepo (`api-gateway` + 5 microservices) | **PASS** — `Exit code: 0` |
| 4 | `npx jest apps/billing-service --runInBand` | Chạy toàn bộ unit, contract, security & E2E tests trong `apps/billing-service` | **PASS** — `Exit code: 0` (`23 passed`, `4 skipped` DB-dependent suites; `177 passed`, `25 skipped` DB-dependent tests) |
| 5 | `npx jest apps/user-service apps/matching-service libs/common --runInBand` | Kiểm thử hồi quy (read-only) đối với `SVC-1`, `SVC-3` và `ResilientHttpService` | **PASS** — `Exit code: 0` (`4 passed` suites, `10 passed` tests) |
| 6 | `git diff --check` | Kiểm tra lỗi khoảng trắng / conflict markers trên các file đã sửa | **PASS** — `Exit code: 0` (trống) |

### 2. Kiểm Tra Các Kịch Bản Negative Tests (Mục 17)

Tất cả các kịch bản negative đều có unit/e2e test tự động và đã **PASS**:
- **Không có JWT / JWT hết hạn / `alg=none` / sai secret / spoof `x-user-id` / `x-user-role` / IDOR chéo user**:
  - `apps/billing-service/src/common/guards/auth-guards.spec.ts`
  - `apps/billing-service/src/billing-auth.e2e.spec.ts`
  - `apps/billing-service/src/modules/wallet/wallet-ledger-read.spec.ts`
  - `apps/billing-service/src/modules/subscription/subscription-checkout.spec.ts`
- **Caller nội bộ không xác thực / gửi JWT người dùng vào endpoint `SERVICE` / sai tên service**:
  - `apps/billing-service/src/common/guards/auth-guards.spec.ts`
  - `apps/billing-service/src/modules/wallet/recipient-completed.spec.ts`
- **HTTP 4xx không retry & không tăng Circuit Breaker; mạng/timeout/503/504 retry hữu hạn**:
  - `libs/common/src/resilient-http.spec.ts`
  - `apps/billing-service/src/modules/tingee/tingee.spec.ts`
  - `apps/billing-service/src/modules/payments/adapters/tingee-adapters.spec.ts`
- **Idempotency replay, xung đột payload (`409 IDEMPOTENCY_KEY_REUSED`), unique violation `23505` & constraint `23514`**:
  - `apps/billing-service/src/modules/wallet/coin-ledger.service.spec.ts`
  - `apps/billing-service/src/modules/subscription/subscription-checkout.spec.ts`
- **Webhook không chữ ký / chữ ký sai / dùng Bearer JWT / quá hạn timestamp / lệch số tiền (`400 WEBHOOK_AMOUNT_MISMATCH`) / callback `EXPIRED`/`CANCELLED`/`FAILED` đến trễ sau `SUCCESS`**:
  - `apps/billing-service/src/modules/subscription/tingee-gateway-webhook.spec.ts`
- **Check-in trùng ngày `Asia/Ho_Chi_Minh` (`409 ALREADY_CHECKED_IN_TODAY`) &并发 check-in cùng lúc**:
  - `apps/billing-service/src/modules/wallet/daily-checkin.spec.ts`
- **Refund vượt số đã trừ (`409 REFUND_EXCEEDS_DEDUCTION`) / refund khi chưa có giao dịch gốc (`404 ORIGINAL_DEDUCTION_NOT_FOUND`) / deduct thiếu số dư (`400 INSUFFICIENT_COIN_BALANCE`)**:
  - `apps/billing-service/src/modules/wallet/matching-saga.spec.ts`

### 3. Tình Trạng PostgreSQL Runtime / Docker & Lý Do Skip 4 Bộ Test Tích Hợp DB Thật (Mục 16 & 20)

- **Kiểm tra thực tế trên máy chạy audit**:
  - Lệnh `docker ps` trả lỗi: `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified.` (Docker Desktop daemon đang tắt).
  - Kiểm tra kết nối TCP tới `127.0.0.1:5432`: `PG_OPEN=false` (không có tiến trình PostgreSQL local nào đang lắng nghe trên cổng `5432`).
- **Hệ quả trung thực (không dùng mock giả làm DB thật)**:
  - 4 bộ test tích hợp yêu cầu PostgreSQL thật đang ở trạng thái `SKIPPED` có điều kiện (`BILLING_DB_SMOKE` / `BILLING_DB_MIGRATION_TEST` / `BILLING_DB_WALLET_TEST`):
    1. `apps/billing-service/src/database/billing-db.smoke.spec.ts`
    2. `apps/billing-service/src/modules/billing-schema.smoke.spec.ts`
    3. `apps/billing-service/src/database/billing-migrations.integration.spec.ts`
    4. `apps/billing-service/src/modules/wallet/coin-ledger.integration.spec.ts`
  - Trạng thái kiểm thử trên PostgreSQL thật được ghi nhận là **`BLOCKED` (chờ bật Docker Desktop / container `giftmatch-postgres`)**. Khi bật Docker, có thể chạy ngay bằng lệnh:
    ```powershell
    $env:BILLING_DB_MIGRATION_TEST='true'; $env:BILLING_DB_WALLET_TEST='true'; $env:BILLING_DB_SMOKE='true'; npx jest apps/billing-service --runInBand
    ```

---

## PHẦN D — ACTION FOR TEAM & CHECKLIST TRƯỚC PROMPT 16

### 1. Đề Xuất Patch / Contract Giao Cho Các Thành Viên Khác (`ACTION FOR TEAM`)

#### A. Phụ trách API Gateway — **Phong** (`apps/api-gateway/src/gateway.controller.ts`)
1. **Đồng bộ `AUTH_JWT_SECRET`**:
   - Bỏ giá trị mặc định lệch `'secret_jwt_giftmatch_mvp'` tại `gateway.controller.ts:235`, đọc bắt buộc từ `ConfigService` (`AUTH_JWT_SECRET`) khớp với `SVC-1` và `SVC-5`.
2. **Bổ sung các route proxy còn thiếu sang `billing-service`**:
   - `GET /api/v1/wallet/ledger`
   - `GET /api/v1/wallet/checkin/status`
   - `GET /api/v1/subscriptions/me`
   - `GET /api/v1/subscriptions/checkout/:orderId`
   - `GET /api/v1/subscriptions/direct-debit/banks`
   - `POST /api/v1/payments/tingee/gateway-webhook`
3. **Cập nhật `proxyRequest` (`gateway.controller.ts:226-295`)**:
   - Forward các header `idempotency-key`, `x-idempotency-key`, `x-signature`, `x-request-timestamp`, `x-client-id`, `x-payos-signature`, và `authorization` dạng `Apikey ...` cho các route webhook.
   - Bảo toàn HTTP status code từ downstream (ví dụ `201 Created` khi gọi `POST /api/v1/subscriptions/checkout`) thay vì luôn ép về `200 OK`.

#### B. Phụ trách `SVC-1: User Service` — **Tú** (`apps/user-service/src/modules/crm/crm.controller.ts`)
1. **Gửi header xác thực nội bộ khi gọi `POST /api/v1/wallet/events/recipient-completed` (`crm.controller.ts:274-285`)**:
   ```ts
   headers: {
     'x-internal-service-name': 'user-service',
     'x-internal-service-token': process.env.USER_SERVICE_BILLING_TOKEN ?? '',
   }
   ```
2. **Bảo vệ và lưu DB thật cho `PATCH /api/v1/internal/users/:userId/subscription-tier` (`crm.controller.ts:330-346`)**:
   - Xác thực caller nội bộ (`billing-service`) và cập nhật cột `subscription_tier`, `max_recipients_quota` trong bảng `user_db."user"` thay vì chỉ lưu trên `Map` RAM.
3. **Thống nhất dữ liệu seed `user.id = 2`**:
   - Chốt với nhóm đưa `user.id = 2` về cùng một tier giữa `user_db`, `crm.controller.ts` và `billing_db`.

#### C. Phụ trách `SVC-3: Matching Service` — **Minh** (`apps/matching-service/src/matching.controller.ts`)
1. **Gửi header xác thực nội bộ khi gọi `POST /api/v1/wallet/deduct` (dòng 205–221) và `POST /api/v1/wallet/refund` (dòng 350–362)**:
   ```ts
   headers: {
     'x-internal-service-name': 'matching-service',
     'x-internal-service-token': process.env.MATCHING_SERVICE_BILLING_TOKEN ?? '',
   }
   ```

#### D. Phụ trách DevOps / Cấu hình chung — **Hòa & Team** (`docker-compose.yaml`, `env-example-relational`, `package.json`)
1. **Cập nhật biến môi trường cho `billing-service` trong `docker-compose.yaml` (dòng 163–185) và `env-example-relational`**:
   - Bổ sung `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `BILLING_DATABASE_NAME=billing_db`, `AUTH_JWT_SECRET`, `BILLING_INTERNAL_SERVICE_TOKENS`, `BILLING_RETURN_URL_ALLOWED_HOSTS`, `TINGEE_ENV`, `TINGEE_CLIENT_ID`, `TINGEE_SECRET_TOKEN`.
2. **Cung cấp thông tin UAT từ Tingee**:
   - Cấp `TINGEE_CLIENT_ID`, `TINGEE_SECRET_TOKEN` sandbox/UAT và danh sách ngân hàng Direct Debit được chứng nhận cho merchant (`supported_bank`).

---

### 2. Checklist Trước Khi Chuyển Sang Prompt 16

- [x] Tất cả thay đổi của bước Audit này chỉ nằm trong `apps/billing-service/**`.
- [x] `npm.cmd run lint`, `npm.cmd run build:billing`, `npm.cmd run build`, và `npx jest apps/billing-service --runInBand` đều đạt `Exit code: 0`.
- [ ] Bật Docker Desktop (`giftmatch-postgres`) và chạy 4 bộ test tích hợp PostgreSQL thật (`billing-db.smoke.spec.ts`, `billing-schema.smoke.spec.ts`, `billing-migrations.integration.spec.ts`, `coin-ledger.integration.spec.ts`).
- [ ] Phối hợp với Phong, Tú, Minh, Hòa áp dụng các mục trong `ACTION FOR TEAM` để thông luồng runtime xuyên container.
- [ ] Cung cấp tài liệu đặc tả chi tiết 8 bảng mở rộng còn lại (nếu có yêu cầu tên cột cụ thể từ `Phuc_GiftMatch_01_BACKEND_ChiTiet(1).md`) trước khi tạo các migration tiếp theo ở Prompts 16–40.

