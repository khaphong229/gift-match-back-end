# BÁO CÁO NGHIỆM THU & BÀN GIAO CUỐI CÙNG — `SVC-5: BILLING & GIFT COIN SERVICE` (PROMPTS 00–40)

- **Dịch vụ**: `SVC-5: Billing & Gift Coin Service` (`apps/billing-service`)
- **Người phụ trách**: **Phúc** (`M09` Gói dịch vụ, Thanh toán VietQR Tingee/SePay/PayOS & Direct Debit + `M10` Ví Gift Coin, Nhiệm vụ, Quy đổi/Rút tiền, Voucher & Saga)
- **Cổng dịch vụ**: `3005` (`BILLING_SERVICE_PORT`)
- **Cơ sở dữ liệu độc lập**: `billing_db` (`BILLING_DATABASE_NAME=billing_db`, khóa cứng `synchronize: false`)
- **Phạm vi thay đổi mã nguồn**: **100% nằm gọn trong `apps/billing-service/**`** (không sửa bất kỳ file nào ngoài phạm vi).

---

## 1. Phân loại Trạng thái Nghiệm thu Minh bạch (Delivery Status Taxonomy)

Để đảm bảo tính trung thực kỹ thuật tuyệt đối (không mạo nhận mock là giao dịch tiền thật hay hạ tầng thật), toàn bộ hạng mục của `SVC-5` được phân loại theo 5 mức trạng thái sau:

| Nhãn trạng thái | Định nghĩa | Phạm vi đạt được trong `apps/billing-service` |
|---|---|---|
| **`IMPLEMENTED`** | Đã hoàn thiện đầy đủ mã nguồn sản xuất (Controller, Service, Repository, Entity, DTO, Guard, Migration, Adapter, Docs) đúng chuẩn kiến trúc. | Toàn bộ `117` REST endpoints, `27` migrations (`M001..M027`), `TingeeClient`/Adapters, `CloudinaryVideoService`, `DurableInbox`/`DurableOutbox`, `BillingJobsService`, `BillingReconciliationService`. |
| **`BUILD_VERIFIED`** | Đã vượt qua kiểm tra tĩnh ESLint + Prettier (`npm run lint`) và biên dịch TypeScript/NestJS (`npm run build:billing` & `npm run build`) với `Exit code: 0`. | Toàn bộ `apps/billing-service/**` và cả 6 ứng dụng trong monorepo đạt `Exit code: 0` (`0` lỗi, `0` cảnh báo). |
| **`TESTED`** | Đã có bộ kiểm thử tự động (`Unit`, `Contract`, `In-Memory Transactional HTTP E2E`, `Concurrency/Failure Chaos`, `Static Invariants`) chạy thực tế đạt `PASS`. | **`61` passed**, `5` skipped (`66` suites); **`330` passed**, `30` skipped (`360` tests); **`0` failed** trên toàn repository (`56` suites passed riêng trong `apps/billing-service`). |
| **`DONE_TESTED`** | Đạt đồng thời `IMPLEMENTED` + `BUILD_VERIFIED` + `TESTED` ở toàn bộ phạm vi nội bộ của `SVC-5` (bao gồm hợp đồng loopback HTTP với `SVC-1`/`SVC-3` và Swagger `/docs`). | Toàn bộ logic nghiệp vụ `M09`/`M10`, DTO validation, RBAC/Ownership/Signed-Webhook guards, chống chi tiêu kép, rollback nguyên tử, Outbox retry và OpenAPI `/docs`. |
| **`BLOCKED`** | Chưa thể xác minh trên hạ tầng vật lý / môi trường ngoài phạm vi quyền hạn của Billing (thiếu Docker daemon đang bật, thiếu tài khoản merchant Tingee UAT/Prod được cấp phát, thiếu phê duyệt pháp lý/chính sách tiền thật, hoặc chờ thành viên khác cập nhật Gateway/`SVC-1`/`SVC-3`/Compose). | 1) **Real PostgreSQL Integration Tests** (`5` suites skipped an toàn vì `localhost:5432` & Docker Desktop đang tắt).<br>2) **Tingee Live UAT / Production Money Flows & Live Cloudinary Credentials** (chưa có `TINGEE_CLIENT_ID`/`TINGEE_SECRET_TOKEN` UAT, `CLOUDINARY_*` live & whitelist ngân hàng Direct Debit thật; **chưa thực hiện bất kỳ giao dịch thu/chi tiền thật nào**).<br>3) **Gateway Routing & Cross-Container Headers** (chờ **Phong**, **Tú**, **Minh**, **Hòa** cập nhật theo Mục 7). |

---

## 2. Ma trận Tuân thủ Quy tắc Môn học (`docs/project-rules.md` Compliance Matrix)

