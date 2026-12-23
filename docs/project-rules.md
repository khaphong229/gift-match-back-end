# Bộ Quy Tắc Bắt Buộc Của Dự Án & Môn Học (`project-rules.md`)

Mọi thành viên trong nhóm (**Tú, Phong, Minh, Hòa, Phúc**) bắt buộc tuân thủ các quy tắc dưới đây khi code. Các quy tắc này đảm bảo hệ thống **không bị xung đột code giữa 5 người**, **vượt qua bộ kiểm tra tự động (ESLint/Jest)** và **đạt điểm tối đa khi bảo vệ môn Phát triển phần mềm hướng dịch vụ**.

---

## 1. Quy tắc Ranh giới Service & Cơ sở dữ liệu (`Database-per-Service`)

1. **Mỗi người chỉ sửa code trong thư mục Service của mình (`apps/<ten-service>`)**:
   - Không tự ý sửa bảng hoặc API trong service của thành viên khác khi chưa thống nhất.
   - Nếu cần chỉnh sửa thư viện dùng chung `libs/common` hoặc `apps/api-gateway`, phải thông báo cho cả nhóm.
2. **Tuyệt đối không dùng chung bảng hoặc JOIN chéo Database**:
   - Hệ thống có 5 Database tách biệt hoàn toàn: `user_db` (Tú), `catalog_db` (Phong), `matching_db` (Minh), `reminder_db` (Hòa), `billing_db` (Phúc).
   - **CẤM** viết câu lệnh SQL `JOIN` hoặc khai báo `@ManyToOne` từ bảng của service này sang bảng của service khác.
   - **Cách làm đúng**: Lưu ID liên kết dưới dạng cột số nguyên/chuỗi thông thường (ví dụ: `user_id`, `recipient_id`, `product_id`), đánh Index, và gọi HTTP API (hoặc lưu thêm cột `_snapshot` như `product_name_snapshot`, `recipient_name_snapshot`) để hiển thị nhanh.
3. **API Gateway (`apps/api-gateway`) chỉ định tuyến và kiểm tra chính sách**:
   - **CẤM** kết nối Database hoặc viết công thức tính điểm, kiểm tra số dư Coin, kiểm tra hạn mức người nhận ở `api-gateway`.

---

## 2. Quy tắc Thiết kế API, Swagger & Bắt lỗi nghiệp vụ (`4xx`)

1. **Mỗi Service phải duy trì tối thiểu `>= 4` REST Endpoints chuẩn và trang `/docs` hoạt động tốt**:
   - Mọi Controller phải gắn `@ApiTags('...')` và mỗi API phải có `@ApiOperation({ summary: '...' })` bằng tiếng Việt rõ ràng để xuất tệp OpenAPI nộp báo cáo.
   - Đường dẫn `GET /health` ở mọi Service phải luôn hoạt động và không bị chặn bởi tiền tố `/api/v1`.
2. **Mọi lỗi vi phạm quy tắc nghiệp vụ phải trả về mã `4xx` kèm `errorCode` viết hoa**:
   - `400 Bad Request` (`BadRequestException`): Dữ liệu đầu vào vi phạm quy tắc (ví dụ: `INVALID_BUDGET_RANGE`, `INVALID_CALENDAR_DATE`, `INSUFFICIENT_COIN_BALANCE`).
   - `403 Forbidden` (`ForbiddenException`) áp dụng khi tài khoản PLUS hoặc PRO đã đạt hạn mức hồ sơ người nhận. API giữ mã `FORBIDDEN_FREE_PLAN_LIMIT` để tương thích với các client cũ.
   - `404 Not Found` (`NotFoundException`): Không tìm thấy bản ghi theo ID.
   - `409 Conflict` (`ConflictException`): Trùng lặp dữ liệu hoặc thao tác lặp (ví dụ: `DUPLICATE_SKU`, `ALREADY_CHECKED_IN_TODAY`, `PLAN_ALREADY_ACTIVE`).
   - `422 Unprocessable Entity` (`UnprocessableEntityException`): Giá trị không hợp lệ về mặt nghiệp vụ (ví dụ: `INVALID_PRODUCT_PRICE` khi giá `<= 0`).

---

## 3. Quy tắc Giao tiếp liên Service (Timeout, Retry, Circuit Breaker & Saga)

1. **Không dùng `fetch` hay `axios` trần khi gọi giữa các Service**:
   - **Bắt buộc** inject và gọi qua `ResilientHttpService` (trong `@app/common`).
   - Địa chỉ của service đích **bắt buộc** đọc từ biến môi trường (`process.env.USER_SERVICE_URL`, `CATALOG_SERVICE_URL`, `MATCHING_SERVICE_URL`, `REMINDER_SERVICE_URL`, `BILLING_SERVICE_URL`) kèm giá trị mặc định `http://localhost:<port>`.
2. **Phân biệt rõ lỗi nghiệp vụ (`4xx`) và lỗi hạ tầng (`5xx` / Timeout)**:
   - Lỗi `4xx` từ service đích: **Không bao giờ thử lại (No Retry)** và không làm nhảy bộ đếm Circuit Breaker.
   - Lỗi mạng, Timeout hoặc `503/504`: Tự động thử lại theo `maxRetries` (1–2 lần) và ghi nhận vào Circuit Breaker.
3. **Luồng nhiều bước phải có xử lý lỗi giữa chừng (Compensation hoặc Fallback)**:
   - Ở các luồng trừ tiền/Coin rồi mới xử lý (như `SVC-3` gọi `SVC-5` trừ Coin rồi gọi `SVC-2` lấy sản phẩm): nếu bước sau thất bại, bắt buộc phải có khối `catch` gọi ngược lại `SVC-5` (`/api/v1/wallet/refund`) để hoàn trả Coin.
   - Ở các luồng phụ trợ (như `SVC-4` gửi nhắc hẹn có đính kèm 3 món quà từ `SVC-2`, hoặc `SVC-1` xem Wishlist lấy giá mới từ `SVC-2`): nếu `SVC-2` tắt, phải bắt lỗi (`try/catch`) và trả về dữ liệu dự phòng (`Fallback`) thay vì làm sập cả API của người dùng.

---

## 4. Quy tắc Code TypeScript, ESLint & Jest (Tránh bị chặn khi `git commit`)

Kho code này cấu hình ESLint và Husky rất chặt. Hãy nhớ 5 quy tắc sau để không bị báo đỏ khi commit:

1. **Cấm dùng kiểu `: any` hoặc `as any`**:
   - Dùng kiểu cụ thể (interface/class), generic `<T>`, hoặc `unknown` kèm kiểm tra kiểu.
2. **Không viết từ khóa `async` cho hàm không có `await` bên trong**:
   - Rule `@typescript-eslint/require-await` sẽ báo lỗi ngay nếu một hàm có chữ `async` nhưng bên trong không dùng `await`.
3. **Khi dùng `configService.get` trong `user-service`, bắt buộc truyền `{ infer: true }`**:
   - Đúng: `this.configService.get('app.port', { infer: true })`
   - Sai: `this.configService.get('app.port')` (ESLint sẽ chặn).
4. **Tên kịch bản test trong file `.spec.ts` bắt buộc bắt đầu bằng chữ `should`**:
   - Đúng: `it('should reject invalid budget range with 400', async () => { ... })`
   - Sai: `it('rejects invalid budget', ...)` (ESLint sẽ chặn).
5. **Không bao giờ commit file `.env` hoặc khóa bí mật thật lên Git**:
   - Chỉ cập nhật tên biến mẫu vào `env-example-relational`.
