# SVC-5: Billing & Coin Service Context (`apps/billing-service`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và hướng dẫn tại [`../../docs/services-guide.md`](../../docs/services-guide.md).

## Vai trò & Phạm vi dữ liệu
- **Phụ trách**: **Phúc** (`M09 Thanh toán gói Subscription VietQR SePay/PayOS` + `M10 Ví Gift Coin, Điểm danh Streak, Lucky Spin`).
- **Cổng mặc định**: `3005` (`BILLING_SERVICE_PORT`) — **Database riêng**: `billing_db`.
- **Các bảng thuộc quyền sở hữu của `billing_db`**: `subscription_plan`, `user_subscription`, `payment_transaction`, `user_wallet`, `coin_ledger`, `daily_checkin`, `product_view_session`, `lucky_spin_reward`, `lucky_spin_log`.
- **File chính**: `src/billing.module.ts` (root), `src/main.ts`, `src/billing-health.controller.ts` (`GET /health`).
  - `src/modules/subscription/*`: `SubscriptionController` (`/api/v1/subscriptions/*`), `PaymentWebhookController` (`/api/v1/payments/webhook`), `SubscriptionService`, DTO, entity.
  - `src/modules/wallet/*`: `WalletController` (`/api/v1/wallet/*`), `WalletService`, DTO, entity.
  - `src/common/{guards,decorators,utils}`: JWT/ADMIN/SERVICE/webhook guard; `src/database/*`: TypeORM, migration.
  - Tài liệu: `docs/MIGRATIONS.md`, `docs/SECURITY.md`. Regression hợp đồng: `test/billing-contract.regression.spec.ts`.

## Quy tắc nghiệp vụ & Giao tiếp liên Service
- **Rule 4xx bắt buộc**:
  - Điểm danh 2 lần trong cùng 1 ngày -> trả lỗi `409 Conflict` (`ALREADY_CHECKED_IN_TODAY`).
  - Trừ Coin khi `coinBalance < amount` -> trả lỗi `400 Bad Request` (`INSUFFICIENT_COIN_BALANCE`).
  - Mua trùng gói VIP đang kích hoạt -> trả lỗi `409 Conflict` (`PLAN_ALREADY_ACTIVE`).
- **Chống xử lý trùng (Idempotency) & Hoàn tác Saga**:
  - Mọi giao dịch cộng/trừ/hoàn Coin và Webhook thanh toán bắt buộc kiểm tra `idempotencyKey` (hoặc `providerTxId`) để không cộng/trừ trùng lặp khi nhận request retry.
  - Khi nhận thanh toán gói VIP thành công (`POST /api/v1/payments/webhook`), gọi sang `SVC-1 (user-service)` (`PATCH /api/v1/internal/users/:userId/subscription-tier`) để nâng giới hạn hồ sơ người nhận lên 50.
