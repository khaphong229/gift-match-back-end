# GiftMatch Backend — Agent & Developer Process Rules (`CLAUDE.md`)

Tài liệu hướng dẫn chi tiết từng service: xem [`docs/services-guide.md`](./docs/services-guide.md).
Quy tắc kiến trúc Microservices & tiêu chí chấm điểm môn học: xem [`docs/project-rules.md`](./docs/project-rules.md).
Hướng dẫn cài đặt từ đầu & truy cập Adminer (`http://localhost:8085`): xem [`README.md`](./README.md).
Sơ đồ 5 Databases (`Database-per-Service`): xem `../doc/GiftMatch_MVP_Schema.dbml`.

---

## 1. Lệnh Kiểm Thử & Chạy Dự Án (Verification Commands)

```bash
# Build toàn bộ 6 ứng dụng (api-gateway + 5 services)
npm run build

# Build riêng từng ứng dụng khi sửa phạm vi hẹp
npm run build:gateway | npm run build:user | npm run build:catalog | npm run build:matching | npm run build:reminder | npm run build:billing

# Kiểm tra & tự động sửa lỗi ESLint / Prettier
npm run lint -- --fix

# Chạy toàn bộ Jest Unit Tests
npm test

# Chạy toàn hệ thống bằng Docker Compose (1 lệnh duy nhất)
docker compose up --build

# Chạy riêng hạ tầng DB + Adminer Web UI (http://localhost:8085) + RabbitMQ (http://localhost:15672)
docker compose up -d postgres adminer rabbitmq maildev

# Nạp toàn bộ 34 bảng + dữ liệu mẫu vào 5 Databases trên PostgreSQL container
npm run db:init:docker
```

---

## 2. Quy Tắc Bắt Buộc (DO)

- **DO** giữ cô lập dữ liệu tuyệt đối theo mẫu `Database-per-Service`:
  - `user-service` (`:3001` — Tú) -> `user_db`
  - `catalog-service` (`:3002` — Phong) -> `catalog_db`
  - `matching-service` (`:3003` — Minh) -> `matching_db`
  - `reminder-service` (`:3004` — Hòa) -> `reminder_db`
  - `billing-service` (`:3005` — Phúc) -> `billing_db`
- **DO** sử dụng `ResilientHttpService` từ `@app/common` cho mọi lời gọi HTTP giữa các service để đảm bảo có Timeout, Retry (chỉ retry lỗi 5xx/mạng) và Circuit Breaker.
- **DO** đọc địa chỉ các service đích qua biến môi trường (`USER_SERVICE_URL`, `CATALOG_SERVICE_URL`, `MATCHING_SERVICE_URL`, `REMINDER_SERVICE_URL`, `BILLING_SERVICE_URL`).
- **DO** duy trì endpoint `GET /health` và tài liệu OpenAPI tại `/docs` trên tất cả 6 ứng dụng.
- **DO** trả mã lỗi `4xx` có ý nghĩa kèm `errorCode` viết hoa (ví dụ: `FORBIDDEN_FREE_PLAN_LIMIT`, `DUPLICATE_SKU`, `INVALID_BUDGET_RANGE`, `INVALID_CALENDAR_DATE`, `ALREADY_CHECKED_IN_TODAY`) khi vi phạm quy tắc nghiệp vụ.
- **DO** truyền `{ infer: true }` vào mọi lời gọi `configService.get('...', { infer: true })` hoặc `configService.getOrThrow('...', { infer: true })`.
- **DO** đặt tên mọi bài test Jest bắt đầu bằng từ `should` (`it('should ...', ...)`).
- **DO** tuân thủ cú pháp Conventional Commits (`<type>(<scope>): <mô tả chữ thường>`, không viết hoa type, không có dấu chấm cuối câu).

---

## 3. Quy Tắc Cấm Tuyệt Đối (DON'T / MUST NOT)

- **MUST NOT** viết bất kỳ luật nghiệp vụ hay kết nối Database nào bên trong `apps/api-gateway` (Gateway chỉ định tuyến, kiểm tra JWT và Rate Limit).
- **MUST NOT** tạo khóa ngoại vật lý (`@ManyToOne`, SQL `REFERENCES`) hoặc câu lệnh `JOIN` chéo giữa các bảng thuộc 2 service khác nhau.
- **MUST NOT** cấu hình Retry đối với các lỗi nghiệp vụ `4xx` (`400..499`).
- **MUST NOT** sử dụng kiểu `: any` hoặc `as any` trong TypeScript; dùng kiểu tường minh hoặc `unknown` kèm kiểm tra kiểu.
- **MUST NOT** gắn từ khóa `async` cho hàm không chứa `await` bên trong (`@typescript-eslint/require-await` sẽ chặn commit).
- **MUST NOT** commit file `.env` hoặc thông tin xác thực thật lên kho Git.

---

## 4. Điều Kiện Hoàn Thành Trước Khi Báo Xong (Definition of Done)

Mọi thay đổi code bắt buộc phải chạy qua và đạt `0` lỗi ở cả 3 lệnh:
1. `npm run lint -- --fix`
2. `npm run build`
3. `npm test`
