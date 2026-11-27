# Hướng Dẫn Phát Triển Backend GiftMatch (NestJS 11 + TypeORM)

Tài liệu này cung cấp toàn bộ hướng dẫn về **cấu trúc thư mục**, **mô hình kiến trúc**, **quy chuẩn viết code (coding patterns)** và **các câu lệnh thường dùng** cho thành viên phát triển Backend dự án **GiftMatch API**.

---

## 1. Tổng quan Kiến trúc (Architecture Overview)

Backend của GiftMatch được xây dựng trên **NestJS 11 + TypeORM 0.3 + PostgreSQL**, áp dụng mô hình **Standard Modular Monolith**:
- **Trực diện, dễ hiểu**: Luồng xử lý một chiều rõ ràng:
  $$\text{Client (HTTP Request)} \longrightarrow \text{Controller} \longrightarrow \text{Service} \longrightarrow \text{TypeORM Repository/Entity} \longrightarrow \text{PostgreSQL}$$
- **Không dư thừa lớp trung gian**: Đã tinh gọn toàn bộ các lớp `domain/`, `mappers/`, `abstract-repository` đa CSDL phức tạp. Mọi nghiệp vụ đều thao tác trực tiếp với TypeORM Repository.

### Luồng xử lý một Request (Request Lifecycle)
1. **Client** gửi Request kèm Header `Authorization: Bearer <token>`.
2. **Helmet & CORS**: Bảo mật HTTP header và kiểm tra nguồn gốc domain.
3. **Versioning & Global Prefix**: Đường dẫn chuẩn có dạng `/api/v1/<tên-module>`.
4. **Guards (`AuthGuard('jwt')`, `RolesGuard`)**: Xác thực token JWT hợp lệ và kiểm tra role (Admin / User).
5. **ValidationPipe**: Tự động kiểm tra tính hợp lệ dữ liệu Body/Query dựa vào các decorators của `class-validator` trong DTO (`whitelist: true`, tự động loại bỏ trường lạ).
6. **Controller**: Tiếp nhận request, phân tích Param/Query/Body và chuyển việc cho Service tương ứng.
7. **Service**: Xử lý logic nghiệp vụ, tính toán, gọi Repository để truy vấn/lưu vào DB, bắn Exception nếu có lỗi (`NotFoundException`, `UnprocessableEntityException`,...).
8. **ClassSerializerInterceptor**: Tự động ẩn các trường nhạy cảm có `@Exclude()` (như `password`) trước khi trả dữ liệu JSON về cho Client.

---

## 2. Chi tiết Cấu trúc Thư mục (`src/`)

