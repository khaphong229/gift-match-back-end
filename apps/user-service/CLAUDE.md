# SVC-1: User & CRM Service Context (`apps/user-service`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và hướng dẫn tại [`../../docs/services-guide.md`](../../docs/services-guide.md).

## Vai trò & Phạm vi dữ liệu
- **Phụ trách**: **Tú** (`M01 Auth & Tài khoản` + `M02 Hồ sơ người nhận quà` + `M08 Wishlist & Chia sẻ`).
- **Cổng mặc định**: `3001` (`USER_SERVICE_PORT`) — **Database riêng**: `user_db`.
- **Các bảng thuộc quyền sở hữu của `user_db` (12 bảng)**: `user`, `session`, `role`, `status`, `file`, `auth_rate_limit`, `recipient`, `recipient_tag`, `recipient_gift_history`, `recipient_saved_product`, `wishlist_item`, `wishlist_share`.
- **File chính**:
  - `src/modules/auth/*`, `src/modules/users/*`: Đăng ký, đăng nhập Email/Google OAuth, JWT & Refresh Token.
  - `src/modules/recipients/*`: API hồ sơ người nhận (`/api/v1/recipients`).
  - `src/modules/wishlists/*`: API wishlist và chia sẻ công khai (`/api/v1/wishlists`, `/api/v1/wishlists/public/:token`).
  - `src/modules/crm/crm.controller.ts`: API nội bộ cho billing-service (`/api/v1/internal/users/*`).

## Quy tắc nghiệp vụ & Giao tiếp liên Service
- **Rule 4xx bắt buộc**: Tài khoản gói `FREE` chỉ được tạo tối đa 3 hồ sơ người nhận (`maxRecipientsQuota = 3`). Tạo hồ sơ thứ 4 phải trả lỗi `403 Forbidden` (`FORBIDDEN_FREE_PLAN_LIMIT`).
- **Giao tiếp với service khác**:
  - Gọi `SVC-2 (catalog-service)` qua `ResilientHttpService` để lấy giá mới nhất của sản phẩm trong Wishlist (nếu `SVC-2` tắt, dùng giá `savedPrice` và tên `productNameSnapshot` đã lưu).
  - Gọi `SVC-5 (billing-service)` (`/api/v1/wallet/events/recipient-completed`) khi hồ sơ người nhận đạt độ hoàn thiện `>= 80%` để thưởng `+50 Coin`.
- **MUST NOT**: Không lưu bảng `user_wallet` hay `coin_ledger` trong `user_db` (ví Coin thuộc `billing_db` của `SVC-5`).
