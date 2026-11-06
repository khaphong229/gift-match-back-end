# SVC-3: Gift Matching Service Context (`apps/matching-service`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và hướng dẫn tại [`../../docs/services-guide.md`](../../docs/services-guide.md).

## Vai trò & Phạm vi dữ liệu
- **Phụ trách**: **Minh** (`M04 Gợi ý quà tặng 2 tầng, Chấm điểm Rule-based & Luồng Saga nhiều bước`).
- **Cổng mặc định**: `3003` (`MATCHING_SERVICE_PORT`) — **Database riêng**: `matching_db`.
- **Các bảng thuộc quyền sở hữu của `matching_db` (3 bảng)**: `matching_rule_config`, `matching_session`, `matching_recommendation`.
- **File chính**: `src/matching.controller.ts`, `src/matching.controller.spec.ts`, `src/matching.module.ts`, `src/main.ts`.

## Quy tắc nghiệp vụ & Luồng nhiều bước (Saga)
- **Rule 4xx bắt buộc**: Tạo phiên gợi ý với `budgetMax < 50000` hoặc `budgetMin > budgetMax` phải trả lỗi `400 Bad Request` (`INVALID_BUDGET_RANGE`).
- **Luồng Saga bắt buộc giữ vững (`POST /api/v1/matching/sessions`)**:
  1. Tạo phiên trạng thái `PENDING`.
  2. Nếu `useCoinBoost = true`, gọi `SVC-5 (billing-service)` (`POST /api/v1/wallet/deduct`) trừ `10 Coin`.
  3. Gọi `SVC-1 (user-service)` lấy hồ sơ người nhận và gọi `SVC-2 (catalog-service)` lấy ứng viên sản phẩm để chấm điểm.
  4. **Hoàn tác khi lỗi (Compensation)**: Nếu bước 3 gặp lỗi hạ tầng/timeout, bắt buộc gọi ngược `SVC-5` (`POST /api/v1/wallet/refund`) để hoàn trả lại `10 Coin` và cập nhật trạng thái phiên thành `FAILED_COMPENSATED`.