| Quy tắc bắt buộc (`project-rules.md` & `CLAUDE.md`) | Trạng thái | Bằng chứng xác minh cụ thể trong `apps/billing-service` |
|---|---|---|
| **1.1. Chỉ sửa trong `apps/billing-service/**`** | **PASS (`DONE_TESTED`)** | `git status --short`, `git diff --name-only` và `git diff --cached --name-only` chứng minh 100% file của Billing thuộc `apps/billing-service/**`. |
| **1.2. Cô lập `billing_db`, cấm SQL `JOIN` chéo DB & cấm `@ManyToOne` sang service khác** | **PASS (`DONE_TESTED`)** | `buildDatabaseConfig` khóa cứng `billing_db` (bỏ qua `DATABASE_NAME=user_db`). `billing-final-verification.spec.ts` quét toàn bộ AST/metadata & mã nguồn xác nhận `0` cross-DB `JOIN` và `0` foreign ORM relation; `user_id`, `recipient_id`, `product_id` lưu scalar kèm `_snapshot` JSONB; làm giàu tên/email trên `/admin/referrals` gọi qua HTTP `ResilientHttpService` có `try/catch` fallback `null`. |
| **1.3. API Gateway không chứa nghiệp vụ tiền/Coin** | **PASS (`DONE_TESTED`)** | Toàn bộ tính giá gói, kiểm tra hạn mức, cộng/trừ Coin, quay thưởng, quy đổi và rút tiền nằm 100% trong `apps/billing-service`. |
| **2.1. `>= 4` REST Endpoints, Swagger `/docs` tiếng Việt & `GET /health` ngoài `/api/v1`** | **PASS (`DONE_TESTED`)** | Có **`117` REST endpoints** (`1` `GET /health` ngoài `/api/v1` + `116` endpoints `/api/v1/*`). 100% controller có `@ApiTags`, 100% route có `@ApiOperation({ summary })` tiếng Việt bắt đầu bằng `M09`/`M10`, không trùng route. |
| **2.2. Lỗi nghiệp vụ trả `4xx` kèm `errorCode` viết hoa** | **PASS (`DONE_TESTED`)** | Chuẩn hóa đầy đủ `400` (`INSUFFICIENT_COIN_BALANCE`, `VALIDATION_ERROR`), `403` (`AUTH_OWNERSHIP_MISMATCH`, `DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED`, `WITHDRAWAL_NOT_ALLOWED`), `404` (`ORDER_NOT_FOUND`, `VOUCHER_NOT_FOUND`), `409` (`ALREADY_CHECKED_IN_TODAY`, `PLAN_ALREADY_ACTIVE`, `IDEMPOTENCY_KEY_REUSED`), `422` (`VIEW_DURATION_TOO_SHORT`, `INVALID_VIDEO_ASPECT_RATIO`). |
| **3.1. Giao tiếp liên service qua `ResilientHttpService` + đọc `*_SERVICE_URL` từ env** | **PASS (`DONE_TESTED`)** | Không dùng `axios` hay `fetch` trần cho `SVC-1..4` (kiểm chứng tự động trong `billing-final-verification.spec.ts`). Đọc `USER_SERVICE_URL`, `CATALOG_SERVICE_URL`, `MATCHING_SERVICE_URL`, `REMINDER_SERVICE_URL`, `BILLING_SERVICE_URL`. `TingeeClient` tách riêng cho provider HTTPS bên ngoài. |
| **3.2. `4xx` không retry / không mở Circuit Breaker; `5xx`/timeout retry hữu hạn** | **PASS (`DONE_TESTED`)** | Đã kiểm chứng trong `billing-concurrency-failure.e2e.spec.ts` & `DurableOutboxService`: lỗi `4xx` chuyển thẳng sang `DEAD` (`NON_RETRYABLE_4XX`), không retry; lỗi `503`/timeout retry hữu hạn theo `OUTBOX_RETRY_SCHEDULE_MS`. |
| **3.3. Saga Compensation (`/wallet/refund`) & Outbox khi `SVC-1` lỗi sau thanh toán** | **PASS (`DONE_TESTED`)** | `/api/v1/wallet/refund` hoàn Coin nguyên tử cho `SVC-3`, chống hoàn lố (`409 REFUND_EXCEEDS_DEDUCTION`). Đơn đã thu tiền nhưng `SVC-1` lỗi được giữ `PAID_PENDING_SYNC` + ghi `outbox_event` để đồng bộ bù, tuyệt đối không hoàn nhầm tiền đã xác nhận. |
| **4.1–4.5. TypeScript nghiêm ngặt, không `any`, không `async` thiếu `await`, `{ infer: true }`, test `should ...`, không lộ secret** | **PASS (`DONE_TESTED`)** | `npm run lint` đạt `0` lỗi; `BillingTypeOrmConfigService` dùng `configService.get('database', { infer: true })`; 100% bài test bắt đầu bằng `should `; quét GitGuardian trên toàn bộ test fixtures đạt `0` vi phạm. |

---

## 3. Kiểm kê Đầy đủ Danh sách File trong `apps/billing-service/**`

1. **Tài liệu & Cấu hình cấp dịch vụ (`9` files)**:
   - `CLAUDE.md`, `AGENTS.md`, `IMPLEMENTATION_REPORT.md`, `AUDIT_P00_P15_PROJECT_RULES.md`, `tsconfig.app.json`
   - `docs/MIGRATIONS.md`, `docs/SECURITY.md`, `docs/OPERATIONS_RESILIENCE.md`, `docs/SUBSCRIPTION_RECONCILIATION.md`, `docs/E2E_CONCURRENCY_TEST_MATRIX.md`
2. **Bootstrap, Config, Common Guards/Utils & Database/Migrations (`43` files trong `src/`)**:
   - `src/main.ts`, `src/billing.module.ts`, `src/billing-health.controller.ts`
   - `src/config/{app,database,security,tingee}.config.ts` + `*-config.type.ts`
   - `src/common/auth/billing-auth.module.ts`, `src/common/decorators/{auth,auth-metadata,principal}.decorator.ts`, `src/common/guards/{jwt-auth,roles-ownership,service-auth,webhook-signature}.guard.ts`, `webhook-verifiers.ts`, `guard.util.ts`
   - `src/common/http/{billing-http.module,raw-body.util}.ts`, `src/common/swagger-tags.ts`, `src/common/utils/{admin-redaction,audit-request-context,date,env,log-mask,mandate-crypto,numeric.transformer,return-url,structured-logger}.ts`
   - `src/database/{data-source,typeorm-config.service,migration-helpers}.ts` & `23` file migrations `src/database/migrations/1794096000000..1794096000022-*.ts`
3. **Module M09 — Subscription, Payments & Tingee (`32` files trong `src/`)**:
   - `src/modules/tingee/{tingee.module,tingee.client,tingee-signer,tingee-http.transport,tingee.errors,tingee.types}.ts`
   - `src/modules/payments/adapters/{payment-adapters.module,tingee-payment-gateway.adapter,tingee-direct-debit.adapter,tingee-error.mapper,index}.ts`
   - `src/modules/subscription/{subscription.module,subscription.controller,subscription.service,subscription.repository,subscription-entitlement.policy,payment-provider.adapter,tingee-webhook.router}.ts`, `entities/*` (`3` entities), và `dto/*` (`11` DTO files).
4. **Module M10 — Wallet, Gamification, Video, Referral, Conversion, Withdrawal & Voucher (`33` files trong `src/`)**:
   - `src/modules/wallet/{wallet.module,wallet.controller,reward-video.controller,referral.controller,voucher.controller,admin-coin-governance.controller,admin-lucky-spin.controller,admin-reward-video.controller,admin-withdrawal.controller,admin-voucher.controller}.ts`
   - `src/modules/wallet/{wallet.service,wallet.repository,coin-ledger.service,checkin-reward-policy,recipient-completed-consumer.adapter}.ts`, `entities/*` (`6` entities), và `dto/*` (`11` DTO files).
5. **Module Integration, Jobs & Admin Reporting (`18` files trong `src/`)**:
   - `src/modules/integration/{integration.module,durable-inbox.service,durable-outbox.service,billing-monitoring.service,billing-integration.repository,dto/billing-integration.dto}.ts`
   - `src/modules/jobs/{jobs.module,billing-jobs.controller,billing-jobs.service,billing-jobs.repository,billing-distributed-lock.service,billing-reconciliation.service,dto/billing-jobs.dto}.ts`
   - `src/modules/admin-reporting/{admin-billing-reporting.module,admin-billing-reporting.controller,admin-billing-reporting.service,admin-billing-reporting.repository,dto/admin-billing-reporting.dto}.ts`
