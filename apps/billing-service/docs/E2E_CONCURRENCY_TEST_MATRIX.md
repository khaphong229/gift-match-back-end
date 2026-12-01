# Ma Trận Kiểm Thử End-to-End, Concurrency, Failure & UAT (`SVC-5: Billing Service` — Prompt 39)

Tài liệu này phân loại tường minh toàn bộ bộ kiểm thử của `apps/billing-service` theo 4 cấp độ bắt buộc của môn học để đảm bảo **mock/in-memory không bao giờ bị mạo nhận là kiểm thử PostgreSQL vật lý hoặc Tingee UAT thật**.

---

## 1. Bảng phân loại 4 tầng kiểm thử (Test Classification)

| Tầng kiểm thử | File tiêu biểu trong `apps/billing-service/**` | Phạm vi xác minh | Điều kiện hạ tầng | Trạng thái trên máy hiện tại |
|---|---|---|---|---|
| **1. Unit & In-Memory Transactional HTTP E2E** | `test/billing-full-flow.e2e.spec.ts`<br>`test/billing-concurrency-failure.e2e.spec.ts`<br>`test/billing-final-verification.spec.ts`<br>`test/billing-contract.regression.spec.ts`<br>`test/**/*.spec.ts` (54 suites tổng cộng) | Toàn bộ 105 REST endpoints (`1` `GET /health` ngoài `/api/v1` + `104` routes `/api/v1/*` thuộc `D2`/`D3`/`D4`/`D5` + Admin/Ops addenda), Swagger `/docs` & `/docs/json` tiếng Việt, DTO `ValidationPipe`, JWT `USER`/`ADMIN`/`SERVICE`, `@SignedWebhook`, race conditions, rollback, restart persistence, Outbox retry. | Chạy độc lập 100% trong tiến trình Node.js | **PASSED (`VERIFIED`)** |
| **2. Cross-Service Contract & Saga (`SVC-1` / `SVC-3`)** | `test/billing-contract.regression.spec.ts`<br>`test/billing-concurrency-failure.e2e.spec.ts`<br>`test/modules/wallet/matching-saga.spec.ts` | Hợp đồng `SVC-3` (`/wallet/deduct`, `/wallet/refund` compensation), `SVC-1` (`/wallet/events/recipient-completed`, `/internal/referrals/eligible-event`, `PATCH /internal/users/:id/subscription-tier`), `ResilientHttpService` (`4xx` không retry / không mở Circuit Breaker; `5xx` retry hữu hạn). | Loopback HTTP stub + NestJS HTTP server | **PASSED (`VERIFIED` ở tầng contract; live multi-container runtime `BLOCKED` do Docker tắt)** |
| **3. Integration (Real PostgreSQL Disposable DB)** | `test/billing-full-flow.postgres.integration.spec.ts` (`BILLING_DB_FULL_E2E_TEST=true`)<br>`test/database/billing-migrations.integration.spec.ts` (`BILLING_DB_MIGRATION_TEST=true`)<br>`test/modules/wallet/coin-ledger.integration.spec.ts` (`BILLING_DB_WALLET_TEST=true`)<br>`test/database/billing-db.smoke.spec.ts` & `test/modules/billing-schema.smoke.spec.ts` (`BILLING_DB_SMOKE=true`) | Tạo DB tạm `billing_e2e_test_<ts>` từ `docker/postgres/init-multi-db.sql`, chạy đủ 23 migrations (`M001..M023`), kiểm chứng khóa dòng vật lý `SELECT ... FOR UPDATE`, `UNIQUE`, `CHECK`, lease lock `billing_job_lock` và xoá DB tạm sau test (không đụng `billing_db`). | Yêu cầu PostgreSQL đang chạy tại `localhost:5432` | **SKIPPED / BLOCKED** (`dockerDesktopLinuxEngine` & `localhost:5432` đang tắt) |
| **4. Provider UAT Smoke (`Tingee UAT`)** | `test/tingee-uat.smoke.spec.ts` (`BILLING_TINGEE_UAT_SMOKE=true` + `TINGEE_ENV=uat`) | Offline: kiểm chứng chữ ký chuẩn `HMAC-SHA512` và chốt chặn cấm gọi production. Online (opt-in): chỉ gọi API đọc trạng thái trên sandbox UAT khi có credential thật, không bao giờ trừ tiền thật. | Yêu cầu `TINGEE_CLIENT_ID` & `TINGEE_SECRET_TOKEN` UAT được duyệt | **Offline Guard: PASSED**<br>**Live UAT Smoke: SKIPPED / BLOCKED** (thiếu UAT credentials) |

---

## 2. Độ phủ 105 Endpoints theo nhóm nghiệp vụ (`1` Health + `104` `/api/v1/*`)

