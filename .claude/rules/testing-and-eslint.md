---
paths:
  - "apps/**/*.ts"
  - "libs/**/*.ts"
  - "test/**/*.ts"
---

# Quy Tắc TypeScript, ESLint & Jest Unit Test (`*.ts`, `*.spec.ts`)

1. **Bốn quy tắc ESLint bắt buộc (Nếu vi phạm Husky sẽ chặn `git commit`)**:
   - **Cấm dùng `: any` hoặc `as any`**: Luôn khai báo interface/type cụ thể, generic `<T>`, hoặc `unknown` kèm kiểm tra kiểu. Trong test, nếu ép kiểu mock `global.fetch`, dùng `as unknown as typeof global.fetch`.
   - **Cấm gắn `async` cho hàm không có `await` (`@typescript-eslint/require-await`)**: Chỉ viết `async` khi bên trong thân hàm thực sự có `await`.
   - **Bắt buộc `{ infer: true }` khi gọi `configService`**: Mọi lời gọi `this.configService.get('...', { infer: true })` hoặc `getOrThrow('...', { infer: true })` phải có tham số thứ hai `{ infer: true }`.
   - **Tên hàm test Jest bắt buộc bắt đầu bằng `should`**: Mọi khối `it('should ...', ...)` trong file `*.spec.ts` phải bắt đầu bằng chữ `should`.
2. **Kiểm tra bắt buộc trước khi kết thúc công việc**:
   - Luôn chạy đủ 3 lệnh: `npm run lint -- --fix && npm run build && npm test`.