6. **Bộ Kiểm thử Unit / Contract / E2E / Concurrency / Final Verification (`56` files tập trung trong `test/`)**:
   - Hạ tầng & E2E gốc: `test/billing-test-app.ts`, `test/contract-scenario.ts`, `test/billing-contract.regression.spec.ts`, `test/billing-full-flow.e2e.spec.ts`, `test/billing-concurrency-failure.e2e.spec.ts`, `test/billing-final-verification.spec.ts`, `test/billing-full-flow.postgres.integration.spec.ts`, `test/tingee-uat.smoke.spec.ts`, `test/billing-auth.e2e.spec.ts`, `test/billing-health.controller.spec.ts`.
   - Kiểm thử theo module đối xứng `src/`: `test/common/**` (`4` suites), `test/config/**` (`2` suites), `test/database/**` (`4` suites), `test/modules/**` (`36` suites gồm `subscription`, `wallet`, `tingee`, `payments`, `jobs`, `admin-reporting`, `entities/schema`).

---

## 4. Danh mục Đầy đủ 105 REST Endpoints (API Catalog & Requirement Mapping)

### 4.1. Health & Nhóm `S01–S16` + Webhooks (M09 Subscriptions & Payments — `20` Endpoints)

| Req ID | Method & Path | Guard / Actor | Controller & DTO chính | Mã lỗi `4xx` tiêu biểu | Trạng thái |
|---|---|---|---|---|---|
| `H01` | `GET /health` | `@PublicBillingRoute` | `BillingHealthController` -> `BillingHealthResponseDto` | `503 BILLING_DATABASE_UNAVAILABLE` | `DONE_TESTED` |
| `S01` | `GET /api/v1/subscriptions/plans` | `@PublicBillingRoute` | `SubscriptionController` -> `SubscriptionPlanDto[]` | — | `DONE_TESTED` |
| `S02` | `GET /api/v1/subscriptions/me` | `@UserOwned` | `SubscriptionController` -> `MySubscriptionResponseDto` | `401`, `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `S03` | `POST /api/v1/subscriptions/checkout` | `@UserOwned` | `CheckoutSubscriptionDto` | `400 UNSUPPORTED_PAYMENT_METHOD`, `409 PLAN_ALREADY_ACTIVE` | `DONE_TESTED` |
| `S04` | `GET /api/v1/subscriptions/checkout/:orderId` | `@UserOwned` | `CheckoutOrderStatusResponseDto` | `403 FORBIDDEN_ORDER_OWNER`, `404 ORDER_NOT_FOUND` | `DONE_TESTED` |
| `S05` | `GET /api/v1/subscriptions/direct-debit/banks` | `@PublicBillingRoute` | `SupportedDirectDebitBankDto[]` | — | `DONE_TESTED` |
| `S06` | `POST /api/v1/subscriptions/direct-debit/authorize` | `@UserAuth` | `AuthorizeDirectDebitDto` | `422 UNSUPPORTED_DIRECT_DEBIT_BANK`, `400 INVALID_RETURN_URL` | `DONE_TESTED` |
| `S07` | `GET /api/v1/subscriptions/direct-debit/status` | `@UserAuth` | `DirectDebitStatusQueryDto` | `403 FORBIDDEN_MANDATE_OWNER`, `404 MANDATE_NOT_FOUND` | `DONE_TESTED` |
| `S08` | `POST /api/v1/subscriptions/direct-debit/unlink` | `@UserAuth` | `UnlinkDirectDebitDto` | `403 FORBIDDEN_MANDATE_OWNER`, `409 MANDATE_ALREADY_UNLINKED` | `DONE_TESTED` |
| `S09` | `POST /api/v1/subscriptions/trial` | `@UserAuth` | `StartTrialSubscriptionDto` | `403 TRIAL_POLICY_DISABLED`, `403 TRIAL_NOT_ELIGIBLE` | `DONE_TESTED` |
| `S10` | `POST /api/v1/subscriptions/change-plan` | `@UserAuth` | `ChangeSubscriptionPlanDto` | `409 PLAN_ALREADY_ACTIVE`, `422 CHANGE_PLAN_POLICY_NOT_CONFIGURED` | `DONE_TESTED` |
| `S11` | `POST /api/v1/subscriptions/cancel` | `@UserAuth` | `CancelSubscriptionDto` | `404 ACTIVE_SUBSCRIPTION_NOT_FOUND` | `DONE_TESTED` |
| `S12` | `PATCH /api/v1/subscriptions/auto-renew` | `@UserAuth` | `UpdateAutoRenewDto` | `422 AUTO_RENEW_REQUIRES_ACTIVE_MANDATE` | `DONE_TESTED` |
| `S13` | `PATCH /api/v1/subscriptions/payment-method` | `@UserAuth` | `UpdatePaymentMethodDto` | `422 DIRECT_DEBIT_MANDATE_REQUIRED` | `DONE_TESTED` |
| `S14` | `GET /api/v1/payments/history` | `@UserAuth` | `PaymentHistoryQueryDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `S15` | `GET /api/v1/payments/:paymentId/receipt` | `@UserAuth` | `PaymentReceiptResponseDto` | `403 FORBIDDEN_PAYMENT_OWNER`, `409 RECEIPT_NOT_AVAILABLE` | `DONE_TESTED` |
| `S16` | `GET /api/v1/payments/:paymentId/status` | `@UserAuth` | `PaymentStatusQueryDto` | `403 FORBIDDEN_PAYMENT_OWNER`, `404 PAYMENT_NOT_FOUND` | `DONE_TESTED` |
| `WH01` | `POST /api/v1/payments/tingee/gateway-webhook` | `@SignedWebhook('TINGEE')` | `PaymentWebhookController` -> `TingeeGatewayWebhookDto` | `401 WEBHOOK_SIGNATURE_INVALID`, `400 WEBHOOK_AMOUNT_MISMATCH` | `DONE_TESTED` |
| `WH02` | `POST /api/v1/payments/tingee/direct-debit-webhook` | `@SignedWebhook('TINGEE')` | `PaymentWebhookController` -> `TingeeWebhookRouter` | `401 WEBHOOK_SIGNATURE_INVALID`, `409 INBOX_EVENT_PAYLOAD_CONFLICT` | `DONE_TESTED` |
| `WH03` | `POST /api/v1/payments/webhook` | `@SignedWebhook('ANY')` | `PaymentWebhookController` -> `LegacyPaymentWebhookDto` | `401 WEBHOOK_SIGNATURE_MISSING`, `401 WEBHOOK_TIMESTAMP_INVALID` | `DONE_TESTED` |

### 4.2. Nhóm `W01–W07`, `V01–V05`, `R01–R03`, `C01–C02`, `B01–B03`, `X01–X03`, `Q01–Q04` & `D5` (`35` Endpoints)