1. **Health & OpenAPI**: `GET /health` (ngoài `/api/v1`), `GET /docs`, `GET /docs/json`.
2. **D2 — Subscription, VietQR Gateway, Direct Debit & Self-Service**:
   - Public/User: `/subscriptions/plans`, `/subscriptions/me`, `/subscriptions/checkout`, `/subscriptions/checkout/:orderId`, `/subscriptions/direct-debit/banks`, `/subscriptions/direct-debit/authorize`, `/subscriptions/direct-debit/status`, `/subscriptions/direct-debit/unlink`, `/subscriptions/trial`, `/subscriptions/change-plan`, `/subscriptions/cancel`, `/subscriptions/auto-renew`, `/subscriptions/payment-method`, `/payments/history`, `/payments/:paymentId/receipt`, `/payments/:paymentId/status`.
   - Webhooks & Internal: `/payments/tingee/gateway-webhook`, `/payments/tingee/direct-debit-webhook`, `/payments/webhook`, `/internal/subscriptions/renew`.
3. **D3 / D4 / D5 — Gift Coin, Streak, Spin, Product Views, Reward Video, Referral, Conversion, Withdrawal & Voucher**:
   - Wallet & Tasks: `/wallet`, `/wallet/ledger`, `/wallet/checkin/status`, `/wallet/checkin`, `/wallet/lucky-spin/config`, `/wallet/lucky-spin/rewards`, `/wallet/lucky-spin`, `/wallet/lucky-spin/history`, `/wallet/product-views/start`, `/wallet/product-views/:sessionId/complete`, `/videos/feed`, `/videos/:videoId/view-sessions`, `/videos/view-sessions/:sessionId/heartbeat`, `/videos/view-sessions/:sessionId/claim`, `/wallet/video-rewards/status`.
   - Referral, Conversion, Cashout & Voucher: `/referrals/me`, `/referrals/apply`, `/referrals/history`, `/internal/referrals/eligible-event`, `/wallet/conversion-rate`, `/wallet/conversion/quote`, `/wallet/bank-accounts`, `/wallet/withdrawals`, `/vouchers`, `/vouchers/me`, `/vouchers/:id`, `/vouchers/:id/redeem`.
   - Saga & Events: `/wallet/deduct`, `/wallet/refund`, `/wallet/events/recipient-completed`.
4. **Admin Governance, Reporting, Reconciliation & Resilience Addenda**:
   - Plans & Banks: `/admin/subscription-plans`, `/admin/direct-debit/banks`, `/admin/direct-debit/banks/sync`.
   - Coin, Spin, Video, Withdrawal & Voucher Admin: `/admin/coin-settings`, `/admin/coin-conversion-rules`, `/admin/withdrawal-settings`, `/admin/lucky-spin/*`, `/admin/reward-videos`, `/admin/video-reward-settings`, `/admin/withdrawals/*`, `/admin/vouchers/*`, `/admin/voucher-redemptions`.
   - Reporting, Audit & Ops: `/admin/billing/dashboard`, `/admin/billing/audit-logs`, `/admin/payments`, `/admin/subscriptions`, `/admin/referrals`, `/admin/wallet/ledger`, `/admin/billing/monitoring/readiness`, `/admin/billing/monitoring/metrics`, `/admin/billing/reconciliation/report`, `/admin/billing/failed-events`, `/admin/billing/jobs/run`.

---

## 3. Lệnh chạy kiểm thử khi hạ tầng sẵn sàng

```powershell
# 1. Lint & Build riêng Billing
npx eslint "apps/billing-service/**/*.ts"
npm run build:billing

# 2. Chạy bộ Full-Flow & Concurrency/Failure HTTP E2E
npx jest apps/billing-service/test/billing-full-flow.e2e.spec.ts apps/billing-service/test/billing-concurrency-failure.e2e.spec.ts --runInBand

# 3. Khi Docker PostgreSQL đã bật (docker compose up -d postgres):
$env:BILLING_DB_MIGRATION_TEST='true'
$env:BILLING_DB_WALLET_TEST='true'
$env:BILLING_DB_FULL_E2E_TEST='true'
npx jest apps/billing-service/test/database/billing-migrations.integration.spec.ts apps/billing-service/test/modules/wallet/coin-ledger.integration.spec.ts apps/billing-service/test/billing-full-flow.postgres.integration.spec.ts --runInBand

# 4. Khi có tài khoản Tingee UAT sandbox được phê duyệt:
$env:BILLING_TINGEE_UAT_SMOKE='true'
$env:TINGEE_ENV='uat'
npx jest apps/billing-service/test/tingee-uat.smoke.spec.ts --runInBand
```

