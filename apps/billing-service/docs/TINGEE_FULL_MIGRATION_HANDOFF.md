# Handoff Triển Khai Tingee Toàn Diện (`SVC-5: Billing & Gift Coin Service`)

Tài liệu này hướng dẫn tích hợp và cấu hình hạ tầng bên ngoài `apps/billing-service` (API Gateway, Docker Compose, `.env`, và Tingee Merchant Portal) sau khi `billing-service` đã chuyển đổi **100% sang Tingee Open API (`v1`)** (gỡ bỏ hoàn toàn `SePay` và `PayOS`).

> **Lưu ý kiến trúc**: Theo quy tắc phân vùng sở hữu microservice, toàn bộ thay đổi mã nguồn chỉ nằm trong `apps/billing-service/**`. Chủ sở hữu `apps/api-gateway`, `docker-compose.yaml` và `.env` áp dụng các cấu hình dưới đây khi triển khai UAT/Production.

---

## 1. Kiến trúc Thanh toán & Chi hộ Tự động trên Tingee (`v1`)

| Nghiệp vụ | Kênh Tingee Open API (`v1`) | Cơ chế tự động hóa |
|---|---|---|
| **Mua gói quét mã QR trong app (`BANK_TRANSFER`)** | `POST /v1/generate-viet-qr` + `POST /v1/payment-gateway/create-link` | Tạo mã **Dynamic VietQR** (`qrCode` EMVCo + `qrCodeImage` + `checkoutUrl`) với nội dung cố định kèm tên gói & mã chữ-số đối soát: `GIFTMATCH <TEN_GOI> GM<8_KY_TU>` (ví dụ `GIFTMATCH PLUS GM8K4P9X2A`). Tự động kích hoạt gói ngay khi nhận Webhook IPN đã ký `HMAC-SHA512` (kể cả khi ngân hàng xóa khoảng trắng trong nội dung chuyển khoản) hoặc qua job `PAYMENT_RECONCILIATION`. |
| **Liên kết tài khoản & Tự động trừ tiền hàng tháng (`DIRECT_DEBIT`)** | `POST /v1/direct-debit/register`, `POST /v1/direct-debit/payment-bill`, `POST /v1/direct-debit/transaction-status`, `POST /v1/direct-debit/delete-subscription` | Khách hàng liên kết tài khoản ngân hàng (chỉ các ngân hàng Admin bật trong `supported_bank`). Kỳ đầu thu tự động qua `payment-bill`; các kỳ tiếp theo tự động trừ tiền theo **đúng số ngày thực tế của tháng lịch** (`Asia/Ho_Chi_Minh`: 30 ngày cho tháng 30 ngày, 31 ngày cho tháng 31 ngày, 28/29 ngày cho tháng 2 và bảo toàn `billingAnchorDay`). |
| **Ngân hàng khách hàng thêm để nhận tiền rút (`Wallet Bank Accounts`)** | Đồng bộ từ bảng `supported_bank` của Admin (`GET /api/v1/wallet/bank-accounts/supported-banks`) | Khi khách hàng thêm tài khoản tại `POST /api/v1/wallet/bank-accounts`, hệ thống bắt buộc `bankBIN` phải nằm trong danh sách ngân hàng đã được Admin bật (`enabled = true`), trả `422 UNSUPPORTED_USER_BANK_BIN` nếu ngân hàng chưa mở hoặc bị khóa. |
| **Chi hộ tự động rút tiền Gift Coin (`Direct Link Payout`)** | `POST /v1/direct-link/create-transfer` (`safeToRetry: false`) + `POST /v1/direct-link/transaction-inquiry` | Ngay khi Admin duyệt yêu cầu rút tiền (`POST /api/v1/admin/withdrawals/:id/approve`), hệ thống tự động gọi Tingee Direct Link chuyển khoản 24/7 với nội dung `GIFTMATCH RUTCOIN WD<8_KY_TU>`. Nếu mạng timeout/đang xử lý, giữ trạng thái `PROCESSING_PAYOUT` (tuyệt đối không bắn lệnh chuyển lần 2) và tự động tất toán qua Webhook chi hộ hoặc job nền `PAYOUT_RECONCILIATION`. |

