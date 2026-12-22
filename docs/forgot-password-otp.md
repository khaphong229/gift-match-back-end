# Quên mật khẩu bằng OTP qua email

Áp dụng cho tài khoản đăng nhập bằng email và mật khẩu. App gọi các API sau qua Gateway. Cả ba bước đều dùng `POST` với nội dung JSON.

| Bước | Đường dẫn | Nội dung gửi |
| --- | --- | --- |
| Gửi mã hoặc gửi lại | `/api/v1/auth/forgot/password` | `{"email":"user@example.com","method":"otp"}` |
| Xác minh mã | `/api/v1/auth/forgot/password/verify-otp` | `{"email":"user@example.com","otp":"123456"}` |
| Đặt mật khẩu | `/api/v1/auth/reset/password` | `{"hash":"<giá trị data.hash ở bước 2>","password":"<mật khẩu mới>"}` |

Nếu bỏ qua `method` hoặc gửi `"method":"link"`, backend vẫn gửi liên kết như trước. Phản hồi 200 ở bước đầu cho biết backend đã tiếp nhận yêu cầu. Việc gửi email chạy bất đồng bộ.

- OTP gồm 6 chữ số, có hiệu lực 5 phút và chỉ dùng một lần. Gửi lại sẽ thay thế mã trước. Mã đăng ký dùng luồng riêng.
- Hai lần gửi cách nhau tối thiểu 60 giây. Giới hạn gửi là 5 lần trong 15 phút, tính chung cả liên kết và OTP.
- Hai lần xác minh cách nhau tối thiểu 1 giây. Sau 5 lần sai trong 15 phút, app chờ đến khi hết thời gian giới hạn. Với HTTP 429, dùng `details.retryAfterSeconds` để hiển thị thời gian chờ.
- Khi xác minh thành công, giữ `data.hash` trong bộ nhớ của app tối đa 5 phút. Khi đổi mật khẩu thành công, đưa người dùng về màn hình đăng nhập.

## Cập nhật cơ sở dữ liệu

Với `user_db` đã tồn tại, áp dụng [migration của User Service](../apps/user-service/src/database/migrations/1795940000000-AddPasswordResetOtp.ts) trước khi dùng bản backend này. Cả bước đặt mật khẩu qua liên kết và bước đặt mật khẩu qua OTP đều xóa mã đang lưu, nên cả hai cần hai cột mới.

Migration thêm `reset_otp_digest` (mã đã băm) và `reset_otp_expires_at` (hạn dùng) vào bảng `user`. Hai cột cho phép `NULL` và không yêu cầu cập nhật tài khoản cũ. Khi đặt mật khẩu thành công, hệ thống lưu mật khẩu mới đã băm và thu hồi các phiên của tài khoản đó.

DB Docker tạo mới có sẵn hai cột qua `init-multi-db.sql`. Quy trình deploy từ `main` bổ sung hai cột qua `seed-real-data.sql`. Tệp seed còn thực hiện các tác vụ khác trên nhiều DB. Khi chỉ cần cập nhật OTP trên DB có sẵn, dùng riêng migration trên.
