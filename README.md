# 🎁 GiftMatch Backend — Microservices Monorepo

> **GiftMatch Backend** là hệ thống Backend xây dựng theo kiến trúc **Microservices Monorepo** cho nền tảng gợi ý quà tặng thông minh, quản lý lịch sự kiện Âm/Dương và hệ sinh thái gắn kết người dùng **GiftMatch**.

Tài liệu này cung cấp cái nhìn tổng quan về **kiến trúc hệ thống**, **phạm vi từng service**, **cách cài đặt & vận hành theo 3 chế độ (Docker / Hybrid SSH Tunnel / Local)** và **các lệnh quản trị dữ liệu thường dùng**.

---

## 1. Tổng quan Kiến trúc & Công nghệ

Hệ thống Backend được xây dựng trên **NestJS 11 + TypeScript 5.9 + TypeORM 0.3 + PostgreSQL 17 + RabbitMQ 3.13 + Docker Compose**, tổ chức theo mô hình **Microservices Monorepo** (`Database-per-Service`):

1. **01 API Gateway (`apps/api-gateway` — Cổng `8080`)**:
   - Là điểm vào duy nhất (`/api/v1/*`) cho **Web Client & Admin Portal (`gift-match-web`)**, **Mobile App (`gift-match-mobile-app`)** và **Postman**.
   - Đảm nhiệm xác thực JWT, **Admin Guard**, giới hạn tốc độ (Rate Limit), định tuyến chuẩn `/api/v1/*`, **raw-body webhook proxy** (cho payOS) và timeout cấu hình riêng theo nhóm dịch vụ (`HTTP_AUTH_TIMEOUT_MS`, `HTTP_MATCHING_TIMEOUT_MS`, `HTTP_REMINDER_TIMEOUT_MS`, `HTTP_EXTERNAL_PROVIDER_TIMEOUT_MS`).
   - **Tuyệt đối không chứa logic nghiệp vụ hay kết nối trực tiếp cơ sở dữ liệu.**
2. **05 Microservices nghiệp vụ độc lập (`apps/*` — Cổng `3001` đến `3005`)**:
   - Mỗi service đảm nhiệm một miền nghiệp vụ riêng biệt (Bounded Context), có **mã nguồn riêng**, **Swagger OpenAPI (`/docs`) riêng**, **Healthcheck (`GET /health`) riêng** và **1 Database PostgreSQL độc lập**.
   - **`user-service` (`:3001` — SVC-1 — `user_db`)**: `M01, M02, M08` — Đăng ký/Đăng nhập JWT + Refresh Token + **Google OAuth**, OTP kích hoạt/quên mật khẩu (Nodemailer + Handlebars SMTP), Auth Rate Limit, quản trị người dùng, Upload Avatar lưu persistent volume (`giftmatch-user-files`), Hồ sơ người nhận & lịch sử quà (`recipient_gift`), **Wishlist cá nhân & link chia sẻ công khai (`/w/{token}`)**.
   - **`catalog-service` (`:3002` — SVC-2 — `catalog_db`)**: `M03, M07` — Kho 500+ sản phẩm quà tặng thực tế đa sàn (**Shopee, Lazada, Tiki, TikTok Shop**), Tags & Ý nghĩa quà tặng, tìm kiếm/lọc nâng cao, Discovery Collections trang chủ, thống kê Affiliate Click và tự chạy TypeORM migrations (`CATALOG_DATABASE_MIGRATIONS_RUN`).
   - **`matching-service` (`:3003` — SVC-3 — `matching_db`)**: `M04` — Gợi ý quà tặng 2 tầng + **Trợ lý AI GiGi** (hỗ trợ **Groq & Google Gemini** với `ai-key-pool` xoay vòng multi-key và thuật toán xếp hạng đa dạng **MMR** `O(K*N)`), lưu sản phẩm gợi ý theo người nhận (`recipient_saved_product`), luồng Saga hoàn lượt/xu khi gặp lỗi.
   - **`reminder-service` (`:3004` — SVC-4 — `reminder_db`)**: `M06` — Quản lý sự kiện Lịch Âm/Dương, tự động đồng bộ sinh nhật người nhận, **Notification Center**, cài đặt thông báo người dùng (`user_notification_setting`), nhắc hẹn đa kênh (**Web Push VAPID** + Email SMTP) và Admin Broadcast.
   - **`billing-service` (`:3005` — SVC-5 — `billing_db`)**: `M09, M10` — Nâng cấp gói VIP/Pro qua **payOS QR Checkout & VietQR** (tra cứu tên chủ tài khoản VietQR, chi hộ tự động payOS Payout, Direct Debit), hệ sinh thái **Ví Gift Coin** (Điểm danh hằng ngày, Lướt thẻ quà, Xem video nhận xu qua **Cloudinary**, Vòng quay may mắn Lucky Spin, Giới thiệu bạn bè Referral, Đổi Voucher, Quy đổi & Rút tiền).
