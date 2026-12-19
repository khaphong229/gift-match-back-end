# SVC-4: Reminder & Notification Service Context (`apps/reminder-service`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và hướng dẫn tại [`../../docs/services-guide.md`](../../docs/services-guide.md).

## Vai trò & Phạm vi dữ liệu
- **Phụ trách**: **Hòa** (`M06 Lịch sự kiện Âm/Dương lịch, Nhắc hẹn trước 7/3/1 ngày & Thông báo`).
- **Cổng mặc định**: `3004` (`REMINDER_SERVICE_PORT`) — **Database riêng**: `reminder_db`.
- **Các bảng thuộc quyền sở hữu của `reminder_db`**: `recipient_event`, `push_subscription`, `notification_log`.
- **File chính**: `src/reminder.controller.ts`, `src/reminder.module.ts`, `src/main.ts`.

## Quy tắc nghiệp vụ & Giao tiếp liên Service
- **Rule 4xx bắt buộc**: Tạo sự kiện với ngày Âm lịch `> 30` hoặc ngày Dương lịch không tồn tại (như `30/02`) phải trả lỗi `400 Bad Request` (`INVALID_CALENDAR_DATE`).
- **Cơ chế chống sập (Fallback / Graceful Degradation)**:
  - Khi gửi thông báo nhắc quà (`POST /api/v1/events/:id/trigger-reminder`), gọi `SVC-2 (catalog-service)` để đính kèm 3 món quà gợi ý.
  - Nếu `SVC-2` bị tắt hoặc quá thời gian chờ, bắt lỗi trong khối `catch` và vẫn gửi thông báo nhắc ngày kỷ niệm với trạng thái `SENT_WITH_FALLBACK` (không được làm sập tính năng gửi nhắc hẹn).