| Req ID | Method & Path | Guard / Actor | Controller & DTO chính | Mã lỗi `4xx` tiêu biểu | Trạng thái |
|---|---|---|---|---|---|
| `W01` | `GET /api/v1/wallet` | `@UserOwned(allowAdmin)` | `WalletController` -> `WalletOverviewResponseDto` | `401`, `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `W02` | `GET /api/v1/wallet/ledger` | `@UserOwned` | `GetWalletLedgerQueryDto` | `400 VALIDATION_ERROR`, `403` | `DONE_TESTED` |
| `W03A` | `GET /api/v1/wallet/checkin/status` | `@UserOwned` | `CheckinStatusResponseDto` | `401`, `403` | `DONE_TESTED` |
| `W03B` | `POST /api/v1/wallet/checkin` | `@UserOwned` | `DailyCheckinDto` | `409 ALREADY_CHECKED_IN_TODAY` | `DONE_TESTED` |
| `W04A` | `GET /api/v1/wallet/lucky-spin/config` | `@PublicBillingRoute` | `LuckySpinConfigResponseDto` | — | `DONE_TESTED` |
| `W04B` | `GET /api/v1/wallet/lucky-spin/rewards` | `@PublicBillingRoute` | `LuckySpinRewardItemDto[]` | — | `DONE_TESTED` |
| `W05A` | `POST /api/v1/wallet/lucky-spin` | `@UserAuth` | `ExecuteLuckySpinDto` | `400 INSUFFICIENT_COINS`, `403 DAILY_SPIN_QUOTA_EXCEEDED` | `DONE_TESTED` |
| `W05B` | `GET /api/v1/wallet/lucky-spin/history` | `@UserAuth` | `GetLuckySpinHistoryQueryDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `W06` | `POST /api/v1/wallet/product-views/start` | `@UserAuth` | `StartProductViewSessionDto` | `400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN` | `DONE_TESTED` |
| `W07` | `POST /api/v1/wallet/product-views/:sessionId/complete` | `@UserAuth` | `CompleteProductViewSessionDto` | `422 VIEW_DURATION_TOO_SHORT`, `409 VIEW_ALREADY_REWARDED`, `403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED` | `DONE_TESTED` |
| `V01` | `GET /api/v1/videos/feed` | `@PublicBillingRoute` | `RewardVideoController` -> `GetVideoFeedQueryDto` | — | `DONE_TESTED` |
| `V02` | `POST /api/v1/videos/:videoId/view-sessions` | `@UserAuth` | `StartVideoViewSessionDto` | `422 VIDEO_NOT_AVAILABLE_FOR_REWARD` | `DONE_TESTED` |
| `V03` | `POST /api/v1/videos/view-sessions/:sessionId/heartbeat` | `@UserAuth` | `VideoHeartbeatDto` | `422 VIDEO_HEARTBEAT_NON_MONOTONIC`, `422 SYNTHETIC_WATCH_PROGRESS_LEAP` | `DONE_TESTED` |
| `V04` | `POST /api/v1/videos/view-sessions/:sessionId/claim` | `@UserAuth` | `ClaimVideoRewardDto` | `422 VIDEO_WATCH_DURATION_TOO_SHORT`, `409 VIDEO_REPEAT_REWARD_NOT_ALLOWED`, `403 DAILY_VIDEO_REWARD_QUOTA_EXCEEDED` | `DONE_TESTED` |
| `V05` | `GET /api/v1/wallet/video-rewards/status` | `@UserAuth` | `WalletController` -> `VideoRewardStatusDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `R01` | `GET /api/v1/referrals/me` | `@UserAuth` | `ReferralController` -> `ReferralMeResponseDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `R02` | `POST /api/v1/referrals/apply` | `@UserAuth` | `ApplyReferralCodeDto` | `422 SELF_REFERRAL_FORBIDDEN`, `422 REFERRAL_LOOP_DETECTED`, `409 DUPLICATE_REFERRER_FORBIDDEN` | `DONE_TESTED` |
| `R03` | `GET /api/v1/referrals/history` | `@UserAuth` | `GetReferralHistoryQueryDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `C01` | `GET /api/v1/wallet/conversion-rate` | `@UserAuth(allowAdmin)` | `ConversionRateResponseDto` | `401` | `DONE_TESTED` |
| `C02` | `POST /api/v1/wallet/conversion/quote` | `@UserAuth` | `CreateConversionQuoteDto` | `422 CONVERSION_AMOUNT_OUT_OF_RANGE`, `422 NET_VND_BELOW_MINIMUM` | `DONE_TESTED` |
| `B01` | `GET /api/v1/wallet/bank-accounts` | `@UserAuth` | `UserBankAccountDto[]` | `503 BANK_ENCRYPTION_KEY_NOT_CONFIGURED` | `DONE_TESTED` |
| `B02` | `POST /api/v1/wallet/bank-accounts` | `@UserAuth` | `CreateUserBankAccountDto` | `409 DUPLICATE_BANK_ACCOUNT`, `403 BANK_ACCOUNT_LIMIT_EXCEEDED` | `DONE_TESTED` |
| `B03` | `DELETE /api/v1/wallet/bank-accounts/:id` | `@UserAuth` | `DeleteUserBankAccountDto` | `403 FORBIDDEN_BANK_ACCOUNT_OWNER`, `404` | `DONE_TESTED` |
| `X01` | `POST /api/v1/wallet/withdrawals` | `@UserAuth` | `CreateWithdrawalRequestDto` | `403 WITHDRAWAL_NOT_ALLOWED`, `409 CONVERSION_QUOTE_OUTDATED`, `400 INSUFFICIENT_WITHDRAWABLE_COIN` | `DONE_TESTED` |
| `X02` | `GET /api/v1/wallet/withdrawals` | `@UserAuth` | `ListUserWithdrawalsQueryDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `X03` | `GET /api/v1/wallet/withdrawals/:id` | `@UserAuth` | `UserWithdrawalDetailDto` | `403 FORBIDDEN_WITHDRAWAL_OWNER`, `404` | `DONE_TESTED` |
| `Q01` | `GET /api/v1/vouchers` | `@PublicBillingRoute` | `VoucherController` -> `ListPublicVouchersQueryDto` | — | `DONE_TESTED` |
| `Q02` | `GET /api/v1/vouchers/me` | `@UserAuth` | `ListMyVouchersQueryDto` | `403 AUTH_OWNERSHIP_MISMATCH` | `DONE_TESTED` |
| `Q03` | `GET /api/v1/vouchers/:id` | `@PublicBillingRoute` / `@UserAuth` | `GetVoucherDetailQueryDto` | `403 FORBIDDEN_VOUCHER_CODE_ACCESS`, `404 VOUCHER_NOT_FOUND` | `DONE_TESTED` |
| `Q04` | `POST /api/v1/vouchers/:id/redeem` | `@UserAuth` | `RedeemVoucherDto` | `409 VOUCHER_OUT_OF_STOCK`, `403 VOUCHER_USER_LIMIT_EXCEEDED`, `400 INSUFFICIENT_COIN_BALANCE` | `DONE_TESTED` |
| `D5-01` | `POST /api/v1/wallet/deduct` | `@ServiceOnly(['matching-service'])` | `DeductWalletCoinDto` | `400 INSUFFICIENT_COIN_BALANCE`, `409 IDEMPOTENCY_KEY_REUSED` | `DONE_TESTED` |
| `D5-02` | `POST /api/v1/wallet/refund` | `@ServiceOnly(['matching-service'])` | `RefundWalletCoinDto` | `404 ORIGINAL_DEDUCTION_NOT_FOUND`, `409 REFUND_EXCEEDS_DEDUCTION` | `DONE_TESTED` |
| `D5-03` | `POST /api/v1/wallet/events/recipient-completed` | `@ServiceOnly(['user-service'])` | `RecipientCompletedEventDto` | `401 SERVICE_AUTH_REQUIRED` | `DONE_TESTED` |
| `D5-04` | `POST /api/v1/internal/referrals/eligible-event` | `@ServiceAuth(['user-service'])` | `ReferralEligibleEventDto` | `401 SERVICE_AUTH_REQUIRED` | `DONE_TESTED` |
| `D5-05` | `POST /api/v1/internal/subscriptions/renew` | `@ServiceAuth` | `InternalSubscriptionController` -> `RunSubscriptionRenewalDto` | `403 PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN` | `DONE_TESTED` |

