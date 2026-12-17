# GiftMatch Backend — Hướng Dẫn Bắt Đầu Dự Án Từ Con Số 0

Chào mừng các thành viên nhóm **GiftMatch (Tú, Phong, Minh, Hòa, Phúc)**!
Đây là kho mã nguồn Backend chính thức của dự án **GiftMatch MVP**, đồng thời phục vụ **Bài tập lớn môn Phát triển phần mềm hướng dịch vụ (Microservices)**.

Tài liệu này giúp bất kỳ thành viên nào mới mở dự án lần đầu đều hiểu ngay **dự án có gì**, **mình phụ trách phần nào**, và **cách cài đặt chạy thử từ đầu chỉ trong 5 phút**.

---

## 1. Dự án này có gì?

Hệ thống Backend được xây dựng bằng **NestJS 11 + TypeScript + TypeORM + PostgreSQL 17 + RabbitMQ**, tổ chức theo mô hình **Microservices Monorepo** (nhiều service độc lập nằm chung trong 1 kho Git để dễ quản lý, nhưng khi chạy sẽ tách thành các tiến trình/container và Database riêng biệt):

1. **01 Cổng chung (`apps/api-gateway` — Cổng `8080`)**:
   - Là điểm vào duy nhất cho App điện thoại (`gift-match-mobile-app`) và Postman.
   - Chỉ làm nhiệm vụ kiểm tra đăng nhập JWT, giới hạn tốc độ gọi (Rate Limit) và chuyển tiếp (proxy) yêu cầu vào đúng service bên dưới. **Tuyệt đối không chứa code xử lý nghiệp vụ.**
2. **05 Service nghiệp vụ độc lập (`apps/*` — Cổng `3001` đến `3005`)**:
   - Chia đều cho 5 thành viên trong nhóm, mỗi người chịu trách nhiệm 1 Service.
   - Mỗi Service có **mã nguồn riêng**, **tài liệu Swagger (`/docs`) riêng**, **API kiểm tra sức khỏe (`/health`) riêng**, và **1 Database PostgreSQL riêng (`Database-per-Service`)**.
3. **01 Thư viện hạ tầng dùng chung (`libs/common` — `@app/common`)**:
   - Cung cấp sẵn `ResilientHttpService`: Bộ gọi HTTP giữa các service đã tích hợp sẵn **Timeout (giới hạn thời gian chờ)**, **Retry (tự động thử lại khi lỗi mạng/5xx, không thử lại lỗi 4xx)** và **Circuit Breaker (tự ngắt mạch khi service đích bị sập liên tiếp)**.

```text
gift-match-back-end/
├── apps/
│   ├── api-gateway/        # Port 8080 | Cổng vào duy nhất (Định tuyến + JWT Auth + Rate Limit)
│   ├── user-service/       # Port 3001 | SVC-1 (Tú)    | DB: user_db     | M01 Auth/User + M02 Người nhận + M08 Wishlist
│   ├── catalog-service/    # Port 3002 | SVC-2 (Phong) | DB: catalog_db  | M03 Sản phẩm/Affiliate + M07 Trang chủ Discovery
│   ├── matching-service/   # Port 3003 | SVC-3 (Minh)  | DB: matching_db | M04 Gợi ý quà 2 tầng + Luồng Saga hoàn tiền
│   ├── reminder-service/   # Port 3004 | SVC-4 (Hòa)   | DB: reminder_db | M06 Lịch Âm/Dương + Nhắc hẹn Push/Email
│   └── billing-service/    # Port 3005 | SVC-5 (Phúc)  | DB: billing_db  | M09 Gói VIP VietQR + M10 Ví Gift Coin/Điểm danh
├── libs/
│   └── common/             # Thư viện dùng chung (@app/common): ResilientHttpService & Bootstrap Swagger/Health
├── docker/
│   └── postgres/
│       └── init-multi-db.sql # Script tự động khởi tạo 5 Databases riêng biệt khi bật Docker
├── docs/
│   ├── services-guide.md   # Hướng dẫn chi tiết từng Service từ đầu & cách code thêm API mới
│   └── project-rules.md    # Bộ quy tắc bắt buộc (Rules) của dự án & tiêu chí chấm điểm môn học
├── CLAUDE.md               # Quy tắc ngắn gọn (DO / DON'T) cho Developer & công cụ AI
└── docker-compose.yaml     # Chạy toàn bộ hệ thống bằng 1 lệnh duy nhất
```

