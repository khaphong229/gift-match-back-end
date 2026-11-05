import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AllConfigType } from './config.type';

export function setupSwagger(app: INestApplication): string | null {
  const configService = app.get(ConfigService<AllConfigType>);
  const swaggerEnabled = configService.getOrThrow('app.swaggerEnabled', {
    infer: true,
  });

  if (!swaggerEnabled) {
    return null;
  }

  const swaggerPath = configService.getOrThrow('app.swaggerPath', {
    infer: true,
  });

  const options = new DocumentBuilder()
    .setTitle('GiftMatch MVP Backend API')
    .setDescription(
      [
        'Tài liệu OpenAPI (Swagger) cho hệ thống **GiftMatch MVP** (`/api/v1/*`).',
        '',
        '### Hướng dẫn xác thực (JWT Bearer):',
        '1. Gọi API `POST /api/v1/auth/email/login` hoặc `POST /api/v1/auth/google/login` để nhận `token`.',
        '2. Bấm nút **Authorize** ở góc phải phía trên và dán `token` vào ô **Value** (không cần gõ chữ `Bearer`).',
        '3. Token sẽ được lưu tự động (`persistAuthorization: true`) ngay cả khi tải lại trang.',
      ].join('\n'),
    )
    .setVersion('1.0.0')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description:
        'Nhập JWT Access Token (hoặc Refresh Token cho /auth/refresh)',
    })
    .addTag('Home', 'Healthcheck & thông tin dịch vụ')
    .addTag(
      'Auth',
      'M01: Đăng nhập, Đăng ký Email, Google OAuth & Phiên làm việc',
    )
    .addTag('Users', 'M01 & M10: Quản lý tài khoản người dùng (Admin)')
    .addTag('Files', 'Upload & phục vụ file ảnh (Avatar, sản phẩm, thiệp)')
    .build();

  const document = SwaggerModule.createDocument(app, options);

  SwaggerModule.setup(swaggerPath, app, document, {
    customSiteTitle: 'GiftMatch API Docs (Swagger)',
    jsonDocumentUrl: `${swaggerPath}/json`,
    yamlDocumentUrl: `${swaggerPath}/yaml`,
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
      showRequestDuration: true,
    },
  });

  return swaggerPath;
}
