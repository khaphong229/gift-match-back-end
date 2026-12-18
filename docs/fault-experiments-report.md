# Báo cáo Thí nghiệm Chịu lỗi (Fault Experiments & Resilience Metrics)

Tài liệu này tổng hợp các kịch bản thí nghiệm chịu lỗi theo tiêu chí **#8 (Testing & Fault Experiments)** và **Bonus Message Queue (+0.5)** của hệ thống **GiftMatch Microservices**.

---

## 1. Cách chạy tái lập (Reproducibility)

### Chạy trên hệ thống Docker Compose đầy đủ
```bash
cd gift-match-back-end
docker compose up -d --build
# Đăng nhập lấy JWT token qua API Gateway (:8080) và chạy đo:
GATEWAY_URL=http://localhost:8080 JWT_TOKEN=<your_jwt> node scripts/run-fault-experiments.mjs
```

### Chạy kiểm tra tự động logic đo & kịch bản (Self-test không cần Docker)
```bash
node scripts/run-fault-experiments.mjs --self-test
```

### Chạy bộ Unit Test chứng minh hành vi Saga, RabbitMQ Idempotency, DLQ & Compensation
```bash
npx jest \
  libs/common/src/rabbitmq.service.spec.ts \
  apps/user-service/src/modules/crm/subscription-tier.consumer.spec.ts \
  apps/reminder-service/src/billing-notification.consumer.spec.ts \
  apps/matching-service/src/modules/matching/services/matching-compensation.worker.spec.ts
```

---

## 2. Kịch bản Thí nghiệm & Bảng chỉ số Before / During / After

### Thí nghiệm 1: `SVC-2 (catalog-service)` sập giữa luồng Saga 4 Services (`SVC-3 -> SVC-5 -> SVC-1 -> SVC-2`)
- **Cơ chế bảo vệ:**
  1. `MatchingSagaOrchestrator` gọi `POST /api/v1/wallet/deduct` trừ 10 Coin với `idempotencyKey = saga-match-<sessionId>`.
  2. Khi `SVC-2` trả 5xx hoặc `simulateCatalogFailure = true`, `ResilientHttpService` không retry 4xx, bật Circuit Breaker sau 3 lần lỗi (`OPEN` 10 giây -> fail-fast `< 10ms`).
  3. Khối `catch` tự động gọi `POST /api/v1/wallet/refund` hoàn lại đúng 10 Coin và chuyển session sang `FAILED_COMPENSATED`.
  4. Nếu đúng lúc đó `SVC-5` cũng sập, session chuyển `PENDING_COMPENSATION` và được `MatchingCompensationWorker` tự động quét hoàn Coin lại khi `SVC-5` hồi phục.

| Pha đo | Trạng thái `SVC-2` | HTTP Status (`SVC-3`) | Trạng thái Session | Biến động ví Coin | Hành vi Circuit Breaker |
|---|---|---|---|---|---|
| **Before (Bình thường)** | Up (`:3002`) | `201 Created` | `COMPLETED` | `-10 Coin` (khi bật `useCoinBoost`) | `CLOSED` (`failureCount = 0`) |
| **During (Gây lỗi)** | Down / `simulateFail` | `503 Service Unavailable` | `FAILED_COMPENSATED` | `-10 -> +10 = 0` (hoàn đủ 100%) | Chuyển `OPEN` sau 3 lỗi; req thứ 4 fail-fast `< 10ms` |
| **After (Hồi phục)** | Up (`:3002`) | `201 Created` | `COMPLETED` | Giao dịch mới bình thường | `HALF_OPEN -> CLOSED` sau 10s |

---

### Thí nghiệm 2: `SVC-2` phản hồi chậm (`5000ms`) -> Timeout giới hạn (`2000ms`) & Graceful Degradation trên `SVC-4`
- **Cơ chế bảo vệ:**
  - `matching-service` ép `timeoutMs = appConfig.httpTimeoutMs` (`2000ms`) thông qua `AbortSignal.timeout`. Không bị treo kết nối theo `5000ms` của dịch vụ chậm.
  - `reminder-service` (`POST /api/v1/events/:id/trigger-reminder`) khi gọi `SVC-2` lấy 3 món quà gợi ý bị timeout/lỗi sẽ bắt exception và vẫn gửi thông báo nhắc lịch thành công với `sendStatus = 'SENT_WITH_FALLBACK'`.

| Pha đo | Độ trễ tiêm vào `SVC-2` | Kết quả `SVC-3` (`matching`) | Kết quả `SVC-4` (`trigger-reminder`) |
|---|---|---|---|
| **Before** | `< 50ms` | `201 COMPLETED` | `200 SENT` (kèm 3 sản phẩm gợi ý) |
| **During** | `5000ms` | Ngắt trước `5000ms` (ở ngưỡng `2000ms` + retry), hoàn 10 Coin | `200 SENT_WITH_FALLBACK` (vẫn nhắc hẹn thành công) |
| **After** | `< 50ms` | `201 COMPLETED` | `200 SENT` (kèm 3 sản phẩm gợi ý) |

---

### Thí nghiệm 3: RabbitMQ Topic Exchange (`giftmatch.events`), Idempotent Consumer & Dead Letter Queue (`giftmatch.dlx`)
- **Cơ chế bảo vệ:**
  - `billing-service` Outbox publish message lên `giftmatch.events` với `dedupeKey` và `x-request-id`.
  - `user-service` (`user.subscription_tier.q`) và `reminder-service` (`reminder.billing_notify.q`) kiểm tra bảng idempotency (`user_processed_event` / `reminder_processed_event`). Message gửi trùng `dedupeKey` trả `DUPLICATE_SKIPPED`, không cập nhật trùng.
  - Poison message (JSON lỗi hoặc thiếu trường bắt buộc `userId`/`tier`) bị `channel.nack(msg, false, false)` đẩy thẳng sang `user.subscription_tier.dlq` / `reminder.billing_notify.dlq` qua `giftmatch.dlx`.

| Tình huống kiểm thử | Hàng đợi đích | Kết quả mong đợi & đã xác minh (Jest) |
|---|---|---|
| Message hợp lệ lần 1 | `user.subscription_tier.q` | `ACK`, cập nhật `subscription_tier` trong `user_db` (1 lần) |
| Gửi trùng lần 2 cùng `dedupeKey` | `user.subscription_tier.q` | `ACK`, `DUPLICATE_SKIPPED` — `updateSubscriptionTier` chỉ gọi **1 lần** |
| Poison message (sai JSON / `userId = -1`) | `user.subscription_tier.dlq` | `NACK_DLQ` (`requeue = false`), cách ly vào DLQ, không làm kẹt consumer |
