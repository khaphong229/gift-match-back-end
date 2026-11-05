# SVC-2: Catalog & Discovery Service Context (`apps/catalog-service`)

Kế thừa quy tắc gốc tại [`../../CLAUDE.md`](../../CLAUDE.md) và hướng dẫn tại [`../../docs/services-guide.md`](../../docs/services-guide.md).

## Vai trò & Phạm vi dữ liệu
- **Phụ trách**: **Phong** (`M03 Catalog sản phẩm, Tag, Ý nghĩa món quà, Affiliate` + `M07 Trang chủ Daily Discovery`).
- **Cổng mặc định**: `3002` (`CATALOG_SERVICE_PORT`) — **Database riêng**: `catalog_db`.
- **Các bảng thuộc quyền sở hữu của `catalog_db`**: `product`, `tag`, `gift_meaning`, `product_tag`, `product_meaning`, `affiliate_click`, `discovery_collection`, `discovery_collection_item`.
- **File chính**: `src/catalog.controller.ts`, `src/catalog.module.ts`, `src/main.ts`.

## Quy tắc nghiệp vụ & Giao tiếp liên Service
- **Rule 4xx bắt buộc**:
  - Thêm/import sản phẩm trùng mã `sku` -> trả lỗi `409 Conflict` (`DUPLICATE_SKU`).
  - Giá bán sản phẩm `price <= 0` -> trả lỗi `422 Unprocessable Entity` (`INVALID_PRODUCT_PRICE`).
- **API nội bộ phục vụ liên service**: Giữ ổn định hợp đồng `POST /api/v1/internal/products/candidates` (bao gồm cả 2 tham số `simulateDelayMs` và `simulateFail` dùng để demo kịch bản lỗi môn học cho `SVC-3` và `SVC-4`).
- **MUST NOT**: Không truy vấn trực tiếp bảng `user` hay `recipient` của `SVC-1`.
