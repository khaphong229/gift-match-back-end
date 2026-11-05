# GiftMatch Backend — Kiến trúc Microservices Monorepo & Hướng dẫn phát triển

Hệ thống Backend của **GiftMatch MVP** (phục vụ đồng thời đồ án thực tế & Bài tập lớn môn **Phát triển phần mềm hướng dịch vụ**) được xây dựng theo kiến trúc **Microservices Monorepo (NestJS 11 + PostgreSQL 17 + RabbitMQ + Docker Compose)**.

---

## 1. Cấu trúc tổng thể (`apps/` & `libs/`)

```text
gift-match-back-end/
├── apps/
│   ├── api-gateway/        # Port 8080 — Điểm vào duy nhất (Định tuyến + JWT Policy + Rate Limit)
│   ├── user-service/       # Port 3001 — SVC-1 (Tú)   | DB: user_db     | M01 Auth/User + M02 Recipients + M08 Wishlist
│   ├── catalog-service/    # Port 3002 — SVC-2 (Phong)| DB: catalog_db  | M03 Catalog/Affiliate + M07 Daily Discovery
│   ├── matching-service/   # Port 3003 — SVC-3 (Minh) | DB: matching_db | M04 Gift Matching 2 tầng + Luồng Saga nhiều bước
│   ├── reminder-service/   # Port 3004 — SVC-4 (Hòa)  | DB: reminder_db | M06 Lịch Âm/Dương + Nhắc hẹn Push/Email
│   └── billing-service/    # Port 3005 — SVC-5 (Phúc) | DB: billing_db  | M09 Gói VIP VietQR + M10 Ví Gift Coin/Streak
├── libs/
│   └── common/             # Thư viện dùng chung (@app/common):
│       ├── resilient-http.service.ts   # HTTP Client có Timeout, Retry, Circuit Breaker & phân biệt 4xx vs 5xx
│       └── microservice-bootstrap.ts   # Bootstrap chuẩn hóa OpenAPI (/docs) & Healthcheck (/health)
├── docker/
│   └── postgres/init-multi-db.sql      # Tự động tạo 5 Databases độc lập khi chạy docker compose up
└── docker-compose.yaml                 # Chạy toàn hệ thống bằng 1 câu lệnh duy nhất
```

---

## 2. Phân công 5 Microservices, Cổng chạy, Database riêng & OpenAPI

| Service | Người phụ trách | Port | Database riêng | Healthcheck | Tài liệu OpenAPI (Swagger) |
| :--- | :--- | :-: | :--- | :--- | :--- |
| **`api-gateway`** | Hạ tầng chung (Phong) | `8080` | *(Stateless)* | `http://localhost:8080/health` | `http://localhost:8080/docs` |
| **`user-service` (SVC-1)** | **Tú** (`M01, M02, M08`) | `3001` | `user_db` | `http://localhost:3001/health` | `http://localhost:3001/docs` |
| **`catalog-service` (SVC-2)** | **Phong** (`M03, M07`) | `3002` | `catalog_db` | `http://localhost:3002/health` | `http://localhost:3002/docs` |
| **`matching-service` (SVC-3)** | **Minh** (`M04`) | `3003` | `matching_db` | `http://localhost:3003/health` | `http://localhost:3003/docs` |
| **`reminder-service` (SVC-4)** | **Hòa** (`M06`) | `3004` | `reminder_db` | `http://localhost:3004/health` | `http://localhost:3004/docs` |
| **`billing-service` (SVC-5)** | **Phúc** (`M09, M10`) | `3005` | `billing_db` | `http://localhost:3005/health` | `http://localhost:3005/docs` |

---

## 3. Hướng dẫn truy cập & Quản lý 5 Cơ sở dữ liệu (Adminer Web UI)

Hệ thống tuân thủ nguyên lý **Database-per-Service** của kiến trúc Microservices: **Không sử dụng một Database chung**, mà chia thành 5 cơ sở dữ liệu riêng biệt độc lập cho 5 Microservices:
- `user_db`: SVC-1 Auth, User, CRM (Tú phụ trách)
- `catalog_db`: SVC-2 Sản phẩm, Quà tặng, Discovery (Phong phụ trách)
- `matching_db`: SVC-3 Gợi ý quà tặng, Khảo sát Matching (Minh phụ trách)
- `reminder_db`: SVC-4 Lịch Âm/Dương, Nhắc hẹn thông báo (Hòa phụ trách)
- `billing_db`: SVC-5 Gói VIP VietQR, Ví xu Gift Coin (Phúc phụ trách)

### Các bước mở và xem Database trên trình duyệt:
1. **Khởi động hạ tầng:** Bật container database và giao diện web:
   ```bash
   docker compose up -d postgres adminer
   ```
