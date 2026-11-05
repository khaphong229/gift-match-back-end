# GiftMatch Backend — Microservices Monorepo (NestJS 11 + PostgreSQL 17 + RabbitMQ)

Hệ thống Backend cho dự án **GiftMatch MVP** và bài tập lớn học phần **Phát triển phần mềm hướng dịch vụ**, gồm **1 API Gateway** + **5 Microservices nghiệp vụ độc lập**, đóng gói bằng Docker và khởi chạy bằng một lệnh `docker compose up`.

---

## 🌐 Các cổng dịch vụ & Giao diện Web quản trị

| Dịch vụ / Công cụ | Cổng (Port) | Đường dẫn truy cập | Tài khoản / Ghi chú |
| :--- | :---: | :--- | :--- |
| **API Gateway** | `8080` | [http://localhost:8080/docs](http://localhost:8080/docs) | Swagger OpenAPI tổng hợp |
| **Quản trị Database (Adminer Dark)** | `8085` | [http://localhost:8085](http://localhost:8085) | Xem toàn bộ 5 Database (User: `postgres` / Pass: `secret`) |
| **Quản trị RabbitMQ** | `15672` | [http://localhost:15672](http://localhost:15672) | User: `guest` / Pass: `guest` |
| **Hộp thư thử nghiệm (MailDev)** | `1080` | [http://localhost:1080](http://localhost:1080) | Xem email gửi ra từ hệ thống |
| **User Service (SVC-1)** | `3001` | [http://localhost:3001/docs](http://localhost:3001/docs) | Tú phụ trách (`user_db`) |
| **Catalog Service (SVC-2)** | `3002` | [http://localhost:3002/docs](http://localhost:3002/docs) | Phong phụ trách (`catalog_db`) |
| **Matching Service (SVC-3)** | `3003` | [http://localhost:3003/docs](http://localhost:3003/docs) | Minh phụ trách (`matching_db`) |
| **Reminder Service (SVC-4)** | `3004` | [http://localhost:3004/docs](http://localhost:3004/docs) | Hòa phụ trách (`reminder_db`) |
| **Billing Service (SVC-5)** | `3005` | [http://localhost:3005/docs](http://localhost:3005/docs) | Phúc phụ trách (`billing_db`) |

---

## 🗄️ Hướng dẫn truy cập xem 5 Cơ sở dữ liệu

Dự án áp dụng mô hình **Database-per-Service** (5 Database riêng biệt, không dùng Database chung):
1. Khởi động hạ tầng:
   ```bash
   docker compose up -d postgres adminer
   ```
2. Mở trình duyệt tại: **`http://localhost:8085`**
3. Điền thông tin đăng nhập:
   - **Hệ thống (System):** `PostgreSQL`
   - **Máy chủ (Server):** `postgres`
   - **Tài khoản (Username):** `postgres`
   - **Mật khẩu (Password):** `secret`
   - **Cơ sở dữ liệu (Database):** Để trống ➔ Bấm **Đăng nhập**.
4. Chọn database tương ứng cần xem ở menu góc trên bên trái: `user_db`, `catalog_db`, `matching_db`, `reminder_db`, hoặc `billing_db`.

---

---

## 📝 Quy chuẩn Git Commit (Bắt buộc — Conventional Commits)

Dự án cài đặt sẵn **Husky + Commitlint** để chuẩn hóa lịch sử commit của cả nhóm. Vui lòng tuân thủ đúng cú pháp:

```text
<type>(<scope>): <mô tả ngắn bằng chữ thường>
```

- **`feat`**: Tính năng mới (`feat(user): add register api`)
- **`fix`**: Sửa lỗi (`fix(catalog): fix price bug`)
- **`docs`**: Cập nhật tài liệu (`docs: update readme`)
- **`refactor`**: Tái cấu trúc code (`refactor(billing): clean up service`)
- **`test`**: Viết test (`test(matching): add unit tests`)
- **`chore`**: Cấu hình, docker, thư viện (`chore: update dependencies`)

> ⚠️ **Lưu ý:** Không viết hoa Type (`Feat:`), luôn có dấu cách sau dấu hai chấm (`feat: ...`), và không để dấu chấm ở cuối câu commit.

---

Xem chi tiết kiến trúc, phân công thành viên và hướng dẫn phát triển tại [`CLAUDE.md`](./CLAUDE.md).
