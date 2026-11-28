# Vận hành, Độ bền Tích hợp & Đối soát Tài chính — `SVC-5: Billing Service`

Tài liệu này mô tả kiến trúc Inbox/Outbox bền vững, hàng đợi sự kiện lỗi bền vững, tác vụ nền có khóa phân tán, đối soát chỉ đọc (read-only reconciliation), structured logging che thông tin nhạy cảm và giới hạn phụ thuộc bên ngoài của `apps/billing-service`.

---

## 1. Durable Inbox, Durable Outbox & Persistent Failed-Event Queue (`M023`)

Migration: `1794096000022-BillingIntegrationOutboxJobsAndLocks.ts` (`M023`).

### 1.1. Durable Inbox (`inbox_message`)
- Áp dụng cho webhook payOS (`PAYOS_WEBHOOK`, `PAYOS_PAYOUT_WEBHOOK`), webhook mô phỏng local/test (`LEGACY_WEBHOOK`), sự kiện thưởng người nhận (`USER_SERVICE_RECIPIENT`) và sự kiện đủ điều kiện giới thiệu (`USER_SERVICE_REFERRAL`). (Đã gỡ bỏ hoàn toàn `Tingee` / `SePay`).
- **Chống trùng lặp kép**:
  1. Khóa duy nhất `(source, message_id)`.
  2. Partial unique index `uq_inbox_message_event_fingerprint` trên `event_fingerprint` (SHA-256 của payload chuẩn hóa + source + messageId).
  3. Nếu trùng `(source, message_id)` nhưng khác `payload_hash`, hệ thống từ chối `409 INBOX_EVENT_PAYLOAD_CONFLICT` để chặn giả mạo hoặc xung đột nội dung sự kiện.
- Trạng thái hỗ trợ: `'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'FAILED' | 'DEAD' | 'IGNORED'`.

### 1.2. Durable Outbox (`outbox_event`)
- **Đồng bộ `SVC-1` (`SVC1_SUBSCRIPTION_TIER_SYNC`)**: gửi `PATCH /api/v1/internal/users/:userId/subscription-tier` qua `ResilientHttpService` kèm header `x-idempotency-key` và `x-request-id`. Khi thành công, cập nhật `outbox_event.status = 'PUBLISHED'`, chuyển `payment_transaction` từ `PAID_PENDING_SYNC` sang `PAID` và đánh dấu `syncStatus = 'SYNCED'`.
- **Thông báo `SVC-4` (`SVC4_BILLING_NOTIFICATION`)**: hiện `apps/reminder-service` (`SVC-4`) chưa có endpoint nội bộ nhận thông báo Billing. Mặc định (`BILLING_SVC4_NOTIFICATION_CONTRACT_ENABLED !== 'true'`), Outbox fail-closed và cách ly bản ghi với `failure_category = 'CONTRACT_NOT_SUPPORTED'` thay vì bắn mù request 404.
- **Chính sách Retry hữu hạn (Bounded Retry)**:
  - Lỗi `4xx` từ đích (trừ `408`/`429`): **tuyệt đối không retry** (`DEAD`, `failure_category = 'NON_RETRYABLE_4XX'`), đẩy ngay vào `billing_failed_event_queue` và ghi `billing_audit_log`.
  - Lỗi `5xx`, timeout hoặc đứt kết nối mạng: lên lịch retry hữu hạn theo `OUTBOX_RETRY_SCHEDULE_MS = [30s, 120s, 600s, 1800s]` qua cột `next_retry_at`. Khi vượt `max_attempts`, chuyển sang `DEAD` (`MAX_RETRIES_EXCEEDED`) và cách ly vào `billing_failed_event_queue`.

### 1.3. Persistent Failed-Event Queue (`billing_failed_event_queue`) — Minh bạch về RabbitMQ DLQ
- Repository hiện **chưa cài đặt** `@nestjs/microservices` hay `amqplib` trong root `package.json` (tệp ngoài phạm vi sửa của Billing).
- Vì vậy, Billing **KHÔNG** tuyên bố đã có live RabbitMQ broker consumer hay broker-native AMQP DLQ. Thay vào đó, Billing cài đặt **Persistent Failed-Event Queue** trên PostgreSQL (`billing_db.billing_failed_event_queue`, `queueTransport: 'PERSISTENT_FAILED_EVENT_TABLE'`, `rabbitMqBrokerConsumerActive: false`) để lưu trữ bền vững mọi poison message và sự kiện vượt ngưỡng retry (đã qua bộ lọc che bí mật/PII).

---

## 2. Tác vụ nền (Background Jobs), Lease Lock & Graceful Shutdown

