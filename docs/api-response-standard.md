# Quy Chuẩn Response API Cho Frontend (`@app/common`)

Tài liệu này định nghĩa cấu trúc dữ liệu trả về (Response Contract) thống nhất giữa **Backend (NestJS Microservices)** và **Frontend (Web/Mobile)** trong toàn bộ hệ thống GiftMatch.

---

## 1. Cấu Trúc Response JSON Chuẩn

### A. Phản hồi thành công (HTTP 2xx)

#### 1. Dữ liệu đơn lẻ / Thao tác thông thường
```json
{
  "success": true,
  "statusCode": 200,
  "message": "Thành công",
  "data": {
    "id": 101,
    "sku": "GM-TEA-101",
    "name": "Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo",
    "price": 650000
  }
}
```

#### 2. Dữ liệu danh sách có phân trang (Pagination)
```json
{
  "success": true,
  "statusCode": 200,
  "message": "Lấy danh sách sản phẩm thành công",
  "data": [
    {
      "id": 101,
      "sku": "GM-TEA-101",
      "name": "Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo",
      "price": 650000
    }
  ],
  "meta": {
    "page": 1,
    "limit": 10,
    "totalItems": 48,
    "totalPages": 5,
    "hasNextPage": true,
    "hasPrevPage": false
  }
}
```

---

### B. Phản hồi thất bại / Lỗi (HTTP 4xx & 5xx)

#### 1. Lỗi nghiệp vụ (Business Rule Error)
Trả về khi vi phạm logic kinh doanh, luôn có `errorCode` viết hoa:
```json
{
  "success": false,
  "statusCode": 409,
  "error": {
    "errorCode": "DUPLICATE_SKU",
    "message": "Mã SKU 'GM-TEA-101' đã tồn tại trong Catalog",
    "details": {
      "field": "sku",
      "existingId": 101
    }
  },
  "path": "/api/v1/products"
}
```

#### 2. Lỗi dữ liệu đầu vào (Validation Error - HTTP 400)
Tự động bắt từ `class-validator`:
```json
{
  "success": false,
  "statusCode": 400,
  "error": {
    "errorCode": "VALIDATION_ERROR",
    "message": "Dữ liệu đầu vào không hợp lệ.",
    "details": [
      "price must be a positive number",
      "name should not be empty"
    ]
  },
  "path": "/api/v1/products"
}
```

#### 3. Lỗi hệ thống chưa được kiểm soát (Internal Server Error - HTTP 500)
Đã ẩn stack trace để bảo mật, log đầy đủ ở server:
```json
{
  "success": false,
  "statusCode": 500,
  "error": {
    "errorCode": "INTERNAL_SERVER_ERROR",
    "message": "Đã có lỗi hệ thống xảy ra, vui lòng thử lại sau."
  },
  "path": "/api/v1/example"
}
```

---

## 2. Hướng Dẫn Dành Cho Backend Developer

Hệ thống đã tự động kích hoạt **`TransformResponseInterceptor`** và **`GlobalHttpExceptionFilter`** trong `bootstrapMicroservice()` (`@app/common`).

### Ví dụ 1: Endpoint CRUD thông thường
Developer **không cần** tự gõ `{ success: true, data: ... }`. Interceptor sẽ tự động bọc dữ liệu:
```typescript
import { Controller, Get, Post, Body, Param } from '@nestjs/common';
import { ResponseMessage } from '@app/common';

@Controller('products')
export class ProductController {
  @Get(':id')
  getProduct(@Param('id') id: string) {
    // Chỉ cần return entity hoặc object thuần túy:
    return this.productService.findById(id);
  }

  @Post()
  @ResponseMessage('Tạo mới sản phẩm thành công') // Tùy biến thông điệp cho FE
  createProduct(@Body() dto: CreateProductDto) {
    return this.productService.create(dto);
  }
}
```

### Ví dụ 2: Endpoint có phân trang
Trả về object chứa `items` và `meta`. Interceptor sẽ tự động đưa `items` vào `data` và đưa `meta` ra ngang hàng:
```typescript
@Get()
@ResponseMessage('Lấy danh sách sản phẩm thành công')
findAll(@Query() query: PaginationQueryDto) {
  const { items, total } = await this.productService.findAndCount(query);
  return {
    items,
    meta: {
      page: query.page,
      limit: query.limit,
      totalItems: total,
      totalPages: Math.ceil(total / query.limit),
      hasNextPage: query.page * query.limit < total,
      hasPrevPage: query.page > 1,
    },
  };
}
```

### Ví dụ 3: Ném lỗi nghiệp vụ (Business Rule Error)
Sử dụng helper có sẵn trong `@app/common`:
```typescript
import { HttpStatus } from '@nestjs/common';
import { throwBusinessRuleError } from '@app/common';

if (isDuplicate) {
  throwBusinessRuleError(
    HttpStatus.CONFLICT,
    'DUPLICATE_SKU',
    'Mã SKU đã tồn tại trên hệ thống.',
    { sku: dto.sku }
  );
}
```

### Ví dụ 4: Bỏ qua bọc dữ liệu (Bypass) cho Export File, Webhook
Khi viết endpoint xuất file binary (Excel/PDF) hoặc nhận Webhook đối soát:
```typescript
import { BypassResponseTransform } from '@app/common';

@Get('export-report')
@BypassResponseTransform() // Không bọc { success, data, ... }
exportExcel(@Res() res: Response) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  return res.send(excelBuffer);
}
```
*(Ghi chú: Endpoint `/health` và tài liệu `/docs` đã được hệ thống tự động bypass mặc định).*

---

## 3. Hướng Dẫn & Code Mẫu Dành Cho Frontend (FE)

### A. TypeScript Interface cho Frontend
Frontend có thể copy trực tiếp các type sau:
```typescript
export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface ApiResponse<T> {
  success: boolean;
  statusCode: number;
  message: string;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiError {
  errorCode: string;
  message: string;
  details?: Record<string, unknown> | string[];
}

export interface ApiErrorResponse {
  success: false;
  statusCode: number;
  error: ApiError;
  path: string;
}
```

### B. Axios Response Interceptor mẫu
```typescript
import axios from 'axios';
import { toast } from 'react-toastify'; // hoặc antd, sonner...

export const apiClient = axios.create({
  baseURL: 'http://localhost:8080/api/v1',
  timeout: 10000,
});

apiClient.interceptors.response.use(
  (response) => {
    // Trả về thẳng response.data (chứa { success, data, meta, message })
    return response.data;
  },
  (error) => {
    const errorResponse = error.response?.data as ApiErrorResponse | undefined;

    if (errorResponse?.error) {
      const { errorCode, message } = errorResponse.error;

      // Xử lý các mã lỗi đặc biệt (Modal nâng cấp, hết phiên đăng nhập, v.v.)
      switch (errorCode) {
        case 'UNAUTHORIZED':
          toast.error('Phiên đăng nhập đã hết hạn.');
          // Điều hướng về login
          break;
        case 'FORBIDDEN_FREE_PLAN_LIMIT':
          // Mở Modal nhắc nâng cấp gói Subscription
          break;
        default:
          toast.error(message || 'Đã có lỗi xảy ra.');
          break;
      }
    } else {
      toast.error('Lỗi kết nối máy chủ, vui lòng thử lại.');
    }

    return Promise.reject(error);
  }
);
```
