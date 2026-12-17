---
paths:
  - "apps/**/*.entity.ts"
  - "apps/**/migrations/**/*.ts"
  - "docker/postgres/**/*.sql"
---

# Quy Tắc Thiết Kế Entity & Database-per-Service (`*.entity.ts`, `migrations/`)

1. **Ranh giới 5 Databases độc lập (`Database-per-Service`)**:
   - `apps/user-service` -> chỉ thao tác trên `user_db` (12 bảng: `user`, `session`, `role`, `status`, `file`, `auth_rate_limit`, `recipient`, `recipient_tag`, `recipient_gift_history`, `recipient_saved_product`, `wishlist_item`, `wishlist_share`).
   - `apps/catalog-service` -> chỉ thao tác trên `catalog_db` (8 bảng: `product`, `tag`, `gift_meaning`, `product_tag`, `product_meaning`, `affiliate_click`, `discovery_collection`, `discovery_collection_item`).
   - `apps/matching-service` -> chỉ thao tác trên `matching_db` (3 bảng: `matching_rule_config`, `matching_session`, `matching_recommendation`).
   - `apps/reminder-service` -> chỉ thao tác trên `reminder_db` (6 bảng: `recipient_event`, `notification_log`, `push_subscription`, `user_notification_setting`, `admin_broadcast`, `notification_delivery_key`).
   - `apps/billing-service` -> chỉ thao tác trên `billing_db` (`subscription_plan`, `user_subscription`, `payment_transaction`, `user_wallet`, `coin_ledger`, `daily_checkin`, `product_view_session`, `lucky_spin_reward`, `lucky_spin_log`).
2. **Cấm tuyệt đối Khóa ngoại hoặc JOIN chéo Database**:
   - **MUST NOT** khai báo `@ManyToOne`, `@OneToMany`, `@ManyToMany` hoặc viết SQL `JOIN` từ bảng của service này sang bảng thuộc service khác.
   - Khi cần lưu tham chiếu tới thực thể của service khác (ví dụ `userId`, `recipientId`, `productId`), chỉ khai báo cột `@Column({ type: 'int' })` kèm `@Index()` (Logical ID) và lưu thêm các cột `*_snapshot` (như `productNameSnapshot`, `recipientNameSnapshot`) để đảm bảo hiển thị được ngay cả khi service kia đang bảo trì.
