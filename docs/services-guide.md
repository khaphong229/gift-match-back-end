# Hướng Dẫn Chi Tiết Từng Service Từ Đầu (`services-guide.md`)

Tài liệu này hướng dẫn từng thành viên hiểu rõ **cấu trúc bên trong Service của mình**, **những gì đã được dựng sẵn**, **cách thêm chức năng/bảng dữ liệu mới**, và **cách gọi dữ liệu từ Service của bạn khác**.

---

## 1. Bức tranh luồng đi của một Request trong hệ thống

```mermaid
sequenceDiagram
    participant App as Mobile App / Postman
    participant GW as API Gateway (:8080)
    participant S3 as SVC-3 Matching (:3003 - Minh)
    participant S5 as SVC-5 Billing (:3005 - Phúc)
    participant S1 as SVC-1 User (:3001 - Tú)
    participant S2 as SVC-2 Catalog (:3002 - Phong)

    App->>GW: POST /api/v1/matching/sessions (Header: Bearer JWT)
    GW->>GW: Kiểm tra JWT & Rate Limit
    GW->>S3: Chuyển tiếp POST /api/v1/matching/sessions
    S3->>S5: 1. POST /api/v1/wallet/deduct (Trừ 10 Coin)
    S3->>S1: 2. GET /api/v1/recipients/:id (Lấy sở thích người nhận)
    S3->>S2: 3. POST /api/v1/internal/products/candidates (Lấy sản phẩm)
    alt Nếu SVC-2 hoạt động bình thường
        S2-->>S3: Danh sách sản phẩm ứng viên
        S3->>S3: Chấm điểm 2 tầng & lưu kết quả COMPLETED
        S3-->>GW: 201 Created (Danh sách gợi ý quà)
    else Nếu SVC-2 bị tắt hoặc quá thời gian chờ (Timeout)
        S3->>S5: Hoàn tác (Saga): POST /api/v1/wallet/refund (+10 Coin)
        S3->>S3: Cập nhật trạng thái FAILED_COMPENSATED
        S3-->>GW: 503 Service Unavailable (Đã hoàn lại 10 Coin)
    end
    GW-->>App: Trả kết quả về cho người dùng
```

---

## 2. Chi tiết từng Service: Đã có gì & Cần làm gì tiếp?

### 2.1. `apps/api-gateway` (Cổng `8080` — Hạ tầng chung: Phong)
- **File chính**: `apps/api-gateway/src/gateway.controller.ts`, `gateway.module.ts`, `main.ts`.
- **Đã có sẵn**:
  - Bảng định tuyến (`routeTable`) tự động chuyển tiếp mọi đường dẫn `/api/v1/*` về đúng 5 service.
  - Bộ kiểm tra JWT Token tập trung (`requiresJwt`) và gắn header `x-user-id`, `x-user-role` xuống các service bên dưới.
  - Bộ giới hạn số lượt gọi (`enforceRateLimitPolicy` — mặc định 120 requests/phút/IP).
  - API `GET /health` kiểm tra sức khỏe của cả Gateway lẫn 5 service con.
- **Lưu ý khi sửa**: Chỉ thêm đường dẫn vào `routeTable` nếu nhóm mở thêm tiền tố URL mới. **Không bao giờ viết code tính toán nghiệp vụ hay kết nối Database tại đây.**

---