7 tác vụ nền được điều phối tại `BillingJobsService`:
1. `SUBSCRIPTION_RENEWAL_REMINDER`: gửi email nhắc gia hạn trước khi gói trả phí hết hạn **3 ngày** (idempotent theo `(subscriptionId, expiresAt)` qua `POST /api/v1/internal/users/:userId/subscription-renewal-reminder` sang `user-service`).
2. `SUBSCRIPTION_EXPIRY_DOWNGRADE` (và `SUBSCRIPTION_LIFECYCLE` chạy gộp cả nhắc hạn + hạ gói): tự động chuyển các gói trả phí đã quá hạn `expires_at <= now` sang `EXPIRED` và đồng bộ hạ về gói `FREE` sang `user-service` kèm `outbox_event`.
3. `WITHDRAWAL_AUTO_REJECT`: tự động từ chối yêu cầu rút tiền `PENDING` quá hạn và mở khóa Coin an toàn.
4. `PAYMENT_RECONCILIATION`: đối soát chủ động các đơn `PENDING` với payOS (`GET /v2/payment-requests/{id}`) để tự kích hoạt gói nếu mất webhook mà không bao giờ dựa vào `returnUrl`.
5. `PAYOUT_RECONCILIATION`: tự động phát lệnh chi hộ payOS Payout (`POST /v1/payouts`, `safeToRetry: false`) cho các đơn `APPROVED` chưa chuyển và đối soát trạng thái các giao dịch `PROCESSING_PAYOUT` qua `GET /v1/payouts/{id}` / `GET /v1/payouts?referenceId=...`; tự động chuyển `FAILED` và **hoàn Coin đã khóa** khi payOS xác nhận thất bại.
6. `STUCK_PENDING`: dọn dẹp đơn `PENDING` quá `expires_at` (chỉ chuyển sang `EXPIRED` khi payOS xác nhận chưa thu tiền) và phát cảnh báo cho lệnh rút `PROCESSING_PAYOUT` treo (tuyệt đối không tự mở khóa Coin khi chưa có xác nhận `FAILED`/`CANCELLED` từ payOS).
7. `OUTBOX_RETRY_SYNC`: quét và phát lại các bản ghi `outbox_event` đến hạn `next_retry_at`.

### Bảo vệ chống chạy trùng & Đóng tiến trình an toàn
- **Khóa kép**: kết hợp `inProcessActiveJobs` (`Set`) trong RAM và bảng khóa phân tán `billing_job_lock` có `fence_token` tăng dần theo từng lần cấp lease (`WHERE locked_until <= now`).
- **Scheduler tự động trong Billing**: mặc định bật tự động khi `NODE_ENV !== 'test'` (có thể tắt chủ động bằng `BILLING_BACKGROUND_WORKERS_ENABLED=false`), dùng `.unref()` để không giữ treo event loop.
- **`OnApplicationShutdown`**: bật cờ `shuttingDown = true` (endpoint readiness lập tức trả `503 not_ready` để load balancer ngắt lưu lượng mới, từ chối nhận job mới `SKIPPED_SHUTTING_DOWN`), hủy toàn bộ interval timer và chờ (`Promise.allSettled`) các job đang chạy dở hoàn tất trước khi đóng kết nối DB.

---

## 3. Structured Logging, Metrics & Readiness

- **`BillingStructuredLogger`** (`structured-logger.util.ts`): xuất JSON một dòng kèm `requestId` và `traceId` (trích xuất từ `x-request-id`, `x-trace-id`, `x-correlation-id`, `traceparent` qua `AsyncLocalStorage`). Tự động che sâu `tokenRef`, `encrypted_token_ref`, secret/API key/Authorization header, số tài khoản ngân hàng (chỉ giữ 4 số cuối), số điện thoại và địa chỉ email.
- **Endpoints quản trị (`@AdminAuth()`)**:
  - `GET /api/v1/admin/billing/monitoring/readiness`: kiểm tra kết nối `billing_db`, cờ `shuttingDown`, số lượng Outbox chờ và trạng thái Circuit Breaker (`200 OK` hoặc `503 Service Unavailable`).
  - `GET /api/v1/admin/billing/monitoring/metrics`: trả về bộ đếm đơn điệu (processed/duplicate/retry/4xx/dead-letter/reconciled/lock-skipped) và gauges thời gian thực từ `billing_db`.
  - `GET /api/v1/admin/billing/failed-events`: tra cứu phân trang `billing_failed_event_queue`.
  - `POST /api/v1/admin/billing/jobs/run`: kích hoạt thủ công/cron ngoài cho 6 tác vụ nền.

---

## 4. Đối soát Chỉ Đọc (`GET /api/v1/admin/billing/reconciliation/report`)

Cam kết kiến trúc: `mutatedDatabase: false`, `autoBackfillPerformed: false`, **không JOIN SQL chéo database**.

4 nhóm sai lệch được phát hiện tự động:
1. **`userSubscriptionDrift`**: phát hiện tài khoản có tier trả phí ở `user_db` (`user_id = 2` là `PRO/100`) hoặc RAM `SVC-1` (`PLUS/50`) nhưng không có `user_subscription` trong `billing_db` (`FREE/3`), cùng các gói `PAID_PENDING_SYNC`.
2. **`svc1RecipientRewardedDrift`**: gọi HTTP READ-ONLY tới `SVC-1` (`GET /api/v1/recipients`, tự động fallback về snapshot seed khi `SVC-1` offline) để phát hiện các hồ sơ có `isCompletionRewarded = true` (`recipient.id = 1, 2`) nhưng `billing_db.coin_ledger` không có bút toán thưởng (`SVC1_RECIPIENT_REWARDED_FLAG_LEDGER_EMPTY`).
3. **`walletVsCoinLedgerDrift`**: phát hiện ví có `coin_balance` khác tổng `coin_ledger` (ví dụ seed `user 1 = 120`, `user 2 = 500` khi sổ cái trống) hoặc `available_coin + locked_coin != coin_balance`.
4. **`paymentVsSubscriptionDrift`**: phát hiện giao dịch `PAID`/`PAID_PENDING_SYNC` thiếu `subscription_id`, lệch `amount_paid` hoặc có `reconciliationConflicts`.

