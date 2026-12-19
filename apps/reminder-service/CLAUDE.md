# SVC-4: Reminder & Notification Service Context (`apps/reminder-service`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và hướng dẫn tại [`../../docs/services-guide.md`](../../docs/services-guide.md).

## Vai trò & Phạm vi dữ liệu
- **Phụ trách**: **Hòa** (`M06 Lịch sự kiện Âm/Dương lịch, Nhắc hẹn trước 7/3/1 ngày & Thông báo`).
- **Cổng mặc định**: `3004` (`REMINDER_SERVICE_PORT`) — **Database riêng**: `reminder_db`.
- **6 bảng thuộc `reminder_db`**: `recipient_event`, `notification_log`, `push_subscription`, `user_notification_setting`, `admin_broadcast`, `notification_delivery_key`.
- **Lưu trữ**: `REMINDER_STORAGE=postgres` (mặc định khi chạy thật) | `memory` (mặc định khi chạy Jest). Schema do `src/database/reminder-schema.sql.ts` quản lý (tự chạy lúc khởi động, idempotent); mục reminder_db trong `docker/postgres/init-multi-db.sql` được sinh từ file này và có test kiểm tra khớp nhau.

## Cấu trúc thư mục (`src/`)
| Thư mục | Vai trò |
| --- | --- |
| `main.ts`, `reminder-app.options.ts`, `reminder.module.ts` | Khởi động & lắp ghép module (không chứa nghiệp vụ) |
| `config/` | Đọc biến môi trường (`ConfigService` + `{ infer: true }`) |
| `common/` | Kiểu dữ liệu, hằng số, hàm tiện ích thuần (âm lịch, ngày lễ, giờ VN, template email) |
| `core/` | `ReminderStore` (dữ liệu làm việc), `NotificationPreferenceService`, interceptor ghi DB sau request, seed demo |
| `database/` | Entity TypeORM, mapper RAM ↔ bảng, DDL, `PostgresReminderPersistence` (nạp + ghi phần thay đổi) |
| `modules/events` | CRUD sự kiện, tính mốc nhắc, gửi nhắc theo lịch & thủ công |
| `modules/notifications`, `settings`, `push`, `holidays` | Hộp thông báo, cấu hình kênh, Web Push, nhắc ngày lễ |
| `modules/admin` | Nhật ký gửi, gửi lại/gửi thử, broadcast hàng loạt |
| `modules/checkin`, `scheduler` | Nhắc điểm danh, bộ quét nền 15s |
| `modules/integrations`, `delivery` | Gọi SVC-1/2/3/5 qua `ResilientHttpService`; gửi Email / Web Push |
| `modules/billing-notifications` | Nhận thông báo từ SVC-5 qua RabbitMQ (`reminder.billing_notify.q`, DLQ) hoặc `POST /api/v1/internal/notifications`; chống trùng bằng `notification_delivery_key` |
| `modules/health` | `GET /health` (trạng thái DB, lần ghi gần nhất, circuit breaker) |
| `testing/` | Harness dựng service trong RAM cho unit test (không build vào dist) |

## Quy tắc nghiệp vụ & Giao tiếp liên Service
- **Rule 4xx bắt buộc**:
  - Ngày Âm lịch `> 30` hoặc ngày Dương lịch không tồn tại (như `30/02`) → `400 INVALID_CALENDAR_DATE` (kèm `calendarType`).
  - Tạo trùng sự kiện cùng người nhận (`recipientId > 0`), cùng loại, cùng ngày/tháng → `409 DUPLICATE_EVENT`.
- **Cơ chế chống sập (Fallback / Graceful Degradation)**:
  - Khi gửi thông báo nhắc quà (`POST /api/v1/events/:id/trigger-reminder`), gọi `SVC-2 (catalog-service)` để đính kèm 3 món quà gợi ý.
  - Nếu `SVC-2` bị tắt hoặc quá thời gian chờ, bắt lỗi trong khối `catch` và vẫn gửi thông báo nhắc ngày kỷ niệm với trạng thái `SENT_WITH_FALLBACK` (không được làm sập tính năng gửi nhắc hẹn).
- **Thêm API mới**: tạo/sửa trong đúng `modules/<tính-năng>/` (controller mỏng → service), không thêm vào `reminder.module.ts`.

## Lệnh hay dùng
- `npm run test:reminder` — unit test của service (RAM, không cần DB).
- `npm run test:reminder:integration` — test lưu trữ trên Postgres thật (cần `REMINDER_DB_INTEGRATION_TEST=true`; CI tự chạy).
- `npm run openapi:reminder` — xuất lại `docs/openapi/reminder-service.openapi.json`.
