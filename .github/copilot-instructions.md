# GitHub Copilot Instructions — GiftMatch Backend Microservices

Kho mã nguồn này là **NestJS 11 Microservices Monorepo** của dự án **GiftMatch MVP** (gồm 1 `api-gateway` và 5 Microservices độc lập). Khi gợi ý hoặc chỉnh sửa code, luôn tuân thủ nghiêm ngặt các quy tắc sau:

## 1. Kiến trúc 6 Ứng dụng & 5 Databases (`Database-per-Service`)
- `apps/api-gateway` (Port `8080`): Chỉ định tuyến, xác thực JWT và Rate Limit. **CẤM** viết logic nghiệp vụ hoặc kết nối DB tại đây.
- `apps/user-service` (Port `3001` — Tú — `user_db`): `M01 Auth/Users` + `M02 Recipients` + `M08 Wishlists`. Rule 4xx: gói Free tối đa 3 người nhận (`403 FORBIDDEN_FREE_PLAN_LIMIT`).
- `apps/catalog-service` (Port `3002` — Phong — `catalog_db`): `M03 Products/Affiliate` + `M07 Discovery`. Rule 4xx: trùng SKU (`409 DUPLICATE_SKU`), giá `<= 0` (`422 INVALID_PRODUCT_PRICE`).
- `apps/matching-service` (Port `3003` — Minh — `matching_db`): `M04 Matching 2 tầng & Saga`. Rule 4xx: `budgetMax < 50000` hoặc `budgetMin > budgetMax` (`400 INVALID_BUDGET_RANGE`).
- `apps/reminder-service` (Port `3004` — Hòa — `reminder_db`): `M06 Lịch Âm/Dương & Nhắc hẹn`. Rule 4xx: ngày Âm/Dương không hợp lệ (`400 INVALID_CALENDAR_DATE`).
- `apps/billing-service` (Port `3005` — Phúc — `billing_db`): `M09 Gói VIP VietQR` + `M10 Ví Gift Coin/Streak`. Rule 4xx: điểm danh 2 lần/ngày (`409 ALREADY_CHECKED_IN_TODAY`), thiếu số dư (`400 INSUFFICIENT_COIN_BALANCE`).

## 2. Quy tắc Code Bắt buộc
1. **Không JOIN / Khóa ngoại chéo DB**: Không bao giờ tạo `@ManyToOne` giữa các bảng thuộc 2 service khác nhau. Lưu ID khác service dưới dạng `@Column({ type: 'int' })` kèm `@Index()`.
2. **Giao tiếp liên Service**: Luôn dùng `ResilientHttpService` và `getServiceUrl(...)` từ `@app/common`. Không dùng `fetch`/`axios` trần. Không retry lỗi `4xx`.
3. **Chuẩn báo lỗi 4xx**: Dùng `throwBusinessRuleError(...)` từ `@app/common` hoặc trả JSON `{ errorCode: 'UPPER_SNAKE_CASE', message: '...' }`.
4. **Quy tắc ESLint nghiêm ngặt**:
   - Cấm dùng `: any` hoặc `as any`.
   - Cấm đánh dấu hàm là `async` nếu không có `await` bên trong.
   - Khi gọi `configService.get` / `getOrThrow`, bắt buộc truyền `{ infer: true }`.
   - Mọi test case `it(...)` trong `*.spec.ts` phải bắt đầu bằng `it('should ...')`.
