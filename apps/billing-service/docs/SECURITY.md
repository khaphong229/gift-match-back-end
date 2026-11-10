# Billing (SVC-5) — Ranh giới bảo mật (Auth, Service, Webhook)

Tài liệu này mô tả hợp đồng xác thực của Billing. Những mục đánh dấu **[ĐỀ XUẤT]** là đề xuất, cần nhóm thống nhất trước khi coi là chính thức.

## 1. Phân loại endpoint

| Endpoint | Loại | Yêu cầu |
|---|---|---|
| `GET /health`, `GET /api/v1/subscriptions/plans`, `GET /api/v1/subscriptions/direct-debit/banks` | Public | Không |
| `GET /api/v1/subscriptions/me` | USER | Bearer JWT (`@UserOwned()`). `userId` query (nếu gửi) phải trùng với JWT `sub` |
| `POST /api/v1/subscriptions/direct-debit/authorize` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ tài khoản từ JWT được khởi tạo mandate; mã hoá `phone` & `tokenRef` `AES-256-GCM` (`enc:v1:...`), không trả `tokenRef`/`subscriptionId` |
| `GET /api/v1/subscriptions/direct-debit/status` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ sở hữu mandate được xem (`403 FORBIDDEN_MANDATE_OWNER`); bỏ qua query redirect trình duyệt |
| `POST /api/v1/subscriptions/direct-debit/unlink` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ sở hữu mandate được huỷ liên kết (`403 FORBIDDEN_MANDATE_OWNER`); bảo toàn gói thuê bao đã thanh toán |
| `POST /api/v1/subscriptions/checkout` | USER | Bearer JWT (`@UserOwned()`). `userId` trong body (nếu gửi) phải trùng với JWT `sub` |
| `GET /api/v1/subscriptions/checkout/:orderId` | USER | Bearer JWT (`@UserOwned()`). Chỉ chủ đơn hàng (`tx.user_id === principal.userId`) được truy cập |
| `POST /api/v1/subscriptions/trial` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Fail-closed nếu `BILLING_TRIAL_ENABLED !== 'true'`; mỗi tài khoản tối đa 1 lần trial và chưa từng trả phí (`403 TRIAL_NOT_ELIGIBLE`) |
| `POST /api/v1/subscriptions/change-plan` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Đổi gói dịch vụ của chủ tài khoản; fail-closed `422 CHANGE_PLAN_POLICY_NOT_CONFIGURED` nếu nâng cấp tức thời chưa cấu hình proration |
| `POST /api/v1/subscriptions/cancel` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Huỷ gia hạn cuối kỳ (`cancelAtPeriodEnd=true`), giữ nguyên quyền lợi đến hết `expires_at`, không tự động unlink mandate |
| `PATCH /api/v1/subscriptions/auto-renew` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Bật/tắt auto-renew; chỉ cho bật khi có mandate `DIRECT_DEBIT` `ACTIVE` và consent tường minh; `BANK_TRANSFER` không bao giờ bật được auto-renew |
| `PATCH /api/v1/subscriptions/payment-method` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chấp nhận `BANK_TRANSFER` hoặc `DIRECT_DEBIT`; `DIRECT_DEBIT` yêu cầu mandate `ACTIVE` thuộc chủ tài khoản |
| `GET /api/v1/payments/history` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ tài khoản được xem lịch sử thanh toán; giữ snapshot bất biến và che toàn bộ secret |
| `GET /api/v1/payments/:paymentId/receipt` | USER | Bearer JWT (`@UserAuth({ allowAdmin: false })`). Chỉ chủ giao dịch (`403 FORBIDDEN_PAYMENT_OWNER`); chỉ cấp biên nhận nội bộ cho giao dịch đã xác minh (`isLegalElectronicInvoice: false`) |
| `GET /api/v1/payments/:paymentId/status` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Trạng thái từ DB + đối soát provider; `returnUrl` không bao giờ cấp quyền `PAID` |
| `GET /api/v1/admin/payments/:paymentId` | ADMIN | Bearer JWT (`@AdminAuth()`). RBAC chỉ cho phép `ADMIN`; trả chi tiết vận hành/callback/retry/outbox đã mask secret |
| `GET /api/v1/wallet` | USER / ADMIN | Bearer JWT (`@UserOwned({ allowAdmin: true })`). `?userId` khác chính mình chỉ ADMIN được xem |
| `GET /api/v1/wallet/ledger` | USER | Bearer JWT (`@UserOwned({ allowAdmin: false })`). Chỉ chủ ví được đọc lịch sử biến động Coin |
| `GET /api/v1/wallet/checkin/status` | USER | Bearer JWT (`@UserOwned({ allowAdmin: false })`). Chỉ chủ ví được xem trạng thái chuỗi điểm danh |
| `POST /api/v1/wallet/checkin` | USER | Bearer JWT (`@UserOwned()`). `userId` trong body (nếu gửi) phải trùng với JWT `sub` |
| `GET /api/v1/wallet/lucky-spin/config`, `GET /api/v1/wallet/lucky-spin/rewards` | Public | Không. Chỉ trả cấu hình `PUBLISHED`, ẩn trọng số xác suất trừ khi bật chính sách công khai trọng số |
| `POST /api/v1/wallet/lucky-spin` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). RNG phía server (`crypto.randomInt`), từ chối `400 CLIENT_OUTCOME_OVERRIDE_FORBIDDEN` nếu client gửi kết quả, hỗ trợ `Idempotency-Key` |
| `GET /api/v1/wallet/lucky-spin/history` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'query', field: 'userId' }], allowAdmin: false })`). Chỉ chủ ví được xem lịch sử lượt quay và hạn mức trong ngày |
| `POST /api/v1/wallet/product-views/start` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Tạo phiên xem UUID với `started_at` phía server theo ngày `Asia/Ho_Chi_Minh`; từ chối `400 CLIENT_PRODUCT_VIEW_OVERRIDE_FORBIDDEN` nếu client gửi `rewardCoin`/`elapsedSeconds` |
| `POST /api/v1/wallet/product-views/:sessionId/complete` | USER | Bearer JWT (`@UserAuth({ ownership: [{ in: 'body', field: 'userId' }], allowAdmin: false })`). Khóa dòng session `FOR UPDATE`, kiểm tra chính chủ (`403 FORBIDDEN_PRODUCT_VIEW_SESSION_OWNER`), thời gian xem server (`422 VIEW_DURATION_TOO_SHORT`), hết hạn (`409 VIEW_SESSION_EXPIRED`), tối đa 1 lần/sản phẩm/ngày (`409 VIEW_ALREADY_REWARDED`), hạn mức ngày (`403 DAILY_PRODUCT_VIEW_QUOTA_EXCEEDED`), cộng Coin idempotent theo `product-view-session:${sessionId}` |
| `POST /api/v1/wallet/deduct`, `POST /api/v1/wallet/refund` | SERVICE | Chỉ `matching-service` (`x-internal-service-name` + `x-internal-service-token`) |
| `POST /api/v1/wallet/events/recipient-completed` | SERVICE | Chỉ `user-service` (`x-internal-service-name` + `x-internal-service-token`) |
| `POST /api/v1/internal/subscriptions/renew` | SERVICE | Chỉ `billing-service`, `user-service`, `reminder-service` (`@ServiceAuth(['billing-service', 'user-service', 'reminder-service'])`). Cấm `BILLING_TEST_RENEWAL_HOURS` trên Production (`PRODUCTION_TEST_RENEWAL_HOURS_FORBIDDEN`) |
| `POST /api/v1/payments/tingee/gateway-webhook` | WEBHOOK | `@SignedWebhook('TINGEE')`: HMAC-SHA512 trên `rawBody` (`${x-request-timestamp}:${rawBody}`). **Không dùng JWT** |
| `POST /api/v1/payments/tingee/direct-debit-webhook` | WEBHOOK | `@SignedWebhook('TINGEE')`: HMAC-SHA512 trên `rawBody` (`${x-request-timestamp}:${rawBody}`), phân luồng `type=register\|transaction` qua `TingeeWebhookRouter` đơn nhất. **Không dùng JWT** |
| `POST /api/v1/payments/webhook` | WEBHOOK | `@SignedWebhook('ANY')`: chữ ký hoặc khoá của provider (SePay / PayOS / Tingee). **Không dùng JWT** |

## 2. JWT (USER/ADMIN)

- JWT do **user-service** phát hành, ký HS256 bằng `AUTH_JWT_SECRET`, payload `{ id, role: { id }, sessionId, iat, exp }`. Billing tự verify chữ ký và hạn dùng (`exp`), **không tin Gateway**.
- `userId` lấy **duy nhất** từ claim `id`. Header `x-user-id` nếu có mà khác JWT thì trả 403 `SPOOFED_IDENTITY_HEADER`. Header `x-user-role` **không bao giờ** được dùng.
- Vai trò lấy từ claim `role.id` (1 = ADMIN, 2 = USER). Role không xác định thì token bị từ chối.
- Refresh token và token confirm-email/forgot-password ký bằng secret khác, lại không có `id`/`role`, nên đều bị từ chối.

**BLOCKER ngoài scope (secret JWT):**
- Gateway có giá trị dự phòng `AUTH_JWT_SECRET ?? 'secret_jwt_giftmatch_mvp'`, docker-compose cũng có default tương tự. Nếu biến môi trường bị bỏ trống, Gateway sẽ verify bằng secret khác với user-service.
- Billing chỉ dùng `AUTH_JWT_SECRET`, tức cùng nguồn với user-service. Production bắt buộc secret mạnh (≥ 32 ký tự, không phải placeholder), nếu không thì service không khởi động.
- Cần nhóm Gateway bỏ giá trị dự phòng.
- Billing không kiểm tra session đã logout, vì muốn vậy phải gọi SVC-1. Token còn hiệu lực cho đến khi hết `exp`.

## 3. Service-to-service [ĐỀ XUẤT]

Bên gọi gửi 2 header:

```
x-internal-service-name: matching-service
x-internal-service-token: <token riêng của service>
```

Cấu hình bên Billing: `BILLING_INTERNAL_SERVICE_TOKENS="matching-service:<token>,user-service:<token>"`.
- Billing chỉ lưu SHA-256 của token và so sánh hằng thời gian.
- Production yêu cầu token ≥ 32 ký tự. Chưa cấu hình token thì mọi request đều bị từ chối.
- JWT của người dùng (kể cả ADMIN) **không** gọi được endpoint SERVICE.

**Hệ quả tương thích:** hiện SVC-1 (`crm.controller.ts`) và SVC-3 (`matching.controller.ts`) **chưa gửi** các header này, nên các lời gọi deduct/refund/recipient-completed sẽ nhận 401 cho đến khi hai service cập nhật.

**Cờ legacy chỉ dùng local:** `BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS=true` cho phép gọi không cần token khi thỏa **tất cả** điều kiện sau:
- `NODE_ENV` khác production. Nếu production bật cờ này, service không khởi động.
- Request đến từ loopback.
- Route có khai báo cho phép legacy.
- Request không mang `Authorization` hoặc `x-user-id`.

Mỗi lần dùng cờ đều ghi cảnh báo vào log. Không được dùng cờ này trên môi trường chia sẻ.

## 4. Webhook provider

- **SePay:** header `Authorization: Apikey <SEPAY_WEBHOOK_API_KEY>`, so sánh hằng thời gian. API key **không ký nội dung body**, nên chống replay dựa vào cửa sổ thời gian và dedupe theo `id` giao dịch (inbox, làm ở prompt thanh toán).
- **PayOS:** `signature` = HMAC-SHA256(`PAYOS_CHECKSUM_KEY`, chuỗi `key=value&...` của `data` với các khoá sắp xếp theo alphabet).
- Cả hai loại webhook đều được kiểm tra:
  - Giới hạn body `BILLING_WEBHOOK_MAX_BODY_BYTES` (mặc định 64KB).
  - Cửa sổ thời gian `BILLING_WEBHOOK_MAX_AGE_SECONDS`, mặc định 86400 **[ĐỀ XUẤT]**.
  - Độ lệch thời gian tương lai tối đa 300 giây.
- Chưa cấu hình khoá thì từ chối (`WEBHOOK_PROVIDER_NOT_CONFIGURED`).
- **BLOCKED (UAT):** định dạng chữ ký đang theo tài liệu công khai của provider, chưa được kiểm chứng bằng sandbox vì chưa có credential.
- Webhook phải gọi **trực tiếp** vào Billing. Gateway hiện không forward header `Authorization: Apikey` (chỉ forward Bearer JWT hợp lệ), nên webhook SePay đi qua Gateway sẽ thất bại.

## 5. Log và URL

- `log-mask.util`: che token/JWT/Bearer/Apikey, secret và số tài khoản ngân hàng (chỉ giữ 4 số cuối).
- `return-url.util`:
  - `validateReturnUrl` chỉ chấp nhận https, host khớp chính xác `BILLING_RETURN_URL_ALLOWED_HOSTS`, không có thông tin đăng nhập, không dùng IP literal. Allowlist rỗng thì từ chối tất cả.
  - `assertSafeOutboundUrl` chặn SSRF: bắt buộc https, chặn IP nội bộ/metadata, yêu cầu host nằm trong allowlist.