---

## 2. 🌐 Các cổng dịch vụ & Giao diện Web quản trị

| Dịch vụ / Công cụ | Cổng (Port) | Đường dẫn truy cập | Tài khoản / Ghi chú |
| :--- | :---: | :--- | :--- |
| **API Gateway** | `8080` | [http://localhost:8080/docs](http://localhost:8080/docs) | Swagger OpenAPI tổng hợp (`GET /health`) |
| **Quản trị Database (Adminer Dark)** | `8085` | [http://localhost:8085](http://localhost:8085) | Xem toàn bộ 5 Database (User: `postgres` / Pass: `secret`) |
| **Quản trị RabbitMQ** | `15672` | [http://localhost:15672](http://localhost:15672) | User: `guest` / Pass: `guest` |
| **Hộp thư thử nghiệm (MailDev)** | `1080` | [http://localhost:1080](http://localhost:1080) | Xem email gửi ra từ hệ thống |
| **User Service (SVC-1)** | `3001` | [http://localhost:3001/docs](http://localhost:3001/docs) | **Tú** phụ trách (`user_db` — **12 bảng** — `M01, M02, M08`) |
| **Catalog Service (SVC-2)** | `3002` | [http://localhost:3002/docs](http://localhost:3002/docs) | **Phong** phụ trách (`catalog_db` — **8 bảng** — `M03, M07`) |
| **Matching Service (SVC-3)** | `3003` | [http://localhost:3003/docs](http://localhost:3003/docs) | **Minh** phụ trách (`matching_db` — **3 bảng** — `M04`) |
| **Reminder Service (SVC-4)** | `3004` | [http://localhost:3004/docs](http://localhost:3004/docs) | **Hòa** phụ trách (`reminder_db` — **3 bảng** — `M06`) |
| **Billing Service (SVC-5)** | `3005` | [http://localhost:3005/docs](http://localhost:3005/docs) | **Phúc** phụ trách (`billing_db` — **9 bảng** — `M09, M10`) |

---

## 3. Hướng dẫn cài đặt và chạy dự án từ đầu (Step-by-Step)

### Bước 1: Cài đặt công cụ cần thiết trên máy
1. **Node.js**: Phiên bản `>= 20.x` (khuyến nghị Node 22 LTS). Kiểm tra bằng lệnh `node -v`.
2. **Docker Desktop**: Dùng để chạy PostgreSQL (5 Databases), Adminer, RabbitMQ và kiểm thử toàn hệ thống.
3. **Git**: Dùng để kéo code và đẩy code.

### Bước 2: Kéo code về máy và tạo file môi trường `.env`
```bash
git clone https://github.com/khaphong229/gift-match-back-end.git
cd gift-match-back-end

# Tạo file cấu hình môi trường .env từ file mẫu có sẵn
cp env-example-relational .env
```

Các service dùng cổng riêng trong file mẫu (`GATEWAY_PORT`, `USER_SERVICE_PORT`,
`CATALOG_SERVICE_PORT`, `MATCHING_SERVICE_PORT`, `REMINDER_SERVICE_PORT`,
`BILLING_SERVICE_PORT`); không dùng chung `APP_PORT` để tránh nhiều service cùng
chiếm cổng 3001.

### Bước 3: Chọn 1 trong 2 cách chạy dưới đây

#### Cách A — Chạy toàn bộ hệ thống bằng 1 lệnh Docker (Dùng khi Demo bảo vệ hoặc test ghép nối cả nhóm)
```bash
docker compose up --build
```

#### Cách B — Chạy từng Service trên máy cá nhân (Dùng hằng ngày khi bạn đang code phần của mình)
```bash
# 1. Cài đặt thư viện Node.js (chỉ cần chạy 1 lần đầu)
npm install

# 2. Bật riêng PostgreSQL, Adminer, RabbitMQ và Maildev dưới nền bằng Docker
docker compose up -d postgres adminer rabbitmq maildev

# 3. Khởi tạo toàn bộ 38 bảng + dữ liệu mẫu cho cả 5 Databases (user_db, catalog_db, matching_db, reminder_db, billing_db)
npm run db:init:docker

# 4. Ai phụ trách service nào thì mở terminal chạy service đó:
npm run start:gateway:dev    # Chạy API Gateway (Port 8080)
npm run start:user:dev       # Tú chạy SVC-1 (Port 3001)
npm run start:catalog:dev    # Phong chạy SVC-2 (Port 3002)
npm run start:matching:dev   # Minh chạy SVC-3 (Port 3003)
npm run start:reminder:dev   # Hòa chạy SVC-4 (Port 3004)
npm run start:billing:dev    # Phúc chạy SVC-5 (Port 3005)
```

---

## 4. 🗄️ Hướng dẫn truy cập xem 5 Cơ sở dữ liệu (Adminer Web UI)

Dự án áp dụng mô hình **Database-per-Service** gồm **5 Database riêng biệt (tổng cộng 38 bảng = 34 bảng thực thể + 4 bảng nối N-N kèm dữ liệu mẫu)**:
1. Khởi động hạ tầng và nạp cấu trúc 38 bảng (nếu máy bạn đã chạy container postgres từ trước):
   ```bash
   docker compose up -d postgres adminer
   npm run db:init:docker
   ```
2. Mở trình duyệt tại: **`http://localhost:8085`**
3. Điền thông tin đăng nhập:
   - **Hệ thống (System):** `PostgreSQL`
   - **Máy chủ (Server):** `postgres`
   - **Tài khoản (Username):** `postgres`
   - **Mật khẩu (Password):** `secret`
   - **Cơ sở dữ liệu (Database):** Để trống ➔ Bấm **Đăng nhập**.
4. Chọn database tương ứng cần xem ở menu góc trên bên trái:
   - `user_db` (**12 bảng** — Tú): `role`, `status`, `file`, `user`, `session`, `auth_rate_limit`, `recipient`, `recipient_tag`, `recipient_gift_history`, `recipient_saved_product`, `wishlist_item`, `wishlist_share`.
   - `catalog_db` (**8 bảng** — Phong): `tag`, `gift_meaning`, `product`, `product_tag`, `product_meaning`, `affiliate_click`, `discovery_collection`, `discovery_collection_item`.
   - `matching_db` (**3 bảng** — Minh): `matching_rule_config`, `matching_session`, `matching_recommendation`.
   - `reminder_db` (**6 bảng** — Hòa): `recipient_event`, `notification_log`, `push_subscription`, `user_notification_setting`, `admin_broadcast`, `notification_delivery_key`.
   - `billing_db` (**9 bảng** — Phúc): `subscription_plan`, `user_subscription`, `payment_transaction`, `user_wallet`, `coin_ledger`, `daily_checkin`, `product_view_session`, `lucky_spin_reward`, `lucky_spin_log`.

---

## 5. 📝 Quy chuẩn Git Commit (Bắt buộc — Conventional Commits)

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

> ⚠️ **Lưu ý:** Không viết hoa Type (`Feat:`), luôn có dấu cách sau dấu hai chấm (`feat: ...`), và không để dấu chấm ở cuối câu commit. Trước khi commit hãy chạy `npm run lint -- --fix && npm run build && npm test`.

---

## 6. Bộ tài liệu hướng dẫn chi tiết cho từng thành viên

Trước khi viết code vào service của mình, **bắt buộc đọc 2 file sau trong thư mục `docs/`**:

1. 📘 **[`docs/services-guide.md`](./docs/services-guide.md)** — **Hướng dẫn chi tiết từng Service từ đầu**: Giải thích từng service có sẵn những gì, các bước tạo thêm bảng/API mới, và cách gọi sang service của thành viên khác.
2. 📏 **[`docs/project-rules.md`](./docs/project-rules.md)** — **Bộ quy tắc bắt buộc (Rules) của dự án**: Những điều được làm và tuyệt đối cấm làm để không làm hỏng kiến trúc Microservices và không bị trừ điểm khi bảo vệ.
3. 🤖 **[`CLAUDE.md`](./CLAUDE.md)** & **`apps/<tên-service>/CLAUDE.md`** — Quy tắc dành cho cả lập trình viên và các công cụ AI hỗ trợ code.
