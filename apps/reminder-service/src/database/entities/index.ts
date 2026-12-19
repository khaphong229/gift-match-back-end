import { AdminBroadcastEntity } from './admin-broadcast.entity';
import { NotificationDeliveryKeyEntity } from './notification-delivery-key.entity';
import { NotificationLogEntity } from './notification-log.entity';
import { PushSubscriptionEntity } from './push-subscription.entity';
import { RecipientEventEntity } from './recipient-event.entity';
import { UserNotificationSettingEntity } from './user-notification-setting.entity';

export {
  AdminBroadcastEntity,
  NotificationDeliveryKeyEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  RecipientEventEntity,
  UserNotificationSettingEntity,
};

/** 6 bảng của reminder_db */
export const REMINDER_ENTITIES = [
  RecipientEventEntity,
  NotificationLogEntity,
  PushSubscriptionEntity,
  UserNotificationSettingEntity,
  AdminBroadcastEntity,
  NotificationDeliveryKeyEntity,
];
