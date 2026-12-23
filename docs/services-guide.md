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
    - Tài khoản `FREE` tạo hồ sơ không giới hạn, kể cả khi `maxRecipientsQuota` vẫn là 3. Gói `PLUS` và `PRO` vẫn nhận lỗi `403 FORBIDDEN_FREE_PLAN_LIMIT` khi đạt hạn mức.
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
- **Các bảng trong `reminder_db` (6 bảng)**: `recipient_event`, `notification_log`, `push_subscription`, `user_notification_setting`, `admin_broadcast`, `notification_delivery_key`.
- **Cấu trúc code**: chia theo tính năng trong `apps/reminder-service/src/modules/` (`events`, `notifications`, `settings`, `holidays`, `push`, `admin`, `checkin`, `scheduler`, `integrations`, `delivery`, `billing-notifications`, `health`); chi tiết xem `apps/reminder-service/CLAUDE.md`.
- **Đã có trong code**:
  - 31 API (sự kiện, thông báo In-App, cấu hình, ngày lễ, Web Push, Admin nhật ký/broadcast, nhận thông báo Billing nội bộ) — danh sách đầy đủ ở `docs/openapi/reminder-service.openapi.json` (`npm run openapi:reminder` để xuất lại).
  - `BillingNotificationConsumer` (`reminder.billing_notify.q`, DLQ `reminder.billing_notify.dlq`, chống xử lý trùng qua bảng `notification_delivery_key`) + `POST /api/v1/internal/notifications` nhận thông báo Billing bất đồng bộ từ `SVC-5`.
  - **Quy tắc lỗi `4xx`**: ngày Âm lịch (`> 30`) hoặc Dương lịch (`30/02`) không hợp lệ → `400 INVALID_CALENDAR_DATE`; tạo trùng sự kiện → `409 DUPLICATE_EVENT`.
  - **Cơ chế chống sập (Fallback)**: Khi gửi nhắc hẹn, gọi `SVC-2`/`SVC-3` lấy gợi ý quà; nếu đang tắt thì gửi với trạng thái `SENT_WITH_FALLBACK`.
  - **Lưu trữ bền vững**: dữ liệu ghi vào `reminder_db` sau mỗi request/nhịp cron/tin RabbitMQ (chỉ ghi phần thay đổi), tự nạp lại khi khởi động.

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

---

## 4. Kiểm thử (Test): Có những test gì, làm gì & để làm gì?

Toàn bộ backend hiện có **82 file test (~650 test case)** viết bằng **Jest + ts-jest** (HTTP dùng `supertest`). Mục này giải thích **vì sao phải viết test**, **test được chia thành mấy loại**, và **từng service đang test những nội dung gì**.

### 4.1. Vì sao phải viết test?

| Mục đích | Giải thích ngắn |
|---|---|
| **Chứng minh quy tắc nghiệp vụ chạy đúng** | Mỗi lỗi `4xx` có `errorCode` (`INVALID_BUDGET_RANGE`, `ALREADY_CHECKED_IN_TODAY`, `INVALID_CALENDAR_DATE`...) đều có test riêng, nên khi bảo vệ có bằng chứng là quy tắc được kiểm tra tự động, không chỉ bấm tay trên Swagger. |
| **Chứng minh kiến trúc Microservices** | Test Saga (trừ Coin → lỗi SVC-2 → hoàn 10 Coin), Fallback (`SENT_WITH_FALLBACK`, `SNAPSHOT_FALLBACK`), Retry/Circuit Breaker của `ResilientHttpService`, cô lập `Database-per-Service`. |
| **Bảo vệ tiền & Coin** | Ví, thanh toán, rút tiền là phần rủi ro nhất: test chống cộng/trừ trùng (idempotency), chống số dư âm, chống 2 request đồng thời (race condition), rollback khi lỗi giữa chừng. |
| **Bảo mật** | Test JWT sai/hết hạn/giả mạo, header `x-user-id` giả, truy cập dữ liệu người khác (IDOR), webhook không có chữ ký, chặn `/api/v1/internal/*` từ bên ngoài. |
| **Chống hồi quy (regression)** | Khi một bạn sửa code, `npm test` báo ngay nếu làm hỏng hợp đồng API (request/response) mà service khác đang gọi. |
| **Điều kiện hoàn thành (DoD)** | Theo `CLAUDE.md`, mọi thay đổi phải qua `npm run lint -- --fix && npm run build && npm test` với **0 lỗi**. Husky còn chặn commit nếu tên test không bắt đầu bằng `should`. |