### 4.3. Nhóm Quản trị & Vận hành `A01–A42` + Admin Enhancements + Ops Addenda (`60` Endpoints — 100% `@AdminAuth()`)

| Req ID | Method & Path | Chức năng quản trị / vận hành & Bất biến bảo vệ | Trạng thái |
|---|---|---|---|
| `A01..A03` | `GET` / `POST` / `PATCH /api/v1/admin/subscription-plans(/:id)` | Quản lý gói Subscription chuẩn hóa hạng trả phí `PRO` duy nhất (`PRO_MONTHLY` 30 ngày & `PRO_YEARLY` 365 ngày + `FREE`; khóa tạo/bật gói `PLUS`, bảo toàn snapshot `'PLUS'` lịch sử, CAS `expectedVersion`) | `DONE_TESTED` |
| `A04..A07` | `GET` / `POST` / `POST sync` / `PATCH /api/v1/admin/direct-debit/banks(/:id)` | Quản lý ngân hàng Direct Debit đã chứng nhận, giữ chữ số `0` đầu của `bankBin`, cấm đồng nhất `GET /v1/get-banks` Banking/VA (`422`) | `DONE_TESTED` |
| `A04B..A04F` | `GET` / `POST` / `POST bulk` / `PATCH :id` / `DELETE :id` dưới `/api/v1/admin/banks` | Quản lý ngân hàng hợp nhất rút tiền (`supportsWithdrawal`) + tự động gia hạn (`supportsAutoRenew`), thêm hàng loạt `/bulk`, xóa cứng hoặc soft-delete (`deleted_at` + tắt `enabled`) khi có dữ liệu liên kết | `DONE_TESTED` |
| `A08..A09` | `GET` / `PUT /api/v1/admin/coin-settings` | Cấu hình phiên bản Check-in/Streak, số xu giới thiệu (Referral) & Lucky Spin (`expectedVersion`, chặn bật Referral/Paid Spin trên Prod khi chưa duyệt) | `DONE_TESTED` |
| `A10..A11` | `GET` / `POST /api/v1/admin/coin-conversion-rules` | Quy tắc tỷ giá số nguyên `vndUnit/coinUnit`, làm tròn `FLOOR`/`HALF_UP`/`CEIL`, chống chồng lấn `[effectiveAt, expiresAt)` | `DONE_TESTED` |
| `A12..A13` | `GET` / `PUT /api/v1/admin/withdrawal-settings` | Hạn mức rút tiền tối thiểu/tối đa, `cooldownSeconds`, `autoRejectEnabled`, chặn nguồn Coin khuyến mãi (`VIDEO_REWARD`/`LUCKY_SPIN`) | `DONE_TESTED` |
| `A14..A21` | `GET/PUT config`, `GET/POST rewards`, `PATCH/DELETE rewards/:id`, `POST publish`, `GET statistics` dưới `/api/v1/admin/lucky-spin/*` | Luồng nháp `DRAFT` -> phát hành nguyên tử `PUBLISHED` (`ARCHIVED` bản cũ), `normalizedProbabilityPct`, khóa kho `VOUCHER`, thống kê có phân trang | `DONE_TESTED` |
| `A22..A26` + `A22B..C` | `POST /admin/reward-videos/upload`, `GET/POST /admin/reward-videos`, `PATCH/DELETE /admin/reward-videos/:videoId`, `GET/PUT /admin/video-reward-settings` | Upload video Cloudinary (`SHA-1`, MIME/size validation), cấu hình số xu `rewardCoin` từng video, bắt buộc xem hết 100% thời lượng (`durationSeconds`), 1 user chỉ nhận 1 lần trọn đời/video (`alreadyRewarded`), xóa mềm/xóa cứng kèm Cloudinary | `DONE_TESTED` |
| `A27..A33` | `GET`, `GET :id`, `POST :id/{approve,reject,start-payout,mark-paid}`, `POST auto-reject-expired` dưới `/api/v1/admin/withdrawals` | Duyệt chi hộ VND tự động qua Tingee Direct Link (`503 TINGEE_PAYOUT_NOT_CONFIGURED` fail-closed trước khi sửa DB nếu chưa cấu hình), từ chối hoàn mở khóa `lockedCoin -> availableCoin` nguyên tử | `DONE_TESTED` |
| `A34..A38` + `A36B..C` | `GET/POST /admin/vouchers`, `GET/PATCH/DELETE /admin/vouchers/:id`, `POST /admin/vouchers/:id/codes/import`, `GET /admin/voucher-redemptions` | Chi tiết voucher kèm tồn kho mã `codeStockStats`, xóa cứng nếu chưa phát hành hoặc vô hiệu hóa mềm (`SOFT_DISABLED` + `VOIDED` mã chưa cấp) bảo toàn mã user đã đổi | `DONE_TESTED` |
| `A39..A42` | `GET /admin/billing/dashboard`, `GET /admin/billing/audit-logs`, `GET /admin/payments`, `GET /admin/payments/:paymentId` | Dashboard doanh thu/thuê bao/Coin thực từ `billing_db`, nhật ký kiểm toán bất biến đã che secret, tra cứu giao dịch mua gói Pro 100% read-only | `DONE_TESTED` |
| `OPS01..08` + `OPS03B` | `GET /admin/subscriptions`, `GET /admin/referrals`, `GET /admin/wallets`, `GET /admin/wallet/ledger`, `GET /admin/billing/{monitoring/readiness,monitoring/metrics,reconciliation/report,failed-events}`, `POST /admin/billing/jobs/run` | Theo dõi số dư/tổng nhận/tổng tiêu từng user (`GET /admin/wallets`), sổ cái toàn cục, làm giàu HTTP `email`/`fullName` trên `GET /admin/referrals` từ `SVC-1`, readiness/metrics, đối soát chỉ đọc và 5 job nền | `DONE_TESTED` |

