# Quy trình CI/CD của GiftMatch Backend

Khi một Pull Request được gộp vào `main`, GitHub Actions khởi chạy hai workflow độc lập. **CI** kiểm tra mã nguồn. **CD** đóng gói backend và triển khai lên máy chủ production.

## Sơ đồ khi có commit mới trên main

```mermaid
flowchart TD
    PR["Merge Pull Request vào main"] --> PUSH["Push lên main"]
    PUSH --> CI["CI · ci.yml"]
    PUSH --> CD["CD · deploy.yml"]

    CI --> SETUP["Lấy mã nguồn, cài Node.js 22 và thư viện"]
    SETUP --> LINT["Kiểm tra code bằng ESLint"]
    LINT --> BUILD["Biên dịch 6 ứng dụng NestJS"]
    BUILD --> TEST["Chạy kiểm thử Jest"]
    TEST --> RESULT["GitHub hiển thị kết quả CI"]

    CD --> IMAGE["Dùng Dockerfile gốc để tạo 1 image chung"]
    IMAGE --> REGISTRY["Đẩy image lên GHCR với tag latest"]
    REGISTRY -->|Thành công| COPY["Chép cấu hình Compose và các script lên VPS"]
    COPY --> SSH["Kết nối SSH và cập nhật .env nếu có PRODUCTION_ENV"]
    SSH --> PULL["docker compose pull"]
    PULL --> UP["docker compose up -d --remove-orphans"]
    UP --> DB["Đợi PostgreSQL, khởi tạo khi cần và đồng bộ dữ liệu"]
    DB --> DONE["Kiểm tra dữ liệu và dọn image cũ"]

    classDef trigger fill:#dbeafe,stroke:#2563eb,color:#172554
    classDef check fill:#ecfdf5,stroke:#059669,color:#064e3b
    classDef deploy fill:#fff7ed,stroke:#ea580c,color:#7c2d12
    class PR,PUSH trigger
    class CI,SETUP,LINT,BUILD,TEST,RESULT check
    class CD,IMAGE,REGISTRY,COPY,SSH,PULL,UP,DB,DONE deploy
```

**Cách đọc sơ đồ** — Hai nhánh tách ra ngay sau khi có push lên `main`. Trong `deploy.yml`, bước triển khai chỉ đợi bước tạo và đẩy image thành công (`needs: build-and-push`). Vì vậy, nếu Jest báo lỗi, workflow CD vẫn có thể tiếp tục triển khai.

## Khi nào GitHub chạy từng workflow?

| Sự kiện trên phiên bản `origin/main` | CI kiểm tra code | CD triển khai production |
|---|---|---|
| Mở hoặc cập nhật Pull Request vào `dev`, `microservice` hoặc `main` | Có | Không |
| Push lên `dev` hoặc `microservice` | Có | Không |
| Push trực tiếp hoặc merge vào `main` | Có | Có |
| Chạy thủ công `deploy.yml` bằng GitHub Actions | Không kích hoạt CI | Có |

Ví dụ, khi Tú mở Pull Request sửa Wishlist vào `main`, GitHub kiểm tra code. Khi nhóm merge Pull Request đó, GitHub chạy lại CI và đồng thời bắt đầu CD.

## Từ một image đến sáu container

GitHub Actions dùng `Dockerfile` ở thư mục gốc để đóng gói API Gateway và 5 service vào một image. GHCR là kho lưu Docker image của GitHub. VPS là máy chủ tải image về và chạy các container.

```mermaid
flowchart TD
    IMG["Image GiftMatch trên GHCR"] -->|docker compose pull| VPS["VPS chạy Docker Compose"]
    VPS --> GW["API Gateway · 8080"]
    VPS --> USER["User · 3001"]
    VPS --> CAT["Catalog · 3002"]
    VPS --> MATCH["Matching · 3003"]
    VPS --> REM["Reminder · 3004"]
    VPS --> BILL["Billing · 3005"]
```

Mỗi mũi tên từ VPS biểu diễn việc tạo hoặc cập nhật một container ứng dụng. Biến `SERVICE_ENTRY` chọn ứng dụng chạy trong container. Ví dụ, `SERVICE_ENTRY=user-service` khởi động User Service ở cổng 3001. PostgreSQL, RabbitMQ và Adminer dùng image riêng.

## Đối chiếu với mã nguồn

Sơ đồ dựa trên `origin/main` tại commit `988c2d9`. Bản `dev` tại `fb48126` có cấu hình CI riêng, tách lint, build, unit test và kiểm thử tích hợp Reminder thành bốn công việc.

- [ci.yml](https://github.com/khaphong229/gift-match-back-end/blob/988c2d9/.github/workflows/ci.yml) quy định nhánh kích hoạt và các bước kiểm tra.
- [deploy.yml](https://github.com/khaphong229/gift-match-back-end/blob/988c2d9/.github/workflows/deploy.yml) quy định cách đẩy image lên GHCR và triển khai trên VPS.
- [Dockerfile](https://github.com/khaphong229/gift-match-back-end/blob/988c2d9/Dockerfile) đóng gói sáu ứng dụng.
- [docker-compose.yaml](https://github.com/khaphong229/gift-match-back-end/blob/988c2d9/docker-compose.yaml) khai báo các container, cổng và biến môi trường.
