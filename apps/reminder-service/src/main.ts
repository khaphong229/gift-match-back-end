import { bootstrapMicroservice } from '@app/common';
import { ReminderModule } from './reminder.module';

void bootstrapMicroservice(ReminderModule, {
  serviceName: 'ReminderService-SVC4',
  title: 'GiftMatch — SVC-4: Reminder & Notification Service API',
  description:
    'Microservice M06 (Lịch sự kiện Âm/Dương lịch, Nhắc hẹn 7/3/1 ngày & Thông báo kèm gợi ý quà) — Phụ trách: Hòa (DB: reminder_db)',
  defaultPort: 3004,
  portEnvKey: 'REMINDER_SERVICE_PORT',
  tags: [
    {
      name: 'Events & Reminders (M06)',
      description: 'Quản lý sự kiện tặng quà và thông báo nhắc hẹn',
    },
    { name: 'Health', description: 'Kiểm tra trạng thái hoạt động SVC-4' },
  ],
});