---

## 2. Cấu hình Webhook trên Tingee Merchant Portal

Đăng ký các URL Webhook công khai sau trên **Tingee Merchant Portal** (cả 4 đều xác thực `HMAC-SHA512` qua header `x-signature` và `x-request-timestamp`, **không** dùng Bearer JWT):

1. **Webhook VietQR IPN / Payment Gateway**:
   - `POST https://<api-domain>/api/v1/payments/tingee/gateway-webhook`
   - *(Tương thích đường dẫn chung)*: `POST https://<api-domain>/api/v1/payments/webhook`
2. **Webhook Direct Debit (`type = register | transaction`)**:
   - `POST https://<api-domain>/api/v1/payments/tingee/direct-debit-webhook`
3. **Webhook Chi hộ Direct Link (`Payout`)**:
   - `POST https://<api-domain>/api/v1/payments/tingee/payout-webhook`

---

## 3. Biến Môi trường Cần Cấu hình (`env-example-relational` & `docker-compose.yaml`)

Xóa bỏ hoàn toàn các biến cũ `SEPAY_*` và `PAYOS_*`, thay bằng bộ biến `TINGEE_*` dưới đây cho container `billing-service`:

```dotenv
# --- Tingee Open API v1 (Pay-in VietQR, Payment Gateway, Direct Debit & Direct Link Payout) ---
TINGEE_ENV=uat
TINGEE_BASE_URL=https://uat-open-api.tingee.vn
TINGEE_CLIENT_ID=<your-tingee-client-id>
TINGEE_SECRET_TOKEN=<your-tingee-secret-token>
# Tùy chọn nếu tách riêng khóa ký Webhook trên Portal (mặc định kế thừa TINGEE_CLIENT_ID / TINGEE_SECRET_TOKEN)
TINGEE_WEBHOOK_CLIENT_ID=
TINGEE_WEBHOOK_SECRET_TOKEN=
TINGEE_TIMEOUT_MS=10000
TINGEE_MAX_RETRIES=2

# --- Cấu hình tài khoản nhận tiền Dynamic VietQR trên Tingee ---
TINGEE_VIETQR_ENABLED=true
TINGEE_VIETQR_BANK_NAME=VCB
TINGEE_VIETQR_BANK_BIN=970436
TINGEE_VIETQR_ACCOUNT_NUMBER=<merchant-vietqr-va-or-account-number>
TINGEE_TRANSFER_CONTENT_PREFIX=GIFTMATCH

# --- Cấu hình tài khoản nguồn Chi hộ tự động Tingee Direct Link (M10 Withdrawals) ---
TINGEE_PAYOUT_ENABLED=true
TINGEE_PAYOUT_AUTO_ON_APPROVE=true
TINGEE_PAYOUT_BANK_BIN=970436
TINGEE_PAYOUT_DEBIT_ACCOUNT_NUMBER=<merchant-payout-debit-account-number>

# --- Khóa mã hóa AES-256-GCM & Cờ vận hành tự động ---
BILLING_MANDATE_ENCRYPTION_KEY=<64-hex-chars-or-strong-passphrase>
BILLING_BANK_ACCOUNT_ENCRYPTION_KEY=<64-hex-chars-or-strong-passphrase>
BILLING_VOUCHER_ENCRYPTION_KEY=<64-hex-chars-or-strong-passphrase>
BILLING_ENFORCE_SUPPORTED_BANK_FOR_WALLET=true
BILLING_BACKGROUND_WORKERS_ENABLED=true

# --- Cấu hình Cloudinary Video Upload cho Kho Video Nhận Xu Admin (M10) ---
CLOUDINARY_CLOUD_NAME=<your-cloudinary-cloud-name>
CLOUDINARY_API_KEY=<your-cloudinary-api-key>
CLOUDINARY_API_SECRET=<your-cloudinary-api-secret>
CLOUDINARY_REWARD_VIDEO_FOLDER=giftmatch/reward-videos
CLOUDINARY_MAX_VIDEO_BYTES=104857600
CLOUDINARY_TIMEOUT_MS=60000
```

