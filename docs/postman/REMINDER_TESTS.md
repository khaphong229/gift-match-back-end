# Kiểm thử reminder-service (SVC-4) bằng Postman

File collection: [`Reminder_Service_Tests.postman_collection.json`](./Reminder_Service_Tests.postman_collection.json) — 31 request, chỉ gồm các API của reminder-service cần cho luồng chính và kiểm thử lỗi. Các API khác (catalog, billing, broadcast, cài đặt, ngày lễ...) không có trong bộ này.

## 1. Chuẩn bị

1. Chạy hệ thống ở local: `docker compose up -d --build` (gateway `http://localhost:8080`, reminder `http://localhost:3004`). Mục 04.3–04.4 cần thêm container `giftmatch-maildev` (giao diện `http://localhost:1080`); container này không nằm trong `docker-compose.yaml` của repo.
2. Postman → **Import** → chọn file collection.
3. Mở collection → tab **Variables**, điền:

| Biến | Giá trị |
| --- | --- |
| `user_email`, `user_password` | Tài khoản user thường ở local |
| `admin_email`, `admin_password` | Tài khoản admin ở local |
| `recipient_id` | Id một hồ sơ người nhận **của user đó** (> 0). Xem bằng `GET /api/v1/recipients` |
| `gateway_url` | Giữ `http://localhost:8080` |

Các biến còn lại (`jwt_token`, `event_id`, `failed_log_id`...) do script tự điền.

4. Chạy cả collection bằng **Run collection**, hoặc chạy lần lượt từ 00 đến 06. Bước 04.3 và 04.4 cần thao tác tay (mục 3.4).

> **Không chạy mục 04 trên production.** Ngày 19/12/2026, một request admin chạy trên `giftmatch.io.vn` đã gửi email và Web Push nhắc thật cho người dùng thật. Vì vậy collection có script chặn: khi `gateway_url` trỏ tới `giftmatch.io.vn`, mọi request `/admin/*` và `/trigger-reminder` tự bị bỏ qua (trừ khi đặt `allow_prod_sends = true`).

## 2. Collection gồm những gì

| Thư mục | Kiểm tra gì |
| --- | --- |
| 00. Chuẩn bị | `/health` của reminder (DB đã nạp xong, `database.ready = true`), đăng nhập user và admin |
| 01. Luồng chính | Tạo sự kiện (chỉ kênh IN_APP, để không gửi email thật) → xem → gửi nhắc ngay (`SENT`) |
| 02. Lỗi nghiệp vụ 4xx | `INVALID_CALENDAR_DATE` (30/02, Âm lịch 31), `DUPLICATE_EVENT` (409), `VALIDATION_ERROR` (tháng 13, không có kênh), `EVENT_NOT_FOUND` (404), id không phải số |
| 03. Fallback | Catalog sập hoặc chậm quá timeout → vẫn gửi nhắc với `SENT_WITH_FALLBACK` (đúng rule Graceful Degradation) |
| 04. Lỗi gửi thật & Gửi lại | Web Push lỗi thật, SMTP lỗi thật → gửi lại thành công, chặn gửi lại log đã `SENT`, thiếu email, kênh sai |
| 05. Bảo mật | Không có JWT → 401, user gọi API admin → 403 |
| 06. Dọn dẹp | Xóa sự kiện và log vừa tạo |

## 3. Cách tạo từng loại lỗi (lỗi thật, không giả lập trong log)

Màn admin trước đây có ô "Kịch bản test" để ghi một log lỗi **giả** (câu lỗi viết sẵn, `userId` gán cứng = 1). Ô này đã bị bỏ: log lỗi giả trộn vào nhật ký thật, nên không chứng minh được hệ thống xử lý lỗi. Từ giờ mỗi lỗi trong nhật ký đều do một sự cố thật gây ra, theo các cách dưới đây.

### 3.1 Lỗi nghiệp vụ (400 / 404 / 409)

Gửi dữ liệu sai, rồi kiểm tra mã HTTP và `error.errorCode`. Mọi lỗi trả về theo dạng:

```json
{ "success": false, "statusCode": 409, "error": { "errorCode": "DUPLICATE_EVENT", "message": "..." }, "path": "/api/v1/events" }
```

Mẫu test trong tab **Tests** của request:

