import { bootstrapMicroservice } from '@app/common';
import { REMINDER_APP_OPTIONS } from './reminder-app.options';
import { ReminderModule } from './reminder.module';

void bootstrapMicroservice(ReminderModule, REMINDER_APP_OPTIONS);