### 4.2. Các loại test & cách chạy

| Loại test | Đặc điểm | Cách chạy |
|---|---|---|
| **Unit test** (`*.spec.ts`) | Kiểm tra từng Service/Controller/Guard/Util riêng lẻ, dùng mock (giả lập DB, giả lập `fetch` sang service khác). Chạy nhanh, **không cần Docker**. | `npm test` |
| **HTTP e2e trong bộ nhớ** (`*.e2e.spec.ts`, `*full-flow*`) | Dựng NestJS app thật + `supertest` gọi HTTP thật qua Guard, ValidationPipe, Interceptor; DB được giả lập trong bộ nhớ. Kiểm tra trọn một luồng nghiệp vụ. | `npm test` (chạy chung) |
| **Integration với PostgreSQL thật** (`*.integration.spec.ts`, `*.smoke.spec.ts`) | Chạy trên DB thật để kiểm tra migration, `UNIQUE`, `FOR UPDATE`, rollback transaction. **Mặc định bị bỏ qua (`describe.skip`)**, chỉ chạy khi bật biến môi trường. | Bật cờ rồi chạy `npm test` (bảng dưới) |
| **E2E toàn hệ thống** (`test/**/*.e2e-spec.ts`) | Gọi API thật của User Service đang chạy (đăng ký, đăng nhập, quên mật khẩu, refresh token, CRUD user). Cần hệ thống đang chạy. | `npm run test:e2e` |

**Cờ bật test chạy trên PostgreSQL thật** (cần `docker compose up -d postgres` trước):

| Biến môi trường | Bật nhóm test |
|---|---|
| `BILLING_DB_SMOKE=true` | `billing-db.smoke`, `billing-schema.smoke` (kết nối được `billing_db`, đủ 9 bảng, không lệch schema, đúng dữ liệu seed) |
| `BILLING_DB_MIGRATION_TEST=true` | `billing-migrations.integration` (migrate/rollback an toàn, không mất dữ liệu) |
| `BILLING_DB_WALLET_TEST=true` | `coin-ledger.integration` (khóa dòng, rollback, chống trùng trên DB thật) |
| `BILLING_DB_FULL_E2E_TEST=true` | `billing-full-flow.postgres.integration` (toàn bộ luồng Billing trên DB dùng một lần) |
| `CATALOG_DB_MIGRATION_TEST=true` | `catalog-migrations.integration`, `catalog-gateway-e2e.integration` |

Các lệnh hữu ích khác: `npm run test:watch` (tự chạy lại khi sửa file), `npm run test:cov` (đo độ phủ code, xuất ra `coverage/`), `npx jest apps/reminder-service` (chỉ chạy test của 1 service).

### 4.3. Nội dung test theo từng phần

#### a) `libs/common` — Thư viện dùng chung (2 file)
- **`resilient-http.spec.ts`**: lỗi `4xx` **không retry** và không làm mở Circuit Breaker; lỗi `5xx` được retry có giới hạn rồi mới mở Circuit Breaker; `maxRetries=0` chỉ gọi 1 lần; chuyển nguyên vẹn `rawBody` (webhook cần đúng từng byte để kiểm chữ ký) và file multipart.
  → *Tác dụng*: đảm bảo mọi lời gọi giữa các service đều tuân thủ quy tắc "chỉ retry 5xx/mạng" của `project-rules.md`.
- **`response.spec.ts`**: định dạng chuẩn `ApiSuccessResponse` / `ApiErrorResponse`, gom lỗi validate thành `VALIDATION_ERROR`, che lỗi `500` lạ không lộ thông tin, bỏ qua bọc dữ liệu ở `/health`.
  → *Tác dụng*: cả 5 service trả JSON cùng một khuôn, frontend chỉ cần xử lý 1 kiểu.