```text
gift-match-back-end/src/
├── modules/                         # Toàn bộ các module tính năng (Feature Modules)
│   ├── auth/                        # Module xác thực JWT, Google OAuth, Refresh Token (M01)
│   │   ├── config/                  # Cấu hình JWT secret, expiration, Google Client ID
│   │   ├── dto/                     # DTO đăng nhập, đăng ký, quên mật khẩu, đổi mật khẩu
│   │   ├── strategies/              # Passport strategies: jwt.strategy, jwt-refresh.strategy
│   │   ├── auth.controller.ts       # Endpoint /api/v1/auth/*
│   │   ├── auth-google.controller.ts# Endpoint /api/v1/auth/google/login
│   │   ├── auth.service.ts          # Logic mã hóa bcrypt, sinh JWT token, xác thực
│   │   └── auth.module.ts
│   ├── users/                       # Module quản lý người dùng (M01/M10)
│   │   ├── dto/                     # CreateUserDto, UpdateUserDto, QueryUserDto
│   │   ├── entities/user.entity.ts  # Bảng `user` trong PostgreSQL
│   │   ├── users.controller.ts      # CRUD APIs cho User (Admin quản lý)
│   │   ├── users.service.ts         # Logic tìm kiếm, tạo mới, mã hóa mật khẩu, phân trang
│   │   └── users.module.ts
│   ├── roles/                       # Module phân quyền (RoleEnum: admin = 1, user = 2)
│   │   ├── entities/role.entity.ts  # Bảng `role`
│   │   ├── roles.decorator.ts       # Decorator @Roles(RoleEnum.admin)
│   │   └── roles.guard.ts           # Guard chặn request nếu sai Role
│   ├── statuses/                    # Module trạng thái tài khoản (Active = 1, Inactive = 2)
│   │   ├── entities/status.entity.ts# Bảng `status`
│   │   └── statuses.enum.ts
│   ├── session/                     # Quản lý phiên đăng nhập & xoay vòng Refresh Token
│   │   ├── entities/session.entity.ts # Bảng `session`
│   │   └── session.service.ts
│   ├── files/                       # Upload và quản lý file ảnh (Avatar, ảnh quà tặng, thiệp)
│   │   ├── entities/file.entity.ts  # Bảng `file` lưu path và URL file
│   │   ├── files.controller.ts      # Endpoint upload ảnh /api/v1/files/upload
│   │   └── files.service.ts         # Xử lý Multer disk storage
│   ├── mail/                        # Dịch vụ gửi email (Nodemailer + Handlebars)
│   │   ├── mail-templates/          # Giao diện HTML email: activation.hbs, reset-password.hbs
│   │   ├── mail.service.ts          # Gửi mail kích hoạt, quên mật khẩu
│   │   └── mailer.service.ts        # Transporter kết nối SMTP / MailDev
│   └── home/                        # Healthcheck API (`/api/v1`)
│
├── database/                        # Cấu hình CSDL, Migrations & Seeds
│   ├── config/                      # database.config.ts đọc biến môi trường (.env)
│   ├── migrations/                  # Các file SQL Migration được TypeORM tự sinh
│   ├── seeds/                       # Script nạp dữ liệu mẫu ban đầu (Roles, Statuses, User Admin)
│   │   ├── initial-seed.service.ts  # Logic khởi tạo bản ghi mặc định
│   │   └── run-seed.ts              # Entrypoint chạy seed độc lập: `npm run seed:run`
│   ├── data-source.ts               # Khai báo DataSource cho TypeORM CLI
│   └── typeorm-config.service.ts    # Service kết nối CSDL cho NestJS runtime
│
├── config/                          # Cấu hình hệ thống (app.config.ts, config.type.ts)
├── utils/                           # Các tiện ích và hàm dùng chung
│   ├── relational-entity-helper.ts  # Class cha cho mọi Entity (tự động có toJSON)
│   ├── infinity-pagination.ts       # Hàm hỗ trợ phân trang vô hạn (Infinite Scroll)
│   ├── serializer.interceptor.ts    # Interceptor xử lý Promise & class-transformer
│   ├── validation-options.ts        # Cấu hình lỗi chuẩn cho ValidationPipe
│   └── types/                       # Định nghĩa TypeScript Types (NullableType, Pagination...)
│
├── app.module.ts                    # Root Module gom tất cả các Module con
└── main.ts                          # Khởi tạo NestFactory, cấu hình Swagger, CORS, Helmet
```

---

## 3. Các Cấu Trúc Chuẩn Khi Viết Code Backend (Code Patterns)

Mỗi khi code một module nghiệp vụ mới (ví dụ: `recipients`, `occasions`, `gifts`, `wishlists`), bạn cần tạo 5 thành phần chuẩn sau:

### 3.1. Entity (`entities/<name>.entity.ts`)
*Quy định bảng trong CSDL PostgreSQL:*
- Kế thừa `EntityRelationalHelper` để hỗ trợ serialization JSON chuẩn.
- Dùng decorators của TypeORM (`@Entity`, `@PrimaryGeneratedColumn`, `@Column`, `@ManyToOne`...).
- Dùng decorators của Swagger (`@ApiProperty`, `@ApiPropertyOptional`) để tự động sinh tài liệu API.
- Dùng `@Exclude({ toPlainOnly: true })` cho các trường bảo mật không được trả về client (như mật khẩu, token hash).

```typescript
// src/modules/recipients/entities/recipient.entity.ts
import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { UserEntity } from '../../users/entities/user.entity';
import { EntityRelationalHelper } from '../../../utils/relational-entity-helper';

@Entity({ name: 'recipient' })
export class RecipientEntity extends EntityRelationalHelper {
  @ApiProperty({ example: 1 })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ example: 'Nguyễn Văn A' })
  @Column({ type: String, length: 100 })
  name: string;

  @ApiProperty({ example: 'Bố', required: false })
  @Column({ type: String, nullable: true })
  relationship?: string | null;

  @ApiProperty({ example: '1990-05-15', required: false })
  @Column({ type: 'date', nullable: true })
  birthday?: string | null;

  // Quan hệ: Nhiều người nhận thuộc về một User
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  user: UserEntity;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;

  @DeleteDateColumn() // Soft delete: Khi xóa chỉ đánh dấu timestamp, không mất data
  deletedAt: Date;
}
```

---

