---
paths:
  - "apps/**/*.controller.ts"
  - "apps/**/*.dto.ts"
---

# Quy Tắc Viết Controller, DTO & OpenAPI (`*.controller.ts`, `*.dto.ts`)

1. **Định danh Controller & Phiên bản API**:
   - Mọi Controller nghiệp vụ dùng `@Controller({ path: '<resource>', version: '1' })` (trừ `HealthController` dùng `@Controller()` để mở `GET /health` ở gốc).
   - Bắt buộc gắn `@ApiTags('<Tên nhóm chức năng>')` trên class Controller và `@ApiOperation({ summary: '<Mô tả tiếng Việt rõ ràng>' })` trên từng method để sinh tệp OpenAPI (`/docs`) chấm điểm.
2. **Kiểm tra dữ liệu đầu vào bằng DTO**:
   - Mọi request body (`@Body()`) bắt buộc dùng class DTO có cả decorator `class-validator` (`@IsString()`, `@IsInt()`, `@IsNotEmpty()`, `@IsOptional()`, `@Min()`) và `@ApiProperty({ example: ... })`.
3. **Chuẩn trả lỗi quy tắc nghiệp vụ (`4xx`)**:
   - Mỗi service bắt buộc có ít nhất 1 endpoint kiểm tra quy tắc nghiệp vụ và trả mã lỗi `4xx` (`400`, `403`, `404`, `409`, `422`) thông qua `throwBusinessRuleError(...)` từ `@app/common` hoặc `HttpException` của NestJS với cấu trúc JSON chuẩn:
     ```ts
     {
       errorCode: 'UPPER_SNAKE_CASE_CODE',
       message: 'Thông báo lỗi tiếng Việt rõ nguyên nhân',
     }
     ```