#### b) `api-gateway` (2 file)
- Thiếu JWT → `401 GATEWAY_MISSING_JWT`; JWT sai thuật toán/không có `sub` → `401 GATEWAY_INVALID_JWT`; không phải admin → `403 FORBIDDEN_ADMIN_ONLY`.
- Chặn đường dẫn tấn công (`..`, `\`, `//`) → `400 INVALID_REQUEST_PATH`; chặn gọi `/api/v1/internal/*` từ ngoài → `404`; vượt giới hạn → `429 GATEWAY_RATE_LIMIT_EXCEEDED`.
- Xóa header giả mạo (`x-user-id`, `x-user-role`) trước khi chuyển tiếp; chuyển đúng `rawBody` cho webhook payOS; định tuyến đúng service và timeout/retry phù hợp từng route.
- Production thiếu/yếu `AUTH_JWT_SECRET` → dừng an toàn với `500 GATEWAY_JWT_MISCONFIGURED`.

  → *Tác dụng*: chứng minh Gateway chỉ làm 3 việc **định tuyến + kiểm JWT + Rate Limit**, và là lớp bảo vệ đầu tiên của hệ thống.

#### c) `SVC-1 user-service` (5 file + 3 file e2e trong `test/`)
- **Đăng nhập Google** (`auth-google.service.spec.ts`): xác minh `idToken`/`code`, chặn `redirectUri` lạ, thiếu cấu hình Google trả `503`.
- **Đăng nhập mạng xã hội** (`auth-social-login.spec.ts`): tạo user mới, liên kết tài khoản email có sẵn, chặn tài khoản bị khóa (`403`) hoặc email chưa xác minh.
- **Giới thiệu bạn bè** (`auth-referral.spec.ts`): khi đăng ký/đăng nhập có `referralCode` thì gửi sự kiện `REGISTERED` sang SVC-5.
- **DTO & Home**: phân trang mặc định, bỏ qua JSON lọc/sắp xếp bị lỗi mà không sập.
- **E2E (`test/user`, `test/admin`)**: đăng ký → xác nhận email → đăng nhập → quên mật khẩu (link chỉ dùng 1 lần) → refresh token (token cũ không dùng lại được) → sửa/xóa hồ sơ; admin tạo/sửa/liệt kê user.

#### d) `SVC-2 catalog-service` (5 file)
- **Catalog công khai**: lọc sản phẩm theo giá/tag/ý nghĩa/từ khóa (có escape ký tự `%`, `_`), sản phẩm `HIDDEN` trả `404`, ghi `affiliate_click` trong transaction và lấy `userId` từ header đã xác thực (không tin `userId` client gửi).
- **Quy tắc 4xx**: giá `<= 0` → `422 INVALID_PRODUCT_PRICE`, trùng SKU (kể cả 2 request đồng thời) → `409 DUPLICATE_SKU`.
- **Admin**: CRUD sản phẩm/Tag/Ý nghĩa quà, import CSV (có `dryRun`, rollback cả lô nếu lỗi, chặn công thức Excel trong SKU), Discovery Collection, thống kê affiliate (ADM04), đồng bộ feed Shopee/TikTok/Lazada (chặn URL nội bộ → `422 INVALID_AFFILIATE_FEED_URL`).
- **API nội bộ cho SVC-3/SVC-4** (`/internal/products/candidates`): lọc `avoidSlugs`, `simulateFail` trả `503` để demo Saga/Fallback.
- **Database**: đủ 8 entity khớp `catalog_db`, không có khóa ngoại sang DB khác, migration chạy lên/xuống sạch.

#### e) `SVC-3 matching-service` (6 file)
- **Saga** (`matching.controller.spec.ts`, `matching-service.spec.ts`): ngân sách sai → `400 INVALID_BUDGET_RANGE`; SVC-2 lỗi giữa chừng → gọi SVC-5 **hoàn 10 Coin** và đặt trạng thái `FAILED_COMPENSATED`; thành công thì lưu session + danh sách gợi ý.
- **Bộ chấm điểm 2 tầng** (`matching-engine.spec.ts`): Tầng 1 loại sản phẩm thuộc `avoidSlugs`, cộng điểm sở thích, trừ điểm quà đã tặng; hồ sơ ít dữ liệu thì gợi ý sản phẩm thịnh hành; đa dạng hóa kết quả (MMR); loại quà không phù hợp (đồ nam cho nữ mới hẹn hò, đồ em bé cho thầy cô...).
- **Gigi AI** (`gigi-ai.spec.ts`): tách tiêu chí quà từ câu tiếng Việt (ngân sách "500k - 1tr", giới tính, mối quan hệ), từ chối câu hỏi ngoài phạm vi, Gemini lỗi/mất mạng thì tự chuyển sang bộ phân tích rule-based, có cache.
- **Nhận diện người nhận từ chat** (`chat-recipient-resolver.spec.ts`): khớp hồ sơ theo tên/quan hệ, trả `AMBIGUOUS`, `NEEDS_CREATION`, `UNAVAILABLE` khi SVC-1 tắt.
- **Admin ADM05** (`matching-admin.spec.ts`): thống kê, lọc, xóa session.

#### f) `SVC-4 reminder-service` (1 file, ~40 test)
- **Quy tắc 4xx**: ngày Âm lịch `> 30` hoặc Dương lịch `30/02` → `400 INVALID_CALENDAR_DATE`; người nhận không tồn tại ở SVC-1 → `404`.
- **CRUD sự kiện**: tạo/sửa tự tính lại ngày Dương lịch kế tiếp, danh sách sắp tới sắp xếp theo số ngày còn lại, qua hết các mốc thì lên lịch năm sau.
- **Nhắc hẹn theo giờ cấu hình**: gửi đúng giờ, đúng 1 lần, nhắc hằng ngày; gọi Matching lấy gợi ý quà; **SVC-2 tắt vẫn gửi nhắc (Fallback)**.
- **Ngày lễ** (20/11, 20/10, 8/3, Tết...): nhắc 08:00 từ 3 ngày trước, tắt công tắc thì không nhắc, kèm quà theo tag ngày lễ.
- **Thông báo**: lọc theo loại, đếm chưa đọc, đánh dấu đã đọc, không cho xóa/tắt thông báo bảo mật bắt buộc; Web Push (VAPID key, đăng ký/hủy), nhắc điểm danh 21:00 cho người chưa điểm danh.
- **Admin**: xem log thông báo, gửi lại thông báo lỗi (`retryCount`), broadcast qua 3 kênh, hẹn giờ broadcast (không cho đặt giờ quá khứ).

#### g) `SVC-5 billing-service` (57 file — nhiều nhất vì liên quan tiền)
| Nhóm | File tiêu biểu | Kiểm tra gì |
|---|---|---|
| **Bảo mật** | `auth-guards`, `billing-auth.e2e` | JWT sai/hết hạn/`alg=none`, header giả, IDOR, token nội bộ giữa service, chữ ký HMAC webhook payOS. |
| **Ví & sổ cái Coin** | `coin-ledger.service`, `wallet-ledger-read` | Không âm số dư, idempotency (gửi lại cùng key không cộng 2 lần, khác payload → `409 IDEMPOTENCY_KEY_REUSED`), rollback ví + sổ cái cùng lúc, xử lý request đồng thời. |
| **Kiếm Coin** | `daily-checkin`, `lucky-spin`, `product-view`, `reward-video-user`, `recipient-completed`, `referral` | Điểm danh trùng ngày → `409 ALREADY_CHECKED_IN_TODAY`, streak reset, mốc nửa đêm giờ VN; vòng quay không tin kết quả client; hồ sơ người nhận hoàn thiện +50 Coin đúng 1 lần; không tự giới thiệu chính mình. |
| **Saga với SVC-3** | `matching-saga` | Trừ/hoàn Coin đúng hợp đồng, không hoàn quá số đã trừ, không hoàn 2 lần. |
| **Gói VIP & thanh toán** | `subscription-checkout`, `payos-webhook`, `subscription-lifecycle`, `subscription-self-service`, `subscription-checkout-voucher` | Giá lấy từ DB (bỏ qua giá client gửi), chỉ kích hoạt khi webhook có chữ ký hợp lệ, chuyển thiếu tiền bị từ chối, mua trùng → `409 PLAN_ALREADY_ACTIVE`, nhắc gia hạn trước 3 ngày, hết hạn tự về FREE, dùng thử, hủy, voucher giảm giá. |
| **Rút tiền & voucher** | `withdrawal*`, `bank-account`, `coin-conversion`, `user-voucher` | Khóa Coin khi tạo yêu cầu rút, máy trạng thái duyệt/từ chối/đã trả, tự từ chối yêu cầu quá hạn, số tài khoản mã hóa khi lưu, không bán quá số voucher. |
| **Admin** | `admin-*` | Chỉ ADMIN được gọi, chống sửa đè (version), giữ snapshot giá lịch sử, ghi audit log, cấu hình vòng quay/video/ngân hàng. |
| **Hạ tầng & DB** | `config/*`, `database/*`, `billing-entities.metadata`, `billing-health`, `jobs/*`, `common/utils/*` | Chỉ kết nối `billing_db`, `synchronize` luôn tắt, migration không xóa dữ liệu, `/health` báo lỗi không lộ mật khẩu, Outbox/Inbox chống trùng, che thông tin nhạy cảm trong log, tiền VND không sai số. |
| **Kiểm tra tổng** | `billing-contract.regression`, `billing-final-verification`, `billing-full-flow.e2e`, `billing-concurrency-failure.e2e` | Đủ 119 endpoint không trùng route, Swagger có mô tả tiếng Việt, tuân thủ `project-rules.md`, chạy trọn luồng thanh toán và ví, khởi động lại service không mất dữ liệu. |

### 4.4. Quy ước khi viết test mới
1. Đặt file cạnh code (`*.spec.ts`) hoặc trong thư mục `test/` của service; tên test **bắt buộc bắt đầu bằng `should`**.
2. Mỗi quy tắc nghiệp vụ `4xx` mới phải có ít nhất **1 test trường hợp sai** (kiểm tra cả mã HTTP lẫn `errorCode`) và **1 test trường hợp đúng**.
3. Khi gọi sang service khác, mock `global.fetch` (ép kiểu `as unknown as typeof global.fetch`, **không dùng `any`**) và viết thêm test cho trường hợp service kia **bị tắt/timeout** để chứng minh Saga hoặc Fallback.
4. Test cần DB thật phải bọc bằng cờ môi trường (`describe.skip` khi không bật) để `npm test` mặc định vẫn chạy được trên máy không có Docker.
5. Trước khi báo xong: `npm run lint -- --fix && npm run build && npm test` đạt **0 lỗi**.

### 4.5. Test của Frontend (`gift-match-web`)

Frontend (Next.js + Redux Toolkit) có **103 file test (~700 test case)**. Test được đặt **ngay cạnh file code** (`Xxx.ts` → `Xxx.test.ts`, `Xxx.tsx` → `Xxx.test.tsx`).

#### a) Vì sao frontend cũng cần test?
- **Giao diện phải hiểu đúng lỗi của backend**: mỗi `errorCode` (`ALREADY_CHECKED_IN_TODAY`, `PLAN_ALREADY_ACTIVE`, `CONVERSION_QUOTE_OUTDATED`...) phải được đổi thành câu tiếng Việt dễ hiểu và cập nhật trạng thái đúng, không để màn hình treo hoặc báo lỗi chung chung.
- **Chặn dữ liệu sai ngay từ form**: kiểm tra trước ở trình duyệt (email, mật khẩu, ngày sự kiện, số Coin rút...) giúp giảm request lỗi gửi lên server.
- **Đồng bộ trạng thái**: số dư Coin phải khớp giữa ví, header và màn hình rút tiền sau mỗi thao tác.
- **Không tin giao diện cho những việc quan trọng**: ví dụ chỉ báo "thanh toán thành công" khi backend xác nhận `isVerifiedPaid = true`.
- **Chống hồi quy**: sửa một component dùng chung (`TextField`, `DatePicker`, `Toast`...) không làm hỏng các trang khác.

#### b) Các loại test & cách chạy (chạy trong thư mục `gift-match-web`)

| Loại test | File | Công cụ & môi trường | Lệnh chạy |
|---|---|---|---|
| **Unit (logic thuần)** | `src/**/*.test.ts` | Vitest, project `unit`, chạy trong Node (không mở trình duyệt). Kiểm tra validation, Redux slice, service gọi API (mock axios), hàm tiện ích. | `npm test` |
| **UI component** | `src/**/*.test.tsx`, `src/hooks/**/*.test.ts` | Vitest Browser Mode, project `ui`, render component thật trong **Chromium headless** qua Playwright (`vitest-browser-react`), giả lập người dùng gõ, bấm, chọn. | `npm test` (chạy chung) |
| **Storybook** | `*.stories.tsx` | Kiểm tra component hiển thị đúng ở từng trạng thái. | `npm run storybook:test` |
| **E2E Playwright** | `tests/e2e/*.e2e.ts`, `tests/integration/*.integ.ts` | Mở trình duyệt chạy web thật ở cổng `3008`. | `npm run test:e2e` |

> **Lưu ý**: các file trong `tests/e2e` và `tests/integration` (`Counter`, `Sanity.check`, `Visual`) là **test mẫu có sẵn từ boilerplate**. Chúng kiểm tra các trang `/counter`, `/about`, `/portfolio` mà GiftMatch không có, nên **chưa phản ánh nghiệp vụ** và sẽ không chạy qua. Nhóm cần viết lại cho các luồng thật (đăng nhập → tạo người nhận → gợi ý quà, điểm danh, thanh toán) hoặc xóa đi. Phần test có giá trị của frontend hiện nằm ở `npm test`.

#### c) Nội dung test theo từng phần

| Phần | File tiêu biểu | Kiểm tra gì → Tác dụng |
|---|---|---|
| **Hạ tầng gọi API** | `libs/AxiosClient`, `libs/AuthCookie`, `libs/ReminderApiUrl` | Tự thêm hậu tố `/api/v1` cho URL Gateway (không bị lặp), gỡ vỏ `{ success, data }` của backend, giữ thông tin phân trang, đọc `errorCode`/`message` từ lỗi chuẩn của backend, lưu/xóa cookie đăng nhập. → Mọi màn hình gọi API theo một cách thống nhất với chuẩn response của `libs/common`. |
| **Chặn trang theo đăng nhập** | `proxy.test.ts` | Chưa đăng nhập vào `/trang-chu`, `/nguoi-nhan` → chuyển về `/dang-nhap`; đã đăng nhập mà vào `/`, `/dang-nhap`, `/dang-ki`, `/quen-mat-khau` → chuyển về `/trang-chu`. → Không vào được trang cần đăng nhập. |
| **Validation form** | `validations/*Validation.test.ts` (10 file) | Đăng nhập/đăng ký (email đúng dạng, mật khẩu ≥ 8 ký tự có chữ và số, nhập lại khớp), OTP 6 số, người nhận, sự kiện (tiêu đề không rỗng, giờ đúng định dạng), gợi ý quà, ví, rút tiền, voucher, cấu hình admin. → Báo lỗi ngay trên form, trước khi gửi lên server. |
| **Đăng nhập & tài khoản (M01)** | `auth/slices/authSlice`, `auth/services/authApi`, `auth/utils/*`, `ForgotPasswordCard`, `PasswordChangeCard` | Trạng thái khách/đã đăng nhập, đăng nhập email và Google, đăng ký + OTP, khôi phục phiên khi tải lại trang, đồng bộ hạng gói (FREE/PLUS/PRO), phân quyền theo vai trò, thông báo lỗi tiếng Việt. |
| **Người nhận quà (M02)** | `recipient/*`, `RecipientForm.test.tsx` | Lưu form trống thì báo lỗi bắt buộc, tạo người nhận từ các chip sở thích, sở thích tự gõ được đổi thành `tag_slug` (dùng lại chip có sẵn nếu trùng), dịp tặng quà. |
| **Catalog & Discovery (M03, M07)** | `catalog/*`, `ProductCatalogView`, `DiscoveryFeedView`, `AdminCatalogWorkspace` | Chỉ nhận link `https`, tính % giảm giá, điền giá trị mặc định khi backend thiếu trường, file CSV mẫu cho admin import. |
| **Gợi ý quà (M04)** | `matching/slices/matchingSlice`, `matching/services/matchingApi` | Các bước wizard, chọn sở thích/ý nghĩa quà, tính lại "độ hiểu người nhận", lọc kết quả, thêm vào wishlist. |
| **Lịch & nhắc hẹn (M06)** | `calendar/slices/calendarSlice`, `calendar/utils/*`, `calendar/services/calendarApi` | Chuyển chế độ **Âm/Dương lịch**, đếm số ngày còn lại (sự kiện hằng năm đã qua thì tính sang năm sau), tính đúng ngày lễ Âm lịch (Trung thu = 15/8 Âm), ngày đặc biệt theo giới tính/quan hệ (20/10, 20/11...) trong 7 ngày tới, tự sinh sự kiện sinh nhật từ hồ sơ người nhận (không trùng với sự kiện tự tạo), từ chối dữ liệu API sai định dạng. |
| **Thông báo** | `notification/*` | Lấy danh sách, đếm chưa đọc, đánh dấu đã đọc, đăng ký Web Push. |
| **Gói VIP & thanh toán (M09)** | `billing/slices/billingSlice`, `billing/services/billingApi`, `BillingCheckoutView`, `BillingPlansView`, `UpgradeVoucherModal` | Màn hình QR hiển thị giá gốc, giảm giá, VAT 10%, tổng tiền; xem trước voucher; báo `PLAN_ALREADY_ACTIVE`; **chỉ báo thành công khi backend xác nhận `isVerifiedPaid = true`**; đồng hồ đếm ngược đơn hàng. |
| **Ví & Gift Coin (M10)** | `wallet/slices/*`, `wallet/services/*`, `GiftSwipeCard/Modal`, `VerticalVideoPlayerCard`, `BankAccountsManagerModal` | Điểm danh (cập nhật số dư, đánh dấu ô lịch, xử lý `409 ALREADY_CHECKED_IN_TODAY`), sổ cái phân trang và lọc; xem sản phẩm/video nhận thưởng **chỉ tính giây khi tab đang mở và người dùng thật sự xem** (chống tua, chống treo máy); vòng quay may mắn; giới thiệu bạn bè & voucher; rút tiền nhiều bước, tự lấy lại báo giá khi `409 CONVERSION_QUOTE_OUTDATED`, quản lý tài khoản ngân hàng. → Số dư luôn khớp giữa ví và header, không cộng thưởng gian lận phía giao diện. |
| **Trang Admin** | `components/admin/*`, `features/admin*/**` | Bảng, phân trang, hộp xác nhận; quản lý user, ngân hàng (nhập hàng loạt), vòng quay, video thưởng (đọc thời lượng, tỉ lệ khung hình), voucher (sinh mã), cấu hình quy đổi & rút tiền, thống kê gợi ý quà, log thông báo. |
| **Component giao diện chung** | `components/ui/*`, `templates/BaseTemplate` | `TextField`, `DatePicker`, `Chip`, `IconButton`, `Toast`, thẻ Design System hiển thị và phản hồi thao tác đúng. → Sửa 1 component không làm vỡ các trang dùng chung. |
| **Tiện ích & cấu hình** | `utils/GiftMatchConfig`, `utils/normalizeSearchText`, `utils/AppConfig` | Đủ 12 module M00–M11, định dạng tiền VND (`1.000.000 ₫`, số âm về 0), giới hạn ký tự, tìm kiếm không phân biệt dấu. |

#### d) Quy ước khi viết test frontend mới
1. Logic thuần (slice, service, util, validation) → `*.test.ts`; component có giao diện → `*.test.tsx` (chạy trong trình duyệt thật).
2. Service gọi API phải mock axios, kiểm tra cả trường hợp thành công **và** trường hợp backend trả `errorCode` (đổi đúng sang thông báo tiếng Việt).
3. Mỗi slice Redux cần test đủ 3 trạng thái của thunk: `pending` (đang tải), `fulfilled` (thành công), `rejected` (lỗi).
4. Trước khi báo xong: chạy `npm run lint`, `npm run check:types` (nếu có) và `npm test` đạt **0 lỗi**.
