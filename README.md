# GiftMatch Backend API (MVP)

Backend API cho nền tảng gợi ý quà tặng cá nhân hóa **GiftMatch**, xây dựng trên **NestJS 11 + TypeORM + PostgreSQL**.

## Kiến trúc dự án (Clean & Simple Modular Architecture)

Dự án áp dụng kiến trúc **Modular Monolith** tiêu chuẩn của NestJS (`Controller -> Service -> TypeORM Entity/Repository + DTOs`):
- **Không dư thừa tầng trung gian**: Đã loại bỏ hoàn toàn các tầng `domain/`, `mappers/`, `abstract repository` đa CSDL không cần thiết của boilerplate gốc.
- **Dễ đọc, dễ mở rộng**: Mỗi module chỉ gồm `entities/`, `dto/`, `<module>.service.ts`, `<module>.controller.ts`, và `<module>.module.ts`.

Xem chi tiết hướng dẫn kiến trúc và cách tạo module mới tại [CLAUDE.md](./CLAUDE.md).

---

## Khởi chạy nhanh (Quick Start)

### 1. Cài đặt dependencies & cấu hình biến môi trường
```bash
cp env-example-relational .env
npm install
```

### 2. Chạy PostgreSQL (qua Docker hoặc Local)
```bash
docker compose up -d postgres maildev
```

### 3. Chạy Migration & Seed dữ liệu ban đầu
```bash
npm run migration:run
npm run seed:run
```

### 4. Khởi động Server ở chế độ Development
```bash
npm run start:dev
```

- **API Base URL**: `http://localhost:3001/api/v1`
- **Swagger Documentation**: `http://localhost:3001/docs`
- **Tài khoản mẫu sau khi chạy seed**:
  - Admin: `admin@example.com` / `secret`
  - User: `john.doe@example.com` / `secret`