---

## 5. Kiểm toán Định tuyến qua API Gateway (`apps/api-gateway`)

Đối chiếu tự động (read-only) với [`apps/api-gateway/src/gateway.controller.ts`](../../apps/api-gateway/src/gateway.controller.ts) (dòng 103–124 & 226–295):

| Phân nhóm | Số lượng | Prefix / Đường dẫn | Trạng thái trên `api-gateway` hiện tại & Hành động cần Phong thực hiện |
|---|---:|---|---|
| **Đã có prefix trên Gateway** | **`41`** | `/api/v1/subscriptions/*` (`13`), `/api/v1/payments/*` (`6`), `/api/v1/wallet/*` (`22`) | **ĐÃ ĐỊNH TUYẾN PREFIX**, nhưng `proxyRequest` hiện: (1) dùng fallback `'secret_jwt_giftmatch_mvp'`, (2) chưa forward `Idempotency-Key`, (3) ép status thành công về `200`, và (4) không giữ `rawBody`/header chữ ký cho 3 webhook `/api/v1/payments/*webhook*` (provider phải gọi thẳng `billing-service` hoặc Gateway phải forward nguyên vẹn raw body + header chữ ký). |
| **Route Client chưa khai báo trên Gateway** | **`11`** | `/api/v1/videos/*` (`4`), `/api/v1/referrals/*` (`3`), `/api/v1/vouchers/*` (`4`) | **CHƯA ĐỊNH TUYẾN (`404 GATEWAY_ROUTE_NOT_FOUND`)** — Đề xuất **Phong** thêm 3 prefix `/api/v1/videos`, `/api/v1/referrals`, `/api/v1/vouchers` trỏ về `BILLING_SERVICE_URL` (`http://localhost:3005`). |
| **Route Admin chưa khai báo trên Gateway** | **`50`** | `/api/v1/admin/*` (gồm `subscription-plans`, `direct-debit`, `coin-settings`, `coin-conversion-rules`, `withdrawal-settings`, `lucky-spin`, `reward-videos`, `video-reward-settings`, `withdrawals`, `vouchers`, `voucher-redemptions`, `payments`, `subscriptions`, `referrals`, `wallet`, `billing`) | **CHƯA ĐỊNH TUYẾN (`404 GATEWAY_ROUTE_NOT_FOUND`)** — Nếu Admin Web Portal đi qua cổng `:8080`, đề xuất **Phong** thêm các prefix `/api/v1/admin/...` của Billing vào `routeTable`. |
| **Route Nội bộ Service-to-Service** | **`2`** | `POST /api/v1/internal/subscriptions/renew`, `POST /api/v1/internal/referrals/eligible-event` (+ 3 route `D5` dưới `/wallet/*`) | **KHÔNG PUBLIC QUA GATEWAY** — Chỉ gọi nội bộ trực tiếp tới `BILLING_SERVICE_URL` kèm `x-internal-service-name` + `x-internal-service-token`. |
| **Health Probe** | **`1`** | `GET /health` | **ĐÃ TÍCH HỢP** — `GatewayController.health()` (`GET /api/health`) đã gọi `${BILLING_SERVICE_URL}/health`. |

---

## 6. Cơ sở Dữ liệu `billing_db`, 23 Safe Migrations & Đối soát Dữ liệu

1. **An toàn Schema & Migration (`M001..M023`)**:
   - `synchronize: false` và `dropSchema: false` bị khóa cứng tại `BillingTypeOrmConfigService`.
   - Toàn bộ `23` migrations (`1794096000000-BillingIdempotencyFoundation` -> `1794096000022-BillingIntegrationOutboxJobsAndLocks`) tuân thủ nghiêm ngặt nguyên tắc **chỉ mở rộng (additive-only)**: không `DROP`/`TRUNCATE`/`DELETE` bảng gốc, kiểm tra dữ liệu trước khi gắn `CHECK`/`UNIQUE` (`assertNoViolations`), và từ chối `down` (`BILLING_MIGRATION_DOWN_REFUSED`) nếu bảng/cột đã phát sinh dữ liệu.
   - Chi tiết từng migration `M001..M023` được lưu đầy đủ tại [`./docs/MIGRATIONS.md`](./docs/MIGRATIONS.md).
2. **Đối soát Chỉ đọc (Read-Only Reconciliation — Không tự Backfill mù)**:
   - Seed gốc của dự án có `user_id = 1` (`120 Coin`), `user_id = 2` (`500 Coin`) trong `user_wallet` nhưng `coin_ledger` trống, và `user_id = 2` lệch tier giữa `user_db` (`PRO/100`), RAM `SVC-1` (`PLUS/50`) và `billing_db` (`FREE/3`).
   - Billing **không tự tạo bút toán giả hay tự kích hoạt gói khi chưa thu tiền**, mà phát hiện minh bạch qua 2 view SQL (`v_billing_wallet_reconciliation`, `v_billing_payment_reconciliation`) và endpoint `GET /api/v1/admin/billing/reconciliation/report` (`mutatedDatabase: false`, `autoBackfillPerformed: false`).

---

## 7. Trạng thái Phụ thuộc Liên Dịch vụ & Phân công Nhóm (`ACTION FOR TEAM`)

