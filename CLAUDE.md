# GiftMatch Backend — Architecture & Developer Guide

Backend của dự án **GiftMatch MVP** được xây dựng bằng **NestJS 11 + TypeORM + PostgreSQL**.
Kiến trúc được thiết kế theo mô hình **Standard Modular Monolith (`Controller -> Service -> TypeORM Entity/Repository`)** chuẩn mực, tường minh, loại bỏ các lớp trung gian thừa thãi (như Hexagonal Mapper/Abstract Repository đa DB) để bất kỳ thành viên mới nào vào dự án cũng đọc hiểu ngay và dễ dàng mở rộng.

---

## 1. Cấu trúc thư mục tổng thể (`src/`)

```text
src/
├── modules/               # Toàn bộ các Feature & Domain Modules của hệ thống
│   ├── auth/              # Xác thực JWT + Refresh Token + Google OAuth (M01)
│   │   ├── config/        # Cấu hình JWT & Google OAuth
│   │   ├── dto/           # DTO đăng nhập, đăng ký, quên mật khẩu
│   │   ├── strategies/    # Passport strategies (jwt, jwt-refresh, anonymous)
│   │   ├── auth.controller.ts # API /api/v1/auth/*
│   │   ├── auth-google.controller.ts # API /api/v1/auth/google/login
│   │   ├── auth.service.ts
│   │   └── auth.module.ts
│   ├── users/             # Quản lý người dùng (M01/M10)
│   │   ├── dto/           # CreateUserDto, UpdateUserDto, QueryUserDto
│   │   ├── entities/      # UserEntity (TypeORM @Entity)
│   │   ├── users.controller.ts
│   │   ├── users.service.ts # Inject trực tiếp @InjectRepository(UserEntity)
│   │   └── users.module.ts
│   ├── roles/             # Phân quyền Role (Admin / User) + RolesGuard
│   │   ├── dto/
│   │   ├── entities/      # RoleEntity
│   │   ├── roles.decorator.ts
│   │   ├── roles.enum.ts
│   │   └── roles.guard.ts
│   ├── statuses/          # Trạng thái tài khoản (Active / Inactive)
│   │   ├── dto/
│   │   ├── entities/      # StatusEntity
│   │   └── statuses.enum.ts
│   ├── session/           # Quản lý phiên đăng nhập & Refresh Token rotation
│   │   ├── entities/      # SessionEntity
│   │   ├── session.service.ts
│   │   └── session.module.ts
│   ├── files/             # Upload & phục vụ file ảnh (Avatar, ảnh sản phẩm, ảnh thiệp)
│   │   ├── config/
│   │   ├── dto/
│   │   ├── entities/      # FileEntity
│   │   ├── files.controller.ts
│   │   ├── files.service.ts
│   │   └── files.module.ts
│   ├── mail/              # Gửi email giao dịch (Nodemailer + Handlebars templates)
│   │   ├── config/
│   │   ├── interfaces/
│   │   ├── mail-templates/# activation.hbs, reset-password.hbs, confirm-new-email.hbs
│   │   ├── mail.service.ts
│   │   ├── mailer.service.ts
│   │   └── mail.module.ts
│   └── home/              # Healthcheck & API info
├── database/              # Cấu hình TypeORM, Migrations & Seeds
│   ├── config/
│   ├── migrations/        # Các file migration SQL tự động sinh từ Entity
│   ├── seeds/             # Khởi tạo dữ liệu mặc định (Roles, Statuses, Admin)
│   ├── data-source.ts     # DataSource cho TypeORM CLI
│   └── typeorm-config.service.ts
├── config/                # Cấu hình ứng dụng tổng (`AllConfigType`, `app.config.ts`)
├── utils/                 # Helper dùng chung (`EntityRelationalHelper`, Pagination, Pipe, Interceptor)
├── app.module.ts          # Root Module kết nối toàn bộ các Feature Modules
└── main.ts                # Entrypoint khởi chạy ứng dụng, CORS, ValidationPipe & Swagger (/docs)
```

---

## 2. Quy chuẩn khi thêm một Module nghiệp vụ mới (Ví dụ: `recipients`, `occasions`, `gifts`, `wishlists`, `subscriptions`)

Khi phát triển thêm một module mới trong GiftMatch (từ M02 đến M10), chỉ cần tuân thủ **4 bước chuẩn**:

### Bước 1: Tạo thư mục module và `Entity` (`src/modules/<module>/entities/<name>.entity.ts`)
- Kế thừa `EntityRelationalHelper` (trong `src/utils/relational-entity-helper.ts`) để tự động có `toJSON()`.
- Định nghĩa các cột `@Column()`, khóa chính `@PrimaryGeneratedColumn('uuid')` (hoặc `int`), và `@ApiProperty()` để Swagger tự sinh tài liệu.
- Lưu ý: `TypeOrmConfigService` và `data-source.ts` đã cấu hình tự động quét mọi file `*.entity.ts` trong `src/**/*.entity.ts`.

### Bước 2: Tạo các `DTO` (`src/modules/<module>/dto/*.dto.ts`)
- Dùng `class-validator` (`@IsString()`, `@IsNotEmpty()`, `@IsOptional()`, `@IsUUID()`, v.v.) và `@ApiProperty()` / `@ApiPropertyOptional()`.
- Global `ValidationPipe` đã được bật sẵn ở `main.ts` (`whitelist: true`, `transform: true`).

### Bước 3: Tạo `Service` (`src/modules/<module>/<name>.service.ts`)
- Inject trực tiếp TypeORM Repository bằng `@InjectRepository(MyEntity) private readonly repo: Repository<MyEntity>`.
- Viết logic nghiệp vụ rõ ràng, trực diện trong Service (không cần tạo thêm các lớp `domain/`, `mappers/`, `abstract repository` phức tạp).

### Bước 4: Tạo `Controller` & `Module` (`src/modules/<module>/<name>.controller.ts`, `<name>.module.ts`)
- Định nghĩa `@Controller({ path: '<path>', version: '1' })` và `@ApiTags('<Tag>')`.
- Bảo vệ các API cần đăng nhập bằng `@ApiBearerAuth()` và `@UseGuards(AuthGuard('jwt'))`. Nếu chỉ dành cho Admin thì thêm `@Roles(RoleEnum.admin)` và `@UseGuards(AuthGuard('jwt'), RolesGuard)`.
- Đăng ký `TypeOrmModule.forFeature([MyEntity])` trong `<Name>Module` và import `<Name>Module` vào `AppModule` (`src/app.module.ts`).

---

## 3. Các câu lệnh thường dùng

```bash
# 1. Chạy ứng dụng ở chế độ phát triển (watch mode)
npm run start:dev

# 2. Tạo file Migration tự động sau khi thêm/sửa Entity
npm run migration:generate -- src/database/migrations/TenMigration

# 3. Chạy Migration để cập nhật bảng vào PostgreSQL
npm run migration:run

# 4. Chạy Seed dữ liệu mặc định (Roles, Statuses, tài khoản Admin & User mẫu)
npm run seed:run

# 5. Kiểm tra lỗi cú pháp, lint và build
npm run lint
npm run build
```

- **Swagger UI** khi chạy local: `http://localhost:3001/docs`
