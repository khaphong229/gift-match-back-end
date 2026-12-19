import type { MicroserviceBootstrapOptions } from '@app/common';

export const REMINDER_APP_OPTIONS: MicroserviceBootstrapOptions = {
  serviceName: 'ReminderService-SVC4',
  title: 'GiftMatch — SVC-4: Reminder & Notification Service API',
  description:
    'Microservice M06 (Lịch sự kiện Âm/Dương lịch, Nhắc hẹn 7/3/1 ngày & Thông báo kèm gợi ý quà) — Phụ trách: Hòa (DB: reminder_db)',
  defaultPort: 3004,
  portEnvKey: 'REMINDER_SERVICE_PORT',
  tags: [
    {
      name: 'Events (M06)',
      description: 'CRUD sự kiện tặng quà, gửi nhắc thủ công',
    },
    {
      name: 'Notifications (M06)',
      description: 'Hộp thông báo In-App của người dùng',
    },
    {
      name: 'Notification Settings (M06)',
      description: 'Cấu hình kênh & lịch nhắc của người dùng',
    },
    { name: 'National Holidays (M06)', description: 'Nhắc ngày lễ cả nước' },
    {
      name: 'Web Push (M06)',
      description: 'Đăng ký / hủy thiết bị nhận Web Push',
    },
    {
      name: 'Admin — Notification Logs (M06)',
      description: 'Nhật ký gửi, gửi lại, gửi thử, quét thủ công',
    },
    {
      name: 'Admin — Broadcasts (M06)',
      description: 'Gửi thông báo hàng loạt',
    },
    { name: 'Health', description: 'Kiểm tra trạng thái hoạt động SVC-4' },
  ],
};