| Thành phần phụ thuộc | Owner | Giao thức / Hợp đồng | Trạng thái hiện tại | Hành động đề xuất cho Owner (ngoài phạm vi sửa của Billing) |
|---|---|---|---|---|
| **`apps/api-gateway`** | **Phong** | Reverse Proxy `:8080 -> :3005` | **`BLOCKED` một phần** | 1) Đồng bộ `AUTH_JWT_SECRET` (bỏ fallback `'secret_jwt_giftmatch_mvp'`).<br>2) Thêm định tuyến cho `/api/v1/videos`, `/api/v1/referrals`, `/api/v1/vouchers` và `/api/v1/admin/*` của Billing.<br>3) Forward `idempotency-key`, giữ nguyên mã `201 Created`, và bảo toàn `rawBody` + chữ ký nếu proxy webhook. |
| **`SVC-1: user-service`** | **Tú** | Inbound: `/wallet/events/recipient-completed`, `/internal/referrals/eligible-event`<br>Outbound: `PATCH /internal/users/:userId/subscription-tier` | **`TESTED` (Contract) / `BLOCKED` (Live Header & DB Tier)** | 1) Đính kèm `x-internal-service-name: user-service` & `x-internal-service-token` tại `crm.controller.ts:274-285`.<br>2) Lưu `subscription_tier` & `max_recipients_quota` xuống bảng `user_db."user"` thay vì chỉ `Map` RAM tại `crm.controller.ts:330-346`, bổ sung guard xác thực nội bộ.<br>3) Thống nhất dữ liệu seed `user.id = 2`. |
| **`SVC-2: catalog-service`** | **Phong** | Outbound tùy chọn: kiểm chứng sản phẩm tồn tại khi xem sản phẩm (`BILLING_PRODUCT_VIEW_VERIFY_CATALOG=true`) | **`DONE_TESTED` (Fallback an toàn)** | Không bị chặn: Billing gọi qua `ResilientHttpService` tới `CATALOG_SERVICE_URL` khi bật cờ kiểm chứng danh mục. |
| **`SVC-3: matching-service`** | **Minh** | Inbound Saga: `POST /api/v1/wallet/deduct` & `POST /api/v1/wallet/refund` | **`TESTED` (Contract) / `BLOCKED` (Live Header)** | Đính kèm `x-internal-service-name: matching-service` & `x-internal-service-token` tại `matching.controller.ts:205-221` và `350-362`. |
| **`SVC-4: reminder-service` & Docker/Env** | **Hòa** | Outbound thông báo gia hạn (`SVC4_BILLING_NOTIFICATION`) + `docker-compose.yaml` & `env-example-relational` | **`BLOCKED` (Chưa có contract & Docker tắt)** | 1) Chốt endpoint nội bộ nhận thông báo gia hạn/hết hạn trên `SVC-4` (hiện Billing fail-closed an toàn).<br>2) Bổ sung các biến môi trường của Billing (Mục 8) vào `docker-compose.yaml` & `env-example-relational`. |
| **Provider `Tingee` (VietQR & Direct Debit)** | **Tingee / Merchant Ops** | `https://uat-open-api.tingee.vn` & `https://open-api.tingee.vn` (`HMAC-SHA512`) | **`TESTED` (Offline Signer/Mock) / `BLOCKED` (Live UAT & Prod)** | Cấp `TINGEE_CLIENT_ID`, `TINGEE_SECRET_TOKEN` môi trường UAT, cấu hình webhook callback URL và danh sách ngân hàng Direct Debit được chứng nhận cho merchant. |

---

## 8. Danh mục Biến Môi trường Đề xuất Bổ sung vào `env-example-relational` (KHÔNG chứa giá trị thật)

> Theo quy tắc dự án, Billing không tự sửa `env-example-relational` hay `docker-compose.yaml` ở thư mục gốc. Dưới đây là danh sách tên biến chuẩn để nhóm cập nhật:

```dotenv
# --- SVC-5: Billing Service Core & Database ---
BILLING_SERVICE_PORT=3005
BILLING_DATABASE_NAME=billing_db
BILLING_DATABASE_MIGRATIONS_RUN=false
BILLING_DATABASE_MAX_CONNECTIONS=20
BILLING_DATABASE_CONNECT_TIMEOUT_MS=5000
BILLING_DATABASE_STATEMENT_TIMEOUT_MS=15000
BILLING_HEALTH_DB_TIMEOUT_MS=2000
BILLING_BACKGROUND_WORKERS_ENABLED=false

# --- SVC-5: Security, Service Auth & AES-256-GCM Encryption Keys (generate >=32-byte random keys in secret manager) ---
AUTH_JWT_SECRET=
BILLING_INTERNAL_SERVICE_TOKENS=
BILLING_OUTBOUND_SERVICE_TOKEN=
BILLING_MANDATE_ENCRYPTION_KEY=
BILLING_BANK_ACCOUNT_ENCRYPTION_KEY=
BILLING_VOUCHER_ENCRYPTION_KEY=
BILLING_RETURN_URL_ALLOWED_HOSTS=localhost:3000
BILLING_REWARD_VIDEO_ALLOWED_HOSTS=cdn.giftmatch.vn,res.cloudinary.com

# --- SVC-5: Inter-Service Discovery URLs ---
USER_SERVICE_URL=http://localhost:3001
CATALOG_SERVICE_URL=http://localhost:3002
MATCHING_SERVICE_URL=http://localhost:3003
REMINDER_SERVICE_URL=http://localhost:3004
BILLING_SERVICE_URL=http://localhost:3005
BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED=false

# --- SVC-5: Tingee (VietQR + Direct Debit + Payout Direct Link) & Webhook Verification ---
TINGEE_ENV=uat
TINGEE_BASE_URL=https://uat-open-api.tingee.vn
TINGEE_API_VERSION=v1
TINGEE_CLIENT_ID=
TINGEE_SECRET_TOKEN=
TINGEE_TIMEOUT_MS=10000
TINGEE_MAX_RETRIES=2
TINGEE_VIETQR_MERCHANT_ID=
TINGEE_VIETQR_BANK_NAME=
TINGEE_VIETQR_ACCOUNT_NUMBER=
TINGEE_VIETQR_ACCOUNT_HOLDER_NAME=
TINGEE_PAYOUT_ENABLED=false
TINGEE_PAYOUT_AUTO_DISPATCH_ON_APPROVE=false
TINGEE_PAYOUT_MERCHANT_ID=
TINGEE_PAYOUT_DEVICE_ID=
TINGEE_PAYOUT_SOURCE_BANK_BIN=
TINGEE_PAYOUT_SOURCE_BANK_NAME=
TINGEE_PAYOUT_SOURCE_ACCOUNT_NUMBER=
BILLING_WEBHOOK_MAX_BODY_BYTES=65536
BILLING_WEBHOOK_MAX_AGE_SECONDS=86400
BILLING_WEBHOOK_MAX_FUTURE_SKEW_SECONDS=300

# --- SVC-5: Cloudinary Reward Video Upload (Admin M10) ---
CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=
CLOUDINARY_REWARD_VIDEO_FOLDER=gift-match/reward-videos
CLOUDINARY_MAX_VIDEO_BYTES=52428800
CLOUDINARY_TIMEOUT_MS=60000

# --- SVC-5: High-Risk Policy Gates (Fail-Closed = false by default) ---
BILLING_TRIAL_ENABLED=false
BILLING_PAID_SPIN_POLICY_APPROVED=false
BILLING_VIDEO_REWARD_POLICY_APPROVED=false
BILLING_REFERRAL_REWARD_POLICY_APPROVED=false
BILLING_WITHDRAWABLE_POLICY_ENABLED=false
BILLING_WITHDRAWAL_POLICY_APPROVED=false
BILLING_PROMO_CASHOUT_POLICY_APPROVED=false
```

---

## 9. Bằng chứng Thực thi Kiểm thử & Exit Codes Thực tế

