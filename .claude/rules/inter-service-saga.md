---
paths:
  - "apps/**/*.service.ts"
  - "apps/**/*.controller.ts"
  - "libs/common/**/*.ts"
---

# Quy Tắc Giao Tiếp Liên Service, Saga & Chống Sập (`*.service.ts`, `*.controller.ts`)

1. **Bắt buộc gọi qua `ResilientHttpService` & `getServiceUrl` từ `@app/common`**:
   - **MUST NOT** gọi `fetch()` hoặc `axios` trực tiếp giữa các service.
   - **MUST** lấy địa chỉ service đích qua `getServiceUrl('<service-name>')` (đọc từ biến môi trường) và gọi bằng `this.resilientHttp.request(...)` để luôn có Timeout, Retry (chỉ retry lỗi 5xx/mạng, không retry lỗi 4xx) và Circuit Breaker.
2. **Xử lý lỗi trong Luồng nhiều bước (Saga & Fallback)**:
   - **Với luồng có trừ tiền/Coin trước (`matching-service` gọi `billing-service`)**: Nếu bước gọi tiếp theo (`catalog-service` hoặc `user-service`) bị lỗi hạ tầng/timeout, bắt buộc phải bắt lỗi trong `catch` và gọi ngược `POST /api/v1/wallet/refund` sang `billing-service` để hoàn trả Coin cho người dùng, đồng thời cập nhật trạng thái phiên thành `FAILED_COMPENSATED`.
   - **Với luồng lấy dữ liệu phụ trợ (`reminder-service` lấy gợi ý quà hoặc `user-service` lấy giá sản phẩm Wishlist từ `catalog-service`)**: Nếu `catalog-service` tắt/timeout, bắt buộc dùng `try/catch` để trả về dữ liệu dự phòng (`Fallback`) thay vì làm hỏng tính năng chính của người dùng.
3. **Chống xử lý trùng lặp (Idempotency)**:
   - Mọi API cộng/trừ/hoàn Coin và Webhook thanh toán tại `billing-service` bắt buộc kiểm tra `idempotencyKey` trước khi thực thi.