### 2.2. `SVC-1: apps/user-service` (Cổng `3001` — Phụ trách: Tú — DB: `user_db`)
- **Phạm vi nghiệp vụ**: `M01 (Auth & Tài khoản)` + `M02 (Hồ sơ người nhận quà - Gift CRM)` + `M08 (Wishlist & Chia sẻ)`.
- **Các bảng trong `user_db` (11 bảng)**: `user`, `session`, `role`, `status`, `file`, `auth_rate_limit`, `recipient`, `recipient_tag` *(khóa theo `tag_slug`)*, `recipient_gift`, `wishlist_item`, `wishlist_share`.
- **Đã có sẵn trong code**:
  - `src/modules/auth/*` & `src/modules/users/*`: Đăng ký, đăng nhập Email, đăng nhập Google OAuth, quên mật khẩu, JWT Refresh Token, quản lý User, Upload ảnh (`files`), gửi mail (`mail`).
  - `src/modules/recipients/*`:
    - `GET /api/v1/recipients`, `GET /api/v1/recipients/:id`, `POST /api/v1/recipients`, `PUT /api/v1/recipients/:id`, `DELETE /api/v1/recipients/:id`.
    - **Quy tắc lỗi `4xx` đã cài sẵn**: Tài khoản gói `FREE` tạo quá 3 hồ sơ người nhận sẽ bị chặn với lỗi `403 FORBIDDEN_FREE_PLAN_LIMIT`.
    - **Đồng bộ bất đồng bộ qua RabbitMQ (`SVC-5 -> SVC-1`)**: `SubscriptionTierConsumer` lắng nghe queue `user.subscription_tier.q` (DLQ: `user.subscription_tier.dlq`), kiểm tra idempotency qua bảng `user_processed_event` để đồng bộ hạn mức gói thành viên (giữ API `PATCH /api/v1/internal/users/:userId/subscription-tier` làm fallback).
    - **Lưu ý nghiệp vụ**: Nghiệp vụ cũ *"hoàn thiện hồ sơ >= 80% thưởng +50 Coin"* đã được **gỡ bỏ**.
  - `src/modules/wishlists/*` (M08, lưu `wishlist_item` + `wishlist_share`, chủ wishlist lấy từ JWT):
    - `GET /api/v1/wishlists/me`, `POST /api/v1/wishlists/items`, `DELETE /api/v1/wishlists/items/:productId`: xem/thêm/xóa món. Mỗi sản phẩm chỉ 1 lần (`409 WISHLIST_ITEM_ALREADY_EXISTS`), sản phẩm không tồn tại trả `404 PRODUCT_NOT_FOUND`.
    - `GET|POST|DELETE /api/v1/wishlists/share`: xem/bật/tắt chia sẻ. Mỗi lần bật sinh token mới, link cũ hết hiệu lực.
    - `GET /api/v1/wishlists/public/:token` (công khai): khách xem wishlist; đã tắt chia sẻ hoặc token sai trả `404 WISHLIST_NOT_SHARED`.
    - Gọi `SVC-2 (catalog-service)` lấy tên/giá mới nhất; `SVC-2` tắt thì dùng dữ liệu đã lưu (`priceSource: SNAPSHOT_FALLBACK`).
    - `GET /api/v1/wishlists` và `POST /api/v1/wishlists` giữ lại để tương thích client cũ (bỏ qua `userId` gửi lên).
- **Trạng thái triển khai**: Đã kết nối TypeORM đầy đủ tới `user_db` (11 bảng) và tích hợp RabbitMQ Consumer.

---

### 2.3. `SVC-2: apps/catalog-service` (Cổng `3002` — Phụ trách: Phong — DB: `catalog_db`)
- **Phạm vi nghiệp vụ**: `M03 (Catalog sản phẩm, Tag, Ý nghĩa món quà, Affiliate)` + `M07 (Trang chủ Daily Discovery)`.
- **Các bảng trong `catalog_db`**: `product`, `tag`, `gift_meaning`, `product_tag`, `product_meaning`, `affiliate_click`, `discovery_collection`, `discovery_collection_item`.
- **Đã có sẵn trong code (`apps/catalog-service/src/modules/{products,discovery,taxonomy}`)**:
  - `GET /api/v1/products`, `GET /api/v1/products/:id`, `POST /api/v1/admin/products`, `POST /api/v1/admin/products/import-csv`, `POST /api/v1/products/:id/affiliate-click`, `GET /api/v1/discovery/home`, cùng đầy đủ CRUD Tag / Ý nghĩa quà.
  - `POST /api/v1/internal/products/candidates`: API nội bộ cung cấp ứng viên sản phẩm cho `SVC-3` và `SVC-4` (có hỗ trợ cờ `simulateDelayMs` và `simulateFail` để nhóm demo kịch bản lỗi khi bảo vệ).
  - **Quy tắc lỗi `4xx` đã cài sẵn**: Giá `<= 0` trả lỗi `422 INVALID_PRODUCT_PRICE`; trùng mã `SKU` trả lỗi `409 DUPLICATE_SKU`.
- **Trạng thái triển khai**: Đã kết nối TypeORM đầy đủ tới `catalog_db` và seed dữ liệu sản phẩm.

---