| STT | Lệnh thực thi | Phạm vi xác minh | Exit Code | Kết quả thực tế |
|---:|---|---|---:|---|
| 1 | `npx eslint --fix "apps/billing-service/**/*.ts"` | Kiểm tra & chuẩn hóa ESLint/Prettier riêng trong `apps/billing-service` | **`0`** | `0` errors, `0` warnings |
| 2 | `npm run lint` | Kiểm tra ESLint toàn bộ monorepo (`{apps,libs,test}/**/*.ts`) | **`0`** | `0` errors, `0` warnings |
| 3 | `npm run build:billing` | Biên dịch riêng `apps/billing-service` (`nest build billing-service`) | **`0`** | Thành công |
| 4 | `npm run build` | Biên dịch toàn bộ 6 ứng dụng (`api-gateway` + 5 microservices) | **`0`** | Thành công cả 6 ứng dụng |
| 5 | `npm test` | Toàn bộ bộ kiểm thử Jest trên toàn repository | **`0`** | **`61 passed`**, `5 skipped` (66 suites); **`330 passed`**, `30 skipped` (360 tests); **`0 failed`** |
| 6 | `npx jest apps/matching-service apps/user-service libs/common --runInBand` | Kiểm thử hồi quy read-only trên `SVC-1`, `SVC-3` và `@app/common` | **`0`** | `4 passed` suites, `10 passed` tests |

> **Ghi chú trung thực về 5 suites `SKIPPED`**: Gồm `billing-db.smoke.spec.ts`, `billing-schema.smoke.spec.ts`, `billing-migrations.integration.spec.ts`, `coin-ledger.integration.spec.ts`, và `billing-full-flow.postgres.integration.spec.ts` (cùng 1 test live UAT trong `tingee-uat.smoke.spec.ts`). Các suite này yêu cầu PostgreSQL thật tại `localhost:5432` và/hoặc credential Tingee UAT thật nên tự động `skip` an toàn khi Docker Desktop tắt — tuyệt đối không giả lập kết quả DB vật lý.

---

## 10. Hướng dẫn Release / Deploy An toàn & Kế hoạch Bàn giao Frontend (FE Handoff)

### 10.1. Quy trình Triển khai (Release & Deployment Runbook)
1. **Chuẩn bị Secret & Biến môi trường**: Cấp phát độc lập 4 khóa ≥ 32 ký tự ngẫu nhiên (`AUTH_JWT_SECRET` đồng bộ với `SVC-1`/Gateway, `BILLING_MANDATE_ENCRYPTION_KEY`, `BILLING_BANK_ACCOUNT_ENCRYPTION_KEY`, `BILLING_VOUCHER_ENCRYPTION_KEY`) và `BILLING_INTERNAL_SERVICE_TOKENS` trên trình quản lý bí mật; giữ các cờ chính sách tiền thật (`BILLING_WITHDRAWABLE_POLICY_ENABLED`, `BILLING_PAID_SPIN_POLICY_APPROVED`, ...) ở `false` cho đến khi có phê duyệt nghiệp vụ/pháp lý.
2. **Sao lưu & Chạy Migration `billing_db`**:
   - Sao lưu `billing_db`, chạy thử `migration:run` trên bản sao staging, kiểm tra `GET /api/v1/admin/billing/reconciliation/report` và 2 view đối soát, sau đó mới chạy `npm.cmd run typeorm -- --dataSource=apps/billing-service/src/database/data-source.ts migration:run`.
3. **Khởi chạy Dịch vụ & Workers**:
   - Khởi chạy `billing-service` (luôn kiểm tra `GET /health` trả `200` và `GET /api/v1/admin/billing/monitoring/readiness` trả `200`).
   - Chỉ bật `BILLING_BACKGROUND_WORKERS_ENABLED=true` (hoặc gọi `POST /api/v1/admin/billing/jobs/run` từ scheduler tập trung) sau khi `M023` (`billing_job_lock`) đã được áp dụng.
4. **Kiểm thử Khói UAT (Không thu tiền thật)**:
   - Cấu hình `TINGEE_ENV=uat`, kiểm tra tạo mã VietQR UAT và webhook chữ ký số trên tài khoản test trước khi mở lưu lượng người dùng.

### 10.2. Hướng dẫn Tích hợp cho Frontend (FE Mobile / Web & Admin Portal)
1. **Xác thực & Chống gửi trùng**:
   - Đính kèm `Authorization: Bearer <accessToken>` cho mọi API `USER`/`ADMIN`. Không dựa vào `userId` tự truyền khác token (sẽ bị từ chối `403`).
   - Sinh `Idempotency-Key` (UUID v4) mới cho mỗi thao tác nhấn nút thanh toán (`POST /subscriptions/checkout`), điểm danh, quay thưởng (`POST /wallet/lucky-spin`), đổi voucher (`POST /vouchers/:id/redeem`) và tạo lệnh rút tiền (`POST /wallet/withdrawals`). Nếu mạng chập chờn, retry lại với **cùng** `Idempotency-Key`.
2. **Luồng Mua gói VietQR (`BANK_TRANSFER`) & Ủy nhiệm chi (`DIRECT_DEBIT`)**:
   - Hiển thị danh sách gói từ `GET /api/v1/subscriptions/plans` và ngân hàng Direct Debit từ `GET /api/v1/subscriptions/direct-debit/banks` (lưu `bankBin` dạng `string`, giữ nguyên chữ số `0` ở đầu).
   - Sau khi người dùng quét QR hoặc quay về `returnUrl`, **tuyệt đối không dùng query trên `returnUrl` để kết luận đã thanh toán**; FE thực hiện polling ngắn `GET /api/v1/subscriptions/checkout/:orderId` hoặc `GET /api/v1/subscriptions/direct-debit/status` cho đến khi trạng thái chuyển sang `PAID` / `ACTIVE`, sau đó làm mới `GET /api/v1/subscriptions/me`.
3. **Luồng Ví Gift Coin, Nhiệm vụ, Quy đổi & Rút tiền**:
   - Mọi bộ đếm theo ngày (điểm danh, lượt quay miễn phí, xem sản phẩm `>= 30s`, xem video thưởng `9:16`) tính theo múi giờ `Asia/Ho_Chi_Minh` trả về từ server.
   - Luồng rút tiền gồm 3 bước tách biệt: (a) thêm tài khoản ngân hàng (`POST /wallet/bank-accounts` — UI chỉ nhận lại `maskedAccount` `****1234`), (b) lấy báo giá có thời hạn (`POST /wallet/conversion/quote` — chưa khóa Coin), (c) xác nhận tạo yêu cầu rút (`POST /wallet/withdrawals` — khóa `availableCoin -> lockedCoin` chờ Admin duyệt; nếu chính sách đang đóng `WITHDRAWAL_NOT_ALLOWED`, ẩn/khóa nút rút tiền theo cờ `withdrawablePolicyEnabled` từ `GET /wallet/conversion-rate`).
4. **Xử lý Mã lỗi Chuẩn hóa trên UI**:
   - Đọc trường `errorCode` viết hoa trong JSON lỗi `4xx` để hiển thị thông báo tiếng Việt thân thiện và **không tự động retry** các lỗi `4xx`.