2. **Mở trình duyệt:** Truy cập vào địa chỉ: `http://localhost:8085`
3. **Thông tin đăng nhập:**
   - **Hệ thống (System):** Chọn `PostgreSQL`
   - **Máy chủ (Server):** `postgres` *(đã được điền sẵn)*
   - **Tài khoản (Username):** `postgres`
   - **Mật khẩu (Password):** `secret`
   - **Cơ sở dữ liệu (Database):** Để trống *(để xem được cả 5 DB)* ➔ Bấm **Đăng nhập**.
4. **Cách chuyển đổi giữa các Database:**
   - Sau khi vào trong, nhìn vào danh sách thả xuống **Cơ sở dữ liệu** ở góc trên cùng bên trái.
   - Click chọn tên database cần xem (`user_db`, `catalog_db`, `matching_db`, `reminder_db`, `billing_db`).
   - Danh sách toàn bộ các bảng dữ liệu sẽ hiện ra ngay lập tức để xem dữ liệu, chỉnh sửa hoặc chạy câu lệnh SQL.

### Các công cụ Web UI hỗ trợ khác:
- **Web quản lý hàng đợi RabbitMQ:** `http://localhost:15672` *(Tài khoản: `guest` / Mật khẩu: `guest`)*
- **Web xem email thử nghiệm (MailDev):** `http://localhost:1080`

---

## 4. Các câu lệnh chạy & kiểm thử nhanh

```bash
# 1. Chạy toàn bộ hệ thống bằng 1 lệnh Docker Compose (Yêu cầu bắt buộc #7)
docker compose up --build

# 2. Chạy từng Service ở chế độ phát triển (Local Watch Mode)
npm run start:gateway:dev    # Port 8080
npm run start:user:dev       # Port 3001 (Tú)
npm run start:catalog:dev    # Port 3002 (Phong)
npm run start:matching:dev   # Port 3003 (Minh)
npm run start:reminder:dev   # Port 3004 (Hòa)
npm run start:billing:dev    # Port 3005 (Phúc)

# 3. Build, Lint & Unit Test toàn bộ Monorepo
npm run build
npm run lint
npm test
```

---

## 5. Quy chuẩn Git Commit Message (Bắt buộc — Conventional Commits)

Dự án sử dụng **Husky + Commitlint** để tự động kiểm tra cú pháp commit. **Nếu viết sai quy tắc, Git sẽ từ chối (reject) không cho commit.**

### 5.1. Cú pháp bắt buộc:
```text
<type>(<phạm-vi>): <mô tả ngắn bằng chữ thường>
```
*(Phần `(<phạm-vi>)` là tùy chọn, nhưng nên ghi tên service bạn sửa: `user`, `catalog`, `matching`, `reminder`, `billing`, `gateway`, `common`, `docker`...)*

### 5.2. Danh sách các `<type>` hợp lệ:
| Type | Ý nghĩa | Ví dụ thực tế |
| :--- | :--- | :--- |
| **`feat`** | Thêm tính năng mới (Feature) | `feat(user): add register with email api` |
| **`fix`** | Sửa lỗi (Bug fix) | `fix(catalog): fix product price calculation` |
| **`docs`** | Cập nhật tài liệu, Markdown | `docs: add database access guide for team` |
| **`refactor`** | Tái cấu trúc, dọn dẹp code (không đổi logic) | `refactor(billing): clean up wallet service logic` |
| **`test`** | Viết thêm hoặc sửa Unit Test | `test(matching): add test cases for saga flow` |
| **`chore`** | Cấu hình dự án, Docker, dependency, Husky | `chore(docker): add adminer database tool` |
| **`style`** | Format code, khoảng trắng (Prettier/ESLint) | `style: format code with prettier` |

### 5.3. Các lỗi thường gặp khiến Git từ chối commit:
1. ❌ **Viết hoa chữ cái đầu:** `Feat: add login` ➔ Sửa thành: `feat: add login`
2. ❌ **Thiếu dấu cách sau dấu `:`**: `feat:add login` ➔ Sửa thành: `feat: add login`
3. ❌ **Có dấu chấm `.` ở cuối câu:** `feat: add login.` ➔ Sửa thành: `feat: add login`

### 5.4. Tự động kiểm tra trước khi Commit (`pre-commit` hook):
Mỗi khi bạn gõ lệnh `git commit`, Husky sẽ tự động chạy ngầm:
1. `npm run lint`: Soát lỗi cú pháp TypeScript & ESLint.
2. `npm run test`: Chạy kiểm thử Unit Test.
*(Nếu code đang bị lỗi cú pháp hoặc Test bị fail, Git sẽ chặn lại. Bạn cần sửa hết lỗi code trước khi commit).*
