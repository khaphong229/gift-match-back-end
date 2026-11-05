# API Gateway Context (`apps/api-gateway`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và [`../../docs/project-rules.md`](../../docs/project-rules.md).

## Vai trò & File chính
- **Phụ trách**: Phong (Hạ tầng chung `M00`) — Cổng mặc định: `8080` (`GATEWAY_PORT`).
- `src/gateway.controller.ts`: Định tuyến `/api/v1/*` tới 5 Microservices, kiểm tra JWT tập trung, Rate Limit và tổng hợp `GET /health`.
- `src/main.ts`: Khởi tạo Swagger (`/docs`) và cấu hình cổng `8080`.

## Ràng buộc bắt buộc (MUST NOT)
- **MUST NOT** viết logic nghiệp vụ (tính điểm quà, kiểm tra số dư ví, kiểm tra hạn mức hồ sơ...) hoặc kết nối Database trong thư mục này.
- **MUST NOT** hardcode địa chỉ IP/Port của các service đích; luôn lấy từ `USER_SERVICE_URL`, `CATALOG_SERVICE_URL`, `MATCHING_SERVICE_URL`, `REMINDER_SERVICE_URL`, `BILLING_SERVICE_URL`.