```js
pm.test('HTTP 409', () => pm.response.to.have.status(409));
pm.test('errorCode = DUPLICATE_EVENT', () =>
  pm.expect(pm.response.json().error.errorCode).to.eql('DUPLICATE_EVENT'));
```

Muốn thêm ca mới, nhân bản (Duplicate) một request trong thư mục 02, đổi body, sửa mã mong đợi.

### 3.2 Catalog-service lỗi (fallback)

`POST /api/v1/events/:id/trigger-reminder` nhận 2 tham số để catalog-service tự gây lỗi:

| Body | Điều xảy ra | Kết quả mong đợi |
| --- | --- | --- |
| `{ "simulateCatalogFail": true }` | catalog trả 503 | `sendStatus = SENT_WITH_FALLBACK`, có `fallbackReason` |
| `{ "simulateCatalogDelayMs": 6000 }` | catalog trả lời sau 6s, reminder chỉ chờ 4s | `SENT_WITH_FALLBACK` |

Cách tắt catalog thật cũng cho kết quả giống vậy: `docker stop giftmatch-catalog-service`, chạy 01.3, rồi `docker start giftmatch-catalog-service`.

### 3.3 Web Push lỗi

Gửi thử Web Push (04.1) tới một email chưa bật thông báo trên trình duyệt nào. Hệ thống không tìm được thiết bị nên log là `FAILED` với lý do "chưa có thiết bị nào kích hoạt Web Push". Gửi lại (04.2) vẫn `FAILED` và `retryCount` tăng lên 1.

### 3.4 Email lỗi SMTP rồi gửi lại thành công (04.3 → 04.5)

1. Tắt máy chủ mail local: `docker stop giftmatch-maildev`
2. Chạy **04.3**: gửi thử email → log `FAILED`, lỗi kết nối SMTP thật.
3. Bật lại: `docker start giftmatch-maildev`
4. Chạy **04.4**: gửi lại log đó → `SENT`, `lastError = null`. Mở `http://localhost:1080` để xem email.
5. Chạy **04.5**: gửi lại lần nữa → `409 NOTIFICATION_NOT_RESENDABLE`, vì log đã `SENT` (chặn gửi trùng).

Các bước này cũng tạo được log lỗi thật để thử nút **Gửi lại** trên màn admin.

### 3.5 Database reminder_db lỗi

Khi reminder-service không nạp được `reminder_db` lúc khởi động, service vẫn chạy nhưng ở chế độ giới hạn:

- `GET http://localhost:3004/health` trả `status: "degraded"`, `database.ready: false`, `database.lastError` ghi lý do.
- Bộ quét tạm dừng gửi nhắc (tránh gửi trùng cho người dùng), không ghi gì xuống DB, cứ 30 giây thử nạp lại.

Request **00.1** sẽ fail nếu service đang ở chế độ này. Đây chính là loại lỗi từng làm production trả 503 (mục 4).

## 4. Vì sao bản refactor reminder từng làm production 503

Bảng `user_notification_setting` trên production được tạo từ `seed-real-data.sql` bản cũ: có cột `id SERIAL` và thiếu 2 cột `checkin_changed_at`, `holiday_changed_at`. Bản refactor chỉ chạy `CREATE TABLE IF NOT EXISTS` (bỏ qua vì bảng đã có), nên lúc nạp dữ liệu, câu `SELECT` vào cột không tồn tại bị lỗi. Lỗi này làm service dừng ngay lúc khởi động, Docker khởi động lại, rồi lại dừng. Gateway mất kết nối và trả `503 CIRCUIT_BREAKER_OPEN`. Ở local không gặp lỗi vì DB local tạo mới từ `init-multi-db.sql` bản mới, đã có đủ cột.

Đã sửa:

1. DDL bổ sung `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` cho 2 cột thiếu, và nới các cột `VARCHAR` ngắn của `notification_log` bản cũ.
2. Từng lệnh DDL lỗi chỉ ghi cảnh báo, không chặn khởi động. Nạp dữ liệu lỗi thì chuyển sang chế độ giới hạn (mục 3.5) thay vì làm service dừng.
3. Integration test `Reminder persistence on legacy production schema` dựng đúng schema cũ của production và kiểm tra service khởi động, nạp và ghi dữ liệu được. Chạy test này (cần Postgres local):

```bash
REMINDER_DB_INTEGRATION_TEST=true npm run test:reminder:integration
```