---

## 4. Lưu ý Định tuyến tại `apps/api-gateway` & Đồng bộ Liên Dịch vụ (`SVC-1`)

1. **Các endpoint mới đã tự động khớp prefix sẵn có trên Gateway**:
   - `GET /api/v1/wallet/bank-accounts/supported-banks` -> khớp `/api/v1/wallet` (lọc `enabled = true AND supports_withdrawal = true AND deleted_at IS NULL`).
   - `POST /api/v1/payments/tingee/payout-webhook` -> khớp `/api/v1/payments`.
2. **Bảo toàn Raw Body & Header chữ ký cho Webhook Tingee khi đi qua Gateway**:
   - Nếu Tingee gọi qua `api-gateway` (`:8080`) thay vì gọi thẳng ingress của `billing-service` (`:3005`), `GatewayController` cần chuyển tiếp nguyên vẹn các header `x-signature`, `x-request-timestamp`, `x-client-id`, `x-request-id` và chuỗi `rawBody` gốc (không re-serialize JSON làm thay đổi thứ tự key hoặc khoảng trắng khiến chữ ký `HMAC-SHA512` bị sai lệch).
   - Khuyến nghị Production: định tuyến trực tiếp `/api/v1/payments/tingee/*` và `/api/v1/payments/webhook` từ Reverse Proxy (Nginx / Cloud Load Balancer) vào `billing-service:3005` để bảo toàn 100% `rawBody` byte-for-byte.
3. **Bổ sung các prefix quản trị & nhiệm vụ trên `GatewayController.routeTable`** (cho **Phong**):
   - `/api/v1/videos` -> `billing-service`
   - `/api/v1/referrals` -> `billing-service`
   - `/api/v1/vouchers` -> `billing-service`
   - `/api/v1/admin` -> `billing-service` (`requiresJwt: true`), bao gồm đầy đủ các API Admin mới:
     + `/api/v1/admin/banks`, `POST /api/v1/admin/banks/bulk`, `PATCH / DELETE /api/v1/admin/banks/:id`
     + `POST /api/v1/admin/reward-videos/upload` (**Lưu ý quan trọng cho Gateway**: endpoint này nhận `multipart/form-data` chứa file video binary tối đa 100 MB; Gateway cần stream/passthrough nguyên vẹn `Content-Type: multipart/form-data; boundary=...` sang `billing-service:3005`, tuyệt đối không ép `JSON.stringify(req.body)`!)
     + `DELETE /api/v1/admin/reward-videos/:videoId`
     + `GET / DELETE /api/v1/admin/vouchers/:id`
     + `GET /api/v1/admin/wallets` và `GET /api/v1/admin/referrals`
4. **Lưu ý đồng bộ với `SVC-1: user-service` (cho Tú)**:
   - Hệ thống gói trả phí đã chuẩn hóa về hạng `PRO` duy nhất (`PRO_MONTHLY` 30 ngày & `PRO_YEARLY` 365 ngày; `PLUS_MONTHLY` cũ đã chuyển `is_active = false` nhưng vẫn giữ tương thích đọc snapshot `'PLUS'` lịch sử). Khi `billing-service` gọi `PATCH /api/v1/internal/users/:userId/subscription-tier`, giá trị `tier` đồng bộ mới sẽ là `'PRO'` hoặc `'FREE'`.
   - `GET /api/v1/admin/referrals` trên `billing-service` gọi HTTP `GET ${USER_SERVICE_URL}/api/v1/users/:id` qua `ResilientHttpService` kèm header `Authorization` của Admin để hiển thị `email` và `fullName` người giới thiệu/được giới thiệu (có `try/catch` fallback `null` an toàn khi `SVC-1` tạm ngưng, tuyệt đối không `JOIN` chéo DB).