### 3.2. Data Transfer Object (`dto/*.dto.ts`)
*Kiểm tra và validate dữ liệu từ Client gửi lên:*
- Sử dụng thư viện `class-validator` (`@IsNotEmpty`, `@IsString`, `@IsOptional`, `@IsEmail`,...).
- Sử dụng `class-transformer` (`@Transform`) nếu cần chuẩn hóa dữ liệu (như trim khoảng trắng, chuyển chữ thường).

```typescript
// src/modules/recipients/dto/create-recipient.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateRecipientDto {
  @ApiProperty({ example: 'Nguyễn Văn A', description: 'Tên người nhận quà' })
  @IsNotEmpty({ message: 'Tên người nhận không được để trống' })
  @IsString()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 'Bố' })
  @IsOptional()
  @IsString()
  relationship?: string;

  @ApiPropertyOptional({ example: '1990-05-15' })
  @IsOptional()
  @IsString()
  birthday?: string;
}
```

---

### 3.3. Service (`<name>.service.ts`)
*Nơi chứa toàn bộ logic xử lý nghiệp vụ:*
- Inject trực tiếp TypeORM Repository bằng `@InjectRepository(EntityName)`.
- Trả về Entity hoặc ném lỗi chuẩn của NestJS (`NotFoundException`, `UnprocessableEntityException`, `ForbiddenException`).

```typescript
// src/modules/recipients/recipients.service.ts
import { HttpStatus, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RecipientEntity } from './entities/recipient.entity';
import { CreateRecipientDto } from './dto/create-recipient.dto';
import { UserEntity } from '../users/entities/user.entity';

@Injectable()
export class RecipientsService {
  constructor(
    @InjectRepository(RecipientEntity)
    private readonly recipientsRepository: Repository<RecipientEntity>,
  ) {}

  async create(createDto: CreateRecipientDto, currentUser: UserEntity): Promise<RecipientEntity> {
    const recipient = this.recipientsRepository.create({
      ...createDto,
      user: currentUser,
    });
    return this.recipientsRepository.save(recipient);
  }

  async findAllByUser(userId: number): Promise<RecipientEntity[]> {
    return this.recipientsRepository.find({
      where: { user: { id: userId } },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(id: number, userId: number): Promise<RecipientEntity> {
    const item = await this.recipientsRepository.findOne({
      where: { id, user: { id: userId } },
    });
    if (!item) {
      throw new NotFoundException({
        status: HttpStatus.NOT_FOUND,
        error: 'Recipient not found',
      });
    }
    return item;
  }
}
```

---

### 3.4. Controller (`<name>.controller.ts`)
*Định tuyến API, bảo vệ bằng Guard và tài liệu hóa Swagger:*
- `@ApiTags('<Tên nhóm API>')`: Gom nhóm trên giao diện Swagger.
- `@Controller({ path: '<path>', version: '1' })`: Tạo URL dạng `/api/v1/<path>`.
- `@ApiBearerAuth()` + `@UseGuards(AuthGuard('jwt'))`: Yêu cầu phải gửi JWT Token.
- Lấy User hiện tại từ `@Request() req` thông qua type `RequestWithUser` (được giải mã từ Token).

```typescript
// src/modules/recipients/recipients.controller.ts
import { Body, Controller, Get, Param, Post, Request, UseGuards, HttpStatus, HttpCode } from '@nestjs/common';
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { RecipientsService } from './recipients.service';
import { CreateRecipientDto } from './dto/create-recipient.dto';
import { RecipientEntity } from './entities/recipient.entity';
import type { RequestWithUser } from '../../utils/types/request-with-user.type';

@ApiTags('Recipients')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'))
@Controller({
  path: 'recipients',
  version: '1',
})
export class RecipientsController {
  constructor(private readonly recipientsService: RecipientsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({ type: RecipientEntity })
  create(
    @Body() createDto: CreateRecipientDto,
    @Request() req: RequestWithUser,
  ): Promise<RecipientEntity> {
    return this.recipientsService.create(createDto, req.user);
  }

  @Get()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: [RecipientEntity] })
  findAll(@Request() req: RequestWithUser): Promise<RecipientEntity[]> {
    return this.recipientsService.findAllByUser(req.user.id);
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: RecipientEntity })
  findOne(@Param('id') id: number, @Request() req: RequestWithUser): Promise<RecipientEntity> {
    return this.recipientsService.findOne(id, req.user.id);
  }
}
```

---