3. **01 Thư viện hạ tầng dùng chung (`libs/common` — `@app/common`)**:
   - Cung cấp `ResilientHttpService` tích hợp sẵn **Timeout**, **Retry** (chỉ thử lại lỗi mạng/5xx, không thử lại 4xx), **Circuit Breaker**, cùng bộ khởi tạo Swagger/Health thống nhất cho cả 6 ứng dụng.

```text
gift-match-back-end/
├── apps/
│   ├── api-gateway/                 # Port 8080 | Điểm vào duy nhất (/api/v1/*, JWT, Admin Guard, Rate Limit, Webhook Proxy)
│   ├── user-service/                # Port 3001 | SVC-1 | user_db     | M01 Auth/OAuth + M02 Người nhận + M08 Wishlist
│   ├── catalog-service/             # Port 3002 | SVC-2 | catalog_db  | M03 Kho quà 500+ SP đa sàn + M07 Discovery
│   ├── matching-service/            # Port 3003 | SVC-3 | matching_db | M04 Gợi ý quà 2 tầng + AI GiGi (Groq/Gemini, MMR)
│   ├── reminder-service/            # Port 3004 | SVC-4 | reminder_db | M06 Lịch Âm/Dương + Web Push/Email + Broadcast
│   └── billing-service/             # Port 3005 | SVC-5 | billing_db  | M09 Gói VIP payOS/VietQR + M10 Ví Coin/Voucher/Rút tiền
├── libs/
│   └── common/                      # Thư viện dùng chung (@app/common): ResilientHttpService & Bootstrap Swagger/Health
├── docker/
│   └── postgres/                    # 4 file SQL tự nạp khi khởi tạo container PostgreSQL
│       ├── init-multi-db.sql        # Khởi tạo 5 Databases riêng biệt + 34 bảng cốt lõi
│       ├── seed-catalog-450.sql     # Dữ liệu sản phẩm catalog nền
│       ├── seed-crawled-multiplatform.sql # Dữ liệu sản phẩm đa sàn (Shopee, Lazada, Tiki, TikTok)
│       └── seed-real-data.sql       # Dữ liệu mẫu thực tế đồng bộ 5 DB cho demo
├── scripts/
│   ├── db-manager.mjs               # Quản trị 5 DB: bootstrap, seed-catalog, verify, backup, restore, sync-env
│   ├── crawl-real-data.mjs          # Crawl & chuẩn hóa dữ liệu sản phẩm thực đa sàn
│   ├── ssh-tunnel.mjs               # Mở SSH Tunnel kết nối môi trường Database từ xa trên VPS (chế độ Hybrid)
│   └── vps-tunnel-admin.mjs         # Thiết lập / quản trị user khóa cứng gmtunnel trên VPS
├── docs/
│   ├── services-guide.md            # Hướng dẫn chi tiết từng Service & cách tạo API mới
│   ├── project-rules.md             # Bộ quy tắc kiến trúc Microservices & chuẩn thiết kế bắt buộc của hệ thống
│   ├── shared-db-hybrid-dev-guide.md# Hướng dẫn kết nối môi trường Database từ xa trên VPS qua SSH Tunnel
│   ├── api-response-standard.md     # Chuẩn cấu trúc response envelope & mã lỗi API
│   ├── openapi/                     # Tài liệu OpenAPI specs
│   └── postman/                     # Bộ sưu tập Postman kiểm thử API
├── BACKEND_GUIDE.md                 # Hướng dẫn coding patterns NestJS + TypeORM
├── CLAUDE.md                        # Quy tắc DO / DON'T cho Developer & công cụ AI
├── docker-compose.yaml              # Chạy hệ thống từ GHCR image (dùng cho Production/Server)
├── docker-compose.override.yaml     # Tự động gộp ở local để build trực tiếp từ mã nguồn
├── env-example-relational           # Mẫu biến môi trường phát triển local
└── .env.production.example          # Mẫu biến môi trường triển khai production
```

---

## 2. 🌐 Cổng dịch vụ & Giao diện Quản trị

