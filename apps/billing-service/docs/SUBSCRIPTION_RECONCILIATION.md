# Báo cáo Đối soát Gói Dịch vụ (Subscription Reconciliation: `user_db` ↔ `SVC-1` ↔ `billing_db`)

Tài liệu này ghi nhận kết quả đối soát **READ-ONLY** (không tự sửa dữ liệu seed hay backfill trái phép) theo yêu cầu của **Prompt 11 — Mục 5**.

---

## 1. Bảng đối chiếu Mã gói (`billing_db`) ↔ Cấp tài khoản (`SVC-1`)

| `subscription_plan.id` | `subscription_plan.code` (`billing_db`) | Cấp `SVC-1` (`subscription_tier`) | Giá (`VND`) | Chu kỳ (`billing_cycle_days`) | `maxRecipients` (`max_recipients`) | `dailyFreeSpins` (`daily_free_spins`) | `bonusCoins` (`bonus_coins`) |
|---:|---|---|---:|---:|---:|---:|---:|
| `1` | `FREE` | `FREE` | `0` | `30` | `3` | `1` | `0` |
| `2` | `PLUS_MONTHLY` | `PLUS` | `49,000` | `30` | `50` | `3` | `200` |
| `3` | `PRO_YEARLY` | `PRO` | `399,000` | `365` | `100` | `5` | `1,000` |

- **Quy tắc `FREE` mặc định**: Người dùng chưa có bản ghi `user_subscription` trả phí đang `ACTIVE` được hưởng mặc định gói `FREE` (`tier = 'FREE'`, `maxRecipients = 3`, `dailyFreeSpins = 1`). `GET /api/v1/subscriptions/me` thuần đọc (`SELECT`), **không tự động INSERT** dòng `user_subscription` hay `payment_transaction`.

---

## 2. Phát hiện Lệch dữ liệu Seed (`user_db` vs `SVC-1 memory` vs `billing_db`)

Đối chiếu trực tiếp từ [`docker/postgres/init-multi-db.sql`](file:///C:/Users/DELL/Desktop/Gift/gift-match-back-end/docker/postgres/init-multi-db.sql) (READ ONLY) và [`crm.controller.ts`](file:///C:/Users/DELL/Desktop/Gift/gift-match-back-end/apps/user-service/src/modules/crm/crm.controller.ts) (READ ONLY):

| `user_id` | Email (`user_db`) | `user_db."user"` (SQL Seed dòng 152–156) | `SVC-1` `crm.controller.ts` (RAM dòng 115–121) | `billing_db.user_subscription` (SQL Seed dòng 552–571) | Trạng thái Đối soát (`issueCode`) |
|---:|---|---|---|---|---|
| `1` | `tu.user@giftmatch.vn` | `tier = 'FREE'`, `max_recipients_quota = 3` | `tier = 'FREE'`, `maxRecipientsQuota = 3` | Không có dòng (`0 rows`) → Mặc định `FREE` (`quota = 3`) | **KHỚP (`OK`)** |
| `2` | `admin@giftmatch.vn` | `tier = 'PRO'`, `max_recipients_quota = 100` | `tier = 'PLUS'`, `maxRecipientsQuota = 50` | Không có dòng (`0 rows`) → Mặc định `FREE` (`quota = 3`) | **LỆCH 3 CHIỀU (`SEED_MISMATCH_NO_BILLING_SUBSCRIPTION`)** |

### Phân tích nguyên nhân & chính sách xử lý:
1. **`user_id = 2` (`admin@giftmatch.vn`)**:
   - Trong `user_db."user"`, seed SQL gán `subscription_tier = 'PRO'`, `max_recipients_quota = 100`.
   - Trong `apps/user-service/src/modules/crm/crm.controller.ts`, `userTiers` in-memory gán `tier = 'PLUS'`, `maxRecipientsQuota = 50`.
   - Trong `billing_db`, bảng `user_subscription` và `payment_transaction` hoàn toàn trống (`0 rows`), nên theo nguồn sự thật thanh toán (`billing_db`), `user_id = 2` đang ở gói `FREE` (`maxRecipients = 3`).
2. **Tuân thủ nguyên tắc an toàn tài chính**:
   - `billing-service` **KHÔNG** tự ý sửa `docker/postgres/init-multi-db.sql` và **KHÔNG** tự động backfill/tạo giao dịch thanh toán giả hay gói `PRO_YEARLY` giả cho `user_id = 2`.
   - Dịch vụ cung cấp hàm `SubscriptionService.generateSeedReconciliationReport()` (chỉ đọc, `mutatedDatabase: false`) để xuất danh sách lệch (`SEED_MISMATCH_NO_BILLING_SUBSCRIPTION`, `TIER_MISMATCH`, `QUOTA_MISMATCH`, `PENDING_SVC1_TIER_SYNC`) phục vụ đối soát.
   - **Khuyến nghị phối hợp nhóm**: Chủ sở hữu `SVC-1` (`user-service`) và `DBA` thống nhất đưa seed của `user_id = 2` về `FREE` (`quota = 3`) hoặc bổ sung bản ghi seed `user_subscription` tương ứng trong `init-multi-db.sql` ở một PR hạ tầng được duyệt.