### 3.5. Module (`<name>.module.ts`)
*Kết nối Entity với Repository, Controller và Service:*
- Khai báo `TypeOrmModule.forFeature([RecipientEntity])`.
- Đăng ký `controllers` và `providers`.
- Nếu module khác cần dùng Service này, đặt vào `exports`.

```typescript
// src/modules/recipients/recipients.module.ts
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RecipientEntity } from './entities/recipient.entity';
import { RecipientsController } from './recipients.controller';
import { RecipientsService } from './recipients.service';

@Module({
  imports: [TypeOrmModule.forFeature([RecipientEntity])],
  controllers: [RecipientsController],
  providers: [RecipientsService],
  exports: [RecipientsService],
})
export class RecipientsModule {}
```

> **Bước cuối**: Đừng quên import `RecipientsModule` vào mảng `imports` trong [src/app.module.ts](file:///home/minh-fed/Documents/Year4/1/Gift-Match/gift-match-back-end/src/app.module.ts)!

---

## 4. Hướng Dẫn Quản Lý Database (Migrations & Seeds)

> [!IMPORTANT]
> **Quy tắc quan trọng**: Tuyệt đối **không** tạo bảng hoặc sửa cột trực tiếp bằng tay trên pgAdmin / DBeaver. Mọi thay đổi schema đều phải thông qua **TypeORM Migration** để đồng đội khi `git pull` chỉ cần chạy 1 lệnh là CSDL tự đồng bộ!

### Quy trình tạo và cập nhật CSDL:
1. Bạn tạo mới hoặc sửa các trường trong file `*.entity.ts`.
2. Tạo file migration tự động từ Entity vừa sửa:
   ```bash
   npm run migration:generate -- src/database/migrations/TenMoTaThayDoi
   # Ví dụ: npm run migration:generate -- src/database/migrations/CreateRecipientTable
   ```
3. TypeORM sẽ so sánh Entity với CSDL hiện tại và tự động sinh ra 1 file SQL TypeScript trong thư mục `src/database/migrations/`.
4. Chạy migration để áp dụng thay đổi vào PostgreSQL:
   ```bash
   npm run migration:run
   ```
5. Nếu lỡ tạo sai hoặc muốn hoàn tác bước migration vừa rồi:
   ```bash
   npm run migration:revert
   ```

---

## 5. Bảng Tổng Hợp Các Câu Lệnh Thường Dùng (Cheatsheet)

### 5.1. Khởi chạy & Phát triển
| Lệnh | Ý nghĩa |
| :--- | :--- |
| `npm run start:dev` (hoặc `pnpm start:dev`) | Chạy server ở chế độ dev (tự reload khi sửa code) |
| `docker compose up -d postgres maildev` | Bật PostgreSQL và MailDev (giao diện xem mail ảo) |
| `docker compose stop` | Dừng các container database |

### 5.2. Database & Migrations
| Lệnh | Ý nghĩa |
| :--- | :--- |
| `npm run migration:generate -- src/database/migrations/<Ten>` | Tự động sinh file migration từ Entity |
| `npm run migration:create -- src/database/migrations/<Ten>` | Tạo 1 file migration rỗng để viết SQL thủ công |
| `npm run migration:run` | Áp dụng toàn bộ migrations chưa chạy vào database |
| `npm run migration:revert` | Hoàn tác lại 1 migration gần nhất |
| `npm run seed:run` | Chạy nạp dữ liệu mặc định (Roles, Statuses, User Admin) |
| `npm run schema:drop` | *(Cẩn thận)* Xóa sạch toàn bộ schema và bảng trong database |

### 5.3. Kiểm tra mã nguồn & Kiểm thử
| Lệnh | Ý nghĩa |
| :--- | :--- |
| `npm run build` | Biên dịch toàn bộ dự án TypeScript sang `dist/` |
| `npm run lint` | Quét kiểm tra lỗi cú pháp và chuẩn code ESLint |
| `npm test` | Chạy toàn bộ Unit Tests bằng Jest |
| `npm run test:watch` | Chạy test ở chế độ theo dõi file |

---

## 6. Địa Chỉ Các Dịch Vụ Khi Chạy Local
*   **API Base URL**: `http://localhost:3001/api/v1`
*   **Tài liệu tương tác Swagger UI**: `http://localhost:3001/docs`
*   **MailDev Web UI** (Xem email gửi đi khi test): `http://localhost:1080`
*   **Tài khoản đăng nhập mặc định sau khi seed**:
    *   **Admin**: `admin@example.com` / Mật khẩu: `secret`
    *   **User**: `john.doe@example.com` / Mật khẩu: `secret`