| Dịch vụ / Công cụ | Cổng (Port) | Đường dẫn truy cập | Cơ sở dữ liệu & Phạm vi nghiệp vụ |
| :--- | :---: | :--- | :--- |
| **API Gateway** | `8080` | [http://localhost:8080/docs](http://localhost:8080/docs) | Swagger tổng hợp · Healthcheck `GET /health` · Base `/api/v1` |
| **PostgreSQL 17** | `5432` | `localhost:5432` | Chứa 5 Database độc lập theo `Database-per-Service` |
| **Adminer Dark (Web UI)** | `8085` | [http://localhost:8085](http://localhost:8085) | Xem toàn bộ 5 Database (xem chi tiết đăng nhập ở Mục 4) |
| **RabbitMQ Management** | `15672` | [http://localhost:15672](http://localhost:15672) | User: `guest` / Pass: `guest` (AMQP port `5672`) |
| **User Service (SVC-1)** | `3001` | [http://localhost:3001/docs](http://localhost:3001/docs) | `user_db` (11 bảng — `M01, M02, M08`) |
| **Catalog Service (SVC-2)** | `3002` | [http://localhost:3002/docs](http://localhost:3002/docs) | `catalog_db` (8 bảng — `M03, M07`) |
| **Matching Service (SVC-3)** | `3003` | [http://localhost:3003/docs](http://localhost:3003/docs) | `matching_db` (3 bảng gốc + 1 bảng mở rộng = 4 entities — `M04`) |
| **Reminder Service (SVC-4)** | `3004` | [http://localhost:3004/docs](http://localhost:3004/docs) | `reminder_db` (3 bảng gốc + 1 bảng mở rộng = 4 entities — `M06`) |
| **Billing Service (SVC-5)** | `3005` | [http://localhost:3005/docs](http://localhost:3005/docs) | `billing_db` (9 bảng cốt lõi + 36 migrations mở rộng — `M09, M10`) |

---

## 3. 🚀 Hướng dẫn Cài đặt & 3 Chế độ Chạy Dự án

### Bước 1: Yêu cầu môi trường
1. **Node.js**: Phiên bản `>= 20.x` (khuyến nghị Node 22 LTS). Kiểm tra bằng `node -v`.
2. **Docker Desktop**: Dùng để chạy PostgreSQL 17, Adminer, RabbitMQ hoặc chạy trọn bộ hệ thống.
3. **Git**: Kéo và đẩy mã nguồn.

### Bước 2: Clone repo và tạo file cấu hình `.env`
```bash
git clone https://github.com/khaphong229/gift-match-back-end.git
cd gift-match-back-end

# Tạo file cấu hình môi trường .env từ file mẫu
cp env-example-relational .env
```

> **Lưu ý về cổng dịch vụ:** Mỗi service đọc biến cổng riêng trong `.env` (`GATEWAY_PORT`, `USER_SERVICE_PORT`, `CATALOG_SERVICE_PORT`, `MATCHING_SERVICE_PORT`, `REMINDER_SERVICE_PORT`, `BILLING_SERVICE_PORT`) để tránh tranh chấp cổng khi chạy song song nhiều service trên cùng một máy.

### Bước 3: Chọn 1 trong 3 chế độ chạy phù hợp

#### Cách A — Chạy toàn bộ hệ thống bằng 1 lệnh Docker (Kiểm thử tích hợp toàn hệ thống)
```bash
docker compose up --build
```
- Ở máy local, Docker Compose **tự động gộp** `docker-compose.yaml` và `docker-compose.override.yaml` để **build trực tiếp từ mã nguồn local** (`giftmatch-backend:local`).
- Trên server production, chỉ triển khai `docker-compose.yaml` để kéo trực tiếp Docker Image đã build sẵn từ GHCR (`ghcr.io/khaphong229/gift-match-back-end:latest`) mà không cần mã nguồn trên server.

#### Cách B — Chế độ Hybrid SSH Tunnel kết nối Database từ xa trên VPS *(Khuyên dùng khi phát triển hằng ngày)*
Kết nối an toàn qua tài khoản tunnel khóa cứng `gmtunnel` (không cần quyền truy cập shell quản trị VPS) để làm việc trực tiếp với môi trường dữ liệu chung mà chỉ cần bật duy nhất service đang chỉnh sửa ở local. Mở 3 terminal trong `gift-match-back-end`:

```bash
# Terminal 1 — Mở SSH Tunnel tới VPS (chọn service đang phát triển)
npm run tunnel:user      # user-service (:3001)
# hoặc: npm run tunnel:catalog | tunnel:matching | tunnel:reminder | tunnel:billing

# Terminal 2 — Chạy API Gateway local (:8080)
npm run start:gateway:dev

# Terminal 3 — Chạy service đang phát triển
npm run start:user:dev   # hoặc: start:catalog:dev | start:matching:dev | start:reminder:dev | start:billing:dev
```
> Xem hướng dẫn đầy đủ về cấu hình `.env` kết nối tunnel, tài khoản demo chuẩn và cách chạy song song nhiều service tại **[`docs/shared-db-hybrid-dev-guide.md`](./docs/shared-db-hybrid-dev-guide.md)**.

#### Cách C — Chạy hạ tầng DB + RabbitMQ bằng Docker Local & chạy từng Service trên máy
```bash
# 1. Cài đặt dependencies (chỉ cần chạy lần đầu hoặc khi có thư viện mới)
npm install

# 2. Bật PostgreSQL 17, Adminer và RabbitMQ dưới nền
docker compose up -d postgres adminer rabbitmq

# 3. Khởi tạo/đồng bộ 37 bảng + dữ liệu mẫu cho cả 5 Databases (khi cần nạp lại thủ công)
npm run db:init:docker
# Hoặc dùng bộ quản trị DB tự động:
npm run db:bootstrap
npm run db:seed-catalog
npm run db:verify

# 4. Mở terminal chạy API Gateway và các service cần phát triển:
npm run start:gateway:dev    # API Gateway (Port 8080)
npm run start:user:dev       # SVC-1: User Service (Port 3001)
npm run start:catalog:dev    # SVC-2: Catalog Service (Port 3002)
npm run start:matching:dev   # SVC-3: Matching Service (Port 3003)
npm run start:reminder:dev   # SVC-4: Reminder Service (Port 3004)
npm run start:billing:dev    # SVC-5: Billing Service (Port 3005)
```

---

## 4. 🗄️ Truy cập 5 Cơ sở dữ liệu qua Adminer (`http://localhost:8085`)

Hệ thống áp dụng mô hình **Database-per-Service** gồm **5 Database riêng biệt** với **37 bảng khởi tạo cốt lõi** trong `docker/postgres/init-multi-db.sql` cùng các bảng mở rộng tự động qua TypeORM Entities & Migrations của từng service:

1. Khởi động PostgreSQL và Adminer (nếu chưa bật):
   ```bash
   docker compose up -d postgres adminer
   ```
2. Mở trình duyệt tại **[http://localhost:8085](http://localhost:8085)** và điền thông tin:
   - **Hệ thống (System):** `PostgreSQL`
   - **Máy chủ (Server):** `postgres`
   - **Tài khoản (Username):**
     - Nhập **`root`** nếu bạn đã tạo `.env` từ `env-example-relational` (vì `DATABASE_USERNAME=root`).
     - Nhập **`postgres`** nếu chạy Docker container mặc định không có file `.env`.
   - **Mật khẩu (Password):** `secret` (hoặc giá trị `DATABASE_PASSWORD` trong `.env`)
   - **Cơ sở dữ liệu (Database):** Để trống ➔ bấm **Đăng nhập**, sau đó chọn từng DB ở góc trên bên trái.

3. **Danh sách 5 Database & cấu trúc bảng:**
   - **`user_db`** *(11 bảng)*: `role`, `status`, `file`, `user`, `session`, `auth_rate_limit`, `recipient`, `recipient_tag`, `recipient_gift`, `wishlist_item`, `wishlist_share`.
   - **`catalog_db`** *(8 bảng)*: `tag`, `gift_meaning`, `product`, `product_tag`, `product_meaning`, `affiliate_click`, `discovery_collection`, `discovery_collection_item`.
   - **`matching_db`** *(3 bảng khởi tạo + 1 bảng mở rộng = 4 entities)*: `matching_rule_config`, `matching_session`, `matching_recommendation`, `recipient_saved_product`.
   - **`reminder_db`** *(6 bảng)*: `recipient_event`, `notification_log`, `push_subscription`, `user_notification_setting`, `admin_broadcast`, `notification_delivery_key`.
   - **`billing_db`** *(9 bảng cốt lõi + 36 TypeORM migrations mở rộng cho ngân hàng hỗ trợ, tài khoản ngân hàng người dùng, quy tắc quy đổi xu, rút tiền/chi hộ payOS, video thưởng, referral, voucher, direct debit và audit/outbox)*: `subscription_plan`, `user_subscription`, `payment_transaction`, `user_wallet`, `coin_ledger`, `daily_checkin`, `product_view_session`, `lucky_spin_reward`, `lucky_spin_log`.

---

## 5. 💻 Bảng Tổng hợp Lệnh Thường Dùng (`package.json`)

| Nhóm | Lệnh (`npm run ...`) | Mô tả chức năng |
| :--- | :--- | :--- |
| **Chạy Dev** | `start:gateway:dev`, `start:user:dev`, `start:catalog:dev`, `start:matching:dev`, `start:reminder:dev`, `start:billing:dev` | Khởi chạy hot-reload từng ứng dụng riêng biệt |
| **Build** | `build` | Build toàn bộ 6 ứng dụng (`api-gateway` + 5 microservices) |
| **Build riêng** | `build:gateway`, `build:user`, `build:catalog`, `build:matching`, `build:reminder`, `build:billing` | Build nhanh đúng 1 ứng dụng đang sửa |
| **Lint & Format** | `lint`, `lint -- --fix`, `format` | Kiểm tra & tự động sửa lỗi ESLint / Prettier |
| **Kiểm thử** | `test`, `test:watch`, `test:cov`, `test:e2e` | Chạy Jest Unit Tests, coverage report và E2E tests |
| **Database & Seed** | `db:init:docker`, `db:bootstrap`, `db:seed-catalog`, `db:crawl`, `db:verify`, `db:sync-env` | Khởi tạo 5 DB, nạp catalog 500+ SP, crawl đa sàn, kiểm tra dữ liệu |
| **Backup & Restore** | `db:backup`, `db:restore` | Sao lưu và phục hồi toàn bộ 5 DB bằng 1 lệnh |
| **Migrations** | `migration:run`, `migration:revert`, `migration:run:catalog`, `migration:revert:catalog` | Chạy/hoàn tác TypeORM migrations cho `user-service` & `catalog-service` |
| **SSH Tunnel (VPS)** | `tunnel:db`, `tunnel:user`, `tunnel:catalog`, `tunnel:matching`, `tunnel:reminder`, `tunnel:billing` | Mở tunnel kết nối 5 DB & các service dùng chung trên VPS |

---

## 6. 📝 Quy chuẩn Git Commit & Điều kiện Hoàn thành

### Quy chuẩn Commit (Husky + Commitlint — Conventional Commits)
Dự án cài sẵn **Husky + Commitlint** kiểm tra tự động mọi commit message theo cú pháp:

```text
<type>(<scope>): <mô tả ngắn bằng chữ thường>
```

- **`feat`**: Tính năng mới (`feat(user): add google oauth login`)
- **`fix`**: Sửa lỗi (`fix(matching): handle empty ai key pool`)
- **`docs`**: Cập nhật tài liệu (`docs: update backend readme`)
- **`refactor`**: Tái cấu trúc code (`refactor(billing): clean up payout flow`)
- **`test`**: Thêm/sửa kiểm thử (`test(reminder): add web push unit tests`)
- **`chore`**: Cấu hình, Docker, thư viện (`chore: update compose timeouts`)

> ⚠️ **Lưu ý:** Không viết hoa type (`Feat:`), luôn có dấu cách sau dấu hai chấm, và không đặt dấu chấm ở cuối tiêu đề commit.

### Điều kiện Hoàn thành trước khi mở PR (Definition of Done)
Mọi thay đổi code phải đạt `0` lỗi ở cả 3 lệnh sau:
```bash
npm run lint -- --fix
npm run build
npm test
```

---

## 7. 📚 Tài liệu Kỹ thuật Chi tiết

Trước khi phát triển tính năng mới, vui lòng tham khảo các tài liệu kỹ thuật sau:

1. 📘 **[`docs/services-guide.md`](./docs/services-guide.md)** — Hướng dẫn chi tiết từng Service & quy trình tạo bảng/API mới, gọi liên service.
2. 📏 **[`docs/project-rules.md`](./docs/project-rules.md)** — Bộ quy tắc kiến trúc Microservices & chuẩn thiết kế bắt buộc của hệ thống.
3. 🌐 **[`docs/shared-db-hybrid-dev-guide.md`](./docs/shared-db-hybrid-dev-guide.md)** — Hướng dẫn kết nối SSH Tunnel & làm việc với 5 Database trên môi trường VPS từ xa.
4. 📐 **[`docs/api-response-standard.md`](./docs/api-response-standard.md)** — Chuẩn cấu trúc response envelope & mã lỗi `errorCode`.
5. 🧩 **[`BACKEND_GUIDE.md`](./BACKEND_GUIDE.md)** & **[`CLAUDE.md`](./CLAUDE.md)** — Coding patterns NestJS/TypeORM và quy tắc DO/DON'T cho Developer & AI Agent.
6. 🧪 **[`docs/openapi`](./docs/openapi)** & **[`docs/postman`](./docs/postman)** — Đặc tả OpenAPI và bộ sưu tập Postman kiểm thử API.