### 2.4. `SVC-3: apps/matching-service` (Cổng `3003` — Phụ trách: Minh — DB: `matching_db`)
- **Phạm vi nghiệp vụ**: `M04 (Gợi ý quà tặng 2 tầng, Chấm điểm Rule-based & Lưu kết quả gợi ý)`.
- **Các bảng trong `matching_db` (4 bảng)**: `matching_rule_config`, `matching_session`, `matching_recommendation`, `recipient_saved_product`.
- **Đã có sẵn trong code (`apps/matching-service/src/matching.controller.ts` & `modules/matching/*`)**:
  - `POST /api/v1/matching/sessions`: Thực hiện trọn vẹn **Luồng nghiệp vụ nhiều bước (Saga)** đi qua 4 service (`SVC-3 -> SVC-5 -> SVC-1 -> SVC-2`) với internal auth headers, tự động gọi `SVC-5` hoàn lại `10 Coin` nếu `SVC-2` lỗi (`FAILED_COMPENSATED`), hoặc chuyển `PENDING_COMPENSATION` nếu `SVC-5` tạm thời lỗi.
  - `MatchingCompensationWorker` + `POST /api/v1/matching/admin/reconcile-compensations`: Đối soát định kỳ các phiên `PENDING_COMPENSATION` để tự động hoàn Coin an toàn khi `SVC-5` hồi phục.
  - `GET /api/v1/matching/sessions`, `GET /api/v1/matching/sessions/:id`, `POST /api/v1/matching/saved-products`, `DELETE /api/v1/matching/sessions/:id`, `POST /api/v1/matching/ai/parse-intent`.
  - **Quy tắc lỗi `4xx` đã cài sẵn**: Ngân sách tối đa `< 50.000đ` hoặc `budgetMin < 0` hoặc `budgetMin > budgetMax` trả lỗi `400 INVALID_BUDGET_RANGE`.
- **Trạng thái triển khai**: Đã kết nối TypeORM đầy đủ tới `matching_db` kèm chấm điểm 2 tầng + MMR + GiGi AI re-rank.

---

### 2.5. `SVC-4: apps/reminder-service` (Cổng `3004` — Phụ trách: Hòa — DB: `reminder_db`)
- **Phạm vi nghiệp vụ**: `M06 (Lịch sự kiện Âm/Dương lịch, Nhắc hẹn trước 7/3/1 ngày & Thông báo kèm gợi ý quà)`.
- **Các bảng trong `reminder_db`**: `recipient_event`, `push_subscription`, `notification_log`.
- **Đã có sẵn trong code (`apps/reminder-service/src/*`)**:
  - `GET /api/v1/events/upcoming`, `POST /api/v1/events`, `PATCH /api/v1/events/:id`, `DELETE /api/v1/events/:id`, `POST /api/v1/events/:id/trigger-reminder`, `GET /api/v1/notifications`, `POST /api/v1/push/subscribe`.
  - `BillingNotificationConsumer` (`reminder.billing_notify.q`, DLQ `reminder.billing_notify.dlq`, bảng idempotency `reminder_processed_event`) + `POST /api/v1/internal/notifications` nhận thông báo Billing bất đồng bộ từ `SVC-5`.
  - **Quy tắc lỗi `4xx` đã cài sẵn**: Kiểm tra ngày Âm lịch (`> 30`) hoặc Dương lịch (`30/02`) không hợp lệ, trả lỗi `400 INVALID_CALENDAR_DATE`.
  - **Cơ chế chống sập (Fallback) đã cài sẵn**: Khi gửi nhắc hẹn (`trigger-reminder`), gọi sang `SVC-2` lấy 3 món quà gợi ý; nếu `SVC-2` đang tắt thì tự động chuyển sang trạng thái `SENT_WITH_FALLBACK` để vẫn gửi thông báo nhắc ngày kỷ niệm bình thường.
- **Trạng thái triển khai**: Đã kết nối PostgreSQL `reminder_db` qua `ReminderPersistenceService`, hỗ trợ quy đổi Âm/Dương lịch và Web Push.

---

