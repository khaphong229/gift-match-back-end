# payOS & VietQR Migration Handoff — GiftMatch Billing (`SVC-5`)

Tài liệu tóm tắt kiến trúc thanh toán, chi hộ, tra cứu ngân hàng và vòng đời gói thành viên sau khi thay thế hoàn toàn Tingee & Direct Debit.

---

## 1. Kiến trúc Thanh toán & Chi hộ Mới

| Nghiệp vụ | Nhà cung cấp | Endpoint / Cơ chế |
|---|---|---|
| Tạo mã QR thanh toán & gia hạn gói | **payOS** | `POST https://api-merchant.payos.vn/v2/payment-requests` (HMAC-SHA256) |
| Xác nhận thanh toán gói qua Webhook | **payOS** | `POST /api/v1/payments/payos/webhook` (`@SignedWebhook('PAYOS')`, HMAC-SHA256 + `inbox_message` chống trùng + `FOR UPDATE`) |
| Đối soát đơn thanh toán `PENDING` | **payOS** | `GET /v2/payment-requests/{id}` (kích hoạt từ `GET /subscriptions/checkout/:orderId` hoặc job `PAYMENT_RECONCILIATION`) |
| Danh sách ngân hàng hỗ trợ | **VietQR** | `GET https://api.vietqr.io/v2/banks` (kết hợp tùy biến/bật-tắt của Admin trong `supported_bank`) |
| Tra cứu tên chủ tài khoản nhận tiền | **VietQR** | `POST https://api.vietqr.io/v2/lookup` (`POST /api/v1/wallet/bank-accounts/lookup` & `/verify`) |
| Chi hộ tự động khi Admin duyệt rút tiền | **payOS Payout** | `POST https://api-merchant.payos.vn/v1/payouts` (`x-idempotency-key`, `x-signature` HMAC-SHA256, `safeToRetry = false`) |
| Đối soát & Webhook kết quả chi hộ | **payOS Payout** | `POST /api/v1/payments/payos/payout-webhook` (`@SignedWebhook('PAYOS_PAYOUT')`) & `GET /v1/payouts/{id}` / `GET /v1/payouts?referenceId=...` |
| Nhắc gia hạn gói thành viên | **Email (SVC-1 MailService)** | Job `SUBSCRIPTION_RENEWAL_REMINDER` gửi email trước khi hết hạn **3 ngày** (idempotent theo `(subscriptionId, expiresAt)`) |
| Hạ gói tự động khi hết hạn | **Billing -> SVC-1** | Job `SUBSCRIPTION_EXPIRY_DOWNGRADE` chuyển gói hết hạn sang `EXPIRED` và đồng bộ `tier = 'FREE'` sang `user-service` qua `ResilientHttpService` + `outbox_event` |

---

## 2. Cơ chế Xác thực Webhook, Chống Trùng Lặp & Hoàn Coin Chi hộ Thất bại

1. **Xác thực Webhook payOS**:
   - Mọi request tới `POST /api/v1/payments/payos/webhook` và `POST /api/v1/payments/payos/payout-webhook` đi qua `@SignedWebhook('PAYOS' | 'PAYOS_PAYOUT')`.
   - Cấm tuyệt đối Bearer JWT trên webhook (`401 WEBHOOK_JWT_FORBIDDEN`).
   - Ký lại chuỗi key-value sắp xếp alphabet của `data` bằng `HMAC-SHA256(checksumKey)` và so sánh hằng thời gian (`crypto.timingSafeEqual`).
   - Hỗ trợ gói tin kiểm tra URL đăng ký webhook của payOS (`orderCode === 123`).
2. **Chống xử lý giao dịch trùng lặp**:
   - Kiểm tra khóa `inbox_message (source, message_id)` + `event_fingerprint` + khóa dòng `SELECT ... FOR UPDATE`.
   - Đối chiếu `amount` nhận được khớp tuyệt đối với `payment_transaction.amount` / `coin_withdrawal_request.net_vnd`.
3. **Hoàn Coin nguyên tử khi xác nhận chi hộ thất bại**:
   - Nếu payOS trả trạng thái `PROCESSING` hoặc lỗi mạng/timeout/5xx -> giữ trạng thái `PROCESSING_PAYOUT` (KHÔNG mở khóa Coin sớm) và đối soát qua `PAYOUT_RECONCILIATION` hoặc webhook.
   - Khi payOS xác nhận `FAILED` / `CANCELLED` (hoặc từ chối xác định 4xx/business trước khi chuyển tiền): hệ thống chuyển `coin_payout_transaction.status = 'FAILED'`, `coin_withdrawal_request.status = 'FAILED'`, đồng thời gọi `unlockWalletCoinsForRejectedWithdrawal` (`coin_reservation: ACTIVE -> RELEASED`, `locked_coin -> available_coin`) **đúng 1 lần trong cùng transaction** kèm audit log.

---

## 3. Biến Môi trường Bắt buộc

Xem chi tiết tại `.env.example` và `env-example-relational`:
- **payOS Pay-in**: `PAYOS_BASE_URL`, `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY`, `PAYOS_TRANSFER_CONTENT_PREFIX`, `PAYOS_RETURN_URL`, `PAYOS_CANCEL_URL`
- **payOS Payout**: `PAYOS_PAYOUT_ENABLED`, `PAYOS_PAYOUT_AUTO_ON_APPROVE`, `PAYOS_PAYOUT_CLIENT_ID`, `PAYOS_PAYOUT_API_KEY`, `PAYOS_PAYOUT_CHECKSUM_KEY`, `PAYOS_PAYOUT_CATEGORY`
- **VietQR**: `VIETQR_CLIENT_ID`, `VIETQR_API_KEY`, `VIETQR_LOOKUP_TIMEOUT_MS`
- **Nhắc gia hạn & Hạ gói FREE**: `BILLING_RENEWAL_REMINDER_DAYS_BEFORE` (`3`), `BILLING_RENEWAL_REMINDER_POLL_INTERVAL_MS`, `BILLING_EXPIRY_DOWNGRADE_POLL_INTERVAL_MS`, `FRONTEND_DOMAIN`, `MAIL_*` (trên `user-service`).

---

## 4. Bảo toàn Dữ liệu Lịch sử

- Migration `1794096000033-BillingPayosVietqrAndRenewalReminder` chỉ bổ sung cột/index mới (`payos_order_code`, `renewal_reminder_sent_at`, `renewal_reminder_for_expires_at`), tuyệt đối **không** xóa bảng `direct_debit_mandate`, `subscription_renewal_attempt` hay sửa dữ liệu `payment_transaction` / `coin_payout_transaction` cũ của Tingee.
- Toàn bộ lịch sử thanh toán, biên nhận và báo cáo Admin vẫn đọc và hiển thị bình thường các giao dịch cũ.
