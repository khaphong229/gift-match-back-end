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

## 3. Các câu lệnh chạy & kiểm thử nhanh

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