### 2.6. `SVC-5: apps/billing-service` (Cổng `3005` — Phụ trách: Phúc — DB: `billing_db`)
- **Phạm vi nghiệp vụ**: `M09 (Thanh toán gói VIP PayOS + VietQR)` + `M10 (Ví Gift Coin, Điểm danh Streak, Lucky Spin, Reward Video Admin-only upload)`.
- **Các bảng trong `billing_db`**: `subscription_plan`, `user_subscription`, `payment_transaction`, `user_wallet`, `coin_ledger`, `daily_checkin`, `lucky_spin_*`, `reward_video*`, `referral_*`, `voucher*`, `outbox_event`, `inbox_message`, `billing_failed_event_queue`.
- **Đã có sẵn trong code (`apps/billing-service/src/modules/*`)**:
  - `GET /api/v1/subscriptions/plans`, `POST /api/v1/subscriptions/checkout`, `POST /api/v1/payments/payos/webhook`, `POST /api/v1/payments/webhook`.
  - `GET /api/v1/wallet`, `POST /api/v1/wallet/checkin`, `POST /api/v1/wallet/deduct`, `POST /api/v1/wallet/refund`, `POST /api/v1/admin/reward-videos/upload` (Admin-only).
  - **Quy tắc lỗi `4xx` đã cài sẵn**: Điểm danh 2 lần trong cùng 1 ngày trả lỗi `409 ALREADY_CHECKED_IN_TODAY`; trừ Coin khi không đủ số dư trả lỗi `400 INSUFFICIENT_COIN_BALANCE`; User thường upload Reward Video bị chặn `403`.
  - **Outbox + RabbitMQ + Idempotency & DLQ**: Khóa dòng `FOR UPDATE`, `idempotency_key`, và `DurableOutboxService` phát sự kiện sang RabbitMQ Topic Exchange (`giftmatch.events` + `giftmatch.dlx`) kèm HTTP fallback + bảng `billing_failed_event_queue`.
- **Trạng thái triển khai**: Đã kết nối TypeORM đầy đủ tới `billing_db` (27 migrations), PayOS + VietQR và RabbitMQ Publisher.

---

## 3. Quy trình 4 bước chuẩn khi bạn muốn code thêm chức năng mới vào Service của mình

Khi thêm một bảng hoặc cụm API mới vào service của bạn (`apps/<ten-service>/src/`), hãy làm đúng 4 bước đơn giản sau:

### Bước 1: Tạo Entity (`entities/<ten>.entity.ts`)
Định nghĩa cấu trúc bảng bằng TypeORM (`@Entity()`, `@PrimaryGeneratedColumn()`, `@Column()`).
> **Quan trọng**: Chỉ tạo khóa ngoại `@ManyToOne` tới các bảng nằm **trong cùng Database của bạn**. Nếu lưu ID của service khác (như `userId`, `productId`, `recipientId`), chỉ khai báo là `@Column({ type: 'int' })` kèm `@Index()`.

### Bước 2: Tạo DTO kiểm tra dữ liệu đầu vào (`dto/<ten>.dto.ts`)
Dùng `class-validator` (`@IsString()`, `@IsInt()`, `@IsNotEmpty()`, `@Min()`) và `@ApiProperty()` để Swagger tự động hiển thị mẫu dữ liệu trên `/docs`.

### Bước 3: Viết xử lý trong Service / Controller
- Nếu có quy tắc nghiệp vụ, kiểm tra ngay đầu hàm và ném ra lỗi `4xx` của NestJS kèm `errorCode` rõ ràng:
  ```typescript
  if (dto.price <= 0) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_PRODUCT_PRICE',
      message: 'Giá bán sản phẩm phải lớn hơn 0 VND.',
    });
  }
  ```
- Nếu cần gọi sang Service của bạn khác, **bắt buộc dùng `ResilientHttpService`** (từ `@app/common`):
  ```typescript
  const res = await this.resilientHttp.request<{ id: number; name: string }>({
    serviceName: 'user-service',
    url: `${process.env.USER_SERVICE_URL ?? 'http://localhost:3001'}/api/v1/recipients/${recipientId}`,
    method: 'GET',
    timeoutMs: 2000,
    maxRetries: 2,
  });
  ```

### Bước 4: Mở trang `/docs` để test thử và viết Unit Test (`.spec.ts`)
Chạy `npm run start:<ten-service>:dev`, mở `http://localhost:<port>/docs` để bấm thử API vừa viết, sau đó chạy `npm run lint -- --fix && npm test`.
