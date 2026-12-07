# Hướng Dẫn Dùng Chung 5 Database Thật Trên Server (Option A — Hybrid Local Gateway)

Tài liệu dành cho 5 thành viên nhóm **GiftMatch** (**Tú, Phong, Minh, Hòa, Phúc**) để toàn bộ nhóm **code local nhưng đọc/ghi chung 1 cụm dữ liệu thật trên VPS Server (`giftmatch.io.vn`)**, không dùng mock data và đưa thẳng lên thuyết trình mà không cần chuyển DB.

---

## 1. Thông tin kết nối Server dùng chung

- **Domain Web / Gateway**: `https://giftmatch.io.vn` · `https://gateway.giftmatch.io.vn/api/v1`
- **SSH Server**: `ssh -p 24700 vantu@103.72.97.84`
- **PostgreSQL 17 (5 DB trên Server)**: `user_db`, `catalog_db`, `matching_db`, `reminder_db`, `billing_db`
- **Adminer xem 5 DB trực quan (qua SSH Tunnel)**: `http://localhost:8085`

> **Lưu ý bảo mật:** Không mở cổng `5432` hay `3001..3005` công khai ra Internet. Toàn bộ thành viên nối an toàn thông qua **Smart SSH Tunnel** (1 lệnh npm duy nhất).

---

## 2. Khởi tạo 1 lần duy nhất trên VPS Server (Nạp 100% dữ liệu thật)

Khi triển khai hoặc làm mới bộ dữ liệu thật trên VPS (`103.72.97.84`):

1. Đồng bộ tự động `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `AUTH_JWT_SECRET` từ VPS về file `.env` trên máy bạn chỉ bằng 1 lệnh (không lo gõ nhầm):
   ```bash
   npm run db:sync-env
   ```
2. Mở terminal 1 chạy đường hầm tới DB Server:
   ```bash
   npm run tunnel:db
   ```
3. Mở terminal 2 chạy lệnh khởi tạo trọn bộ 5 DB + Migrations + **630 sản phẩm thật** (`450` Shopee + `180` Lazada) + **77 ngân hàng VietQR thật** + xóa sạch 5 sản phẩm fake `GM-*`:
   ```bash
   npm run db:bootstrap
   ```
4. Kiểm tra lại số lượng bản ghi thật trên cả 5 DB:
   ```bash
   npm run db:verify
   ```

---

## 3. Ba chế độ làm việc hàng ngày cho 5 thành viên

### Chế độ 1 — Chỉ code giao diện Frontend (`gift-match-web` / `gift-match-mobile-app`)
Không cần bật Docker, không cần bật Backend hay SSH Tunnel ở máy cá nhân!
Chỉ cần đặt trong `gift-match-web/.env.local`:
```env
NEXT_PUBLIC_API_GATEWAY_URL=https://gateway.giftmatch.io.vn/api/v1
```
Chạy `npm run dev` trên Web ➔ mọi dữ liệu đăng nhập, người nhận, sản phẩm, gợi ý quà AI, lịch nhắc hẹn, ví xu đều chảy thẳng vào DB thật trên Server.

---

### Chế độ 2 — Đang sửa code Backend của 1 Service ở máy cá nhân (Phổ biến nhất)
Lần đầu tiên trên máy mới, chạy **1 lệnh duy nhất** `npm run db:sync-env` để tự động đồng bộ `DATABASE_USERNAME`, `DATABASE_PASSWORD`, `AUTH_JWT_SECRET`... từ VPS về `.env` local (vẫn giữ nguyên `DATABASE_HOST=localhost` và các `*_SERVICE_URL=http://localhost:300x`).

Mở **3 terminal** trong `gift-match-back-end`:

| Thành viên | Service đang sửa | Terminal 1 (Mở SSH Tunnel) | Terminal 2 (Gateway local) | Terminal 3 (Code mới của bạn) |
| :--- | :--- | :--- | :--- | :--- |
| **Tú** | `user-service` (`:3001`) | `npm run tunnel:user` | `npm run start:gateway:dev` | `npm run start:user:dev` |
| **Phong** | `catalog-service` (`:3002`) | `npm run tunnel:catalog` | `npm run start:gateway:dev` | `npm run start:catalog:dev` |
| **Minh** | `matching-service` (`:3003`) | `npm run tunnel:matching` | `npm run start:gateway:dev` | `npm run start:matching:dev` |
| **Hòa** | `reminder-service` (`:3004`) | `npm run tunnel:reminder` | `npm run start:gateway:dev` | `npm run start:reminder:dev` |
| **Phúc** | `billing-service` (`:3005`) | `npm run tunnel:billing` | `npm run start:gateway:dev` | `npm run start:billing:dev` |

- Trỏ Web local (`gift-match-web/.env.local`) về `NEXT_PUBLIC_API_GATEWAY_URL=http://localhost:8080/api/v1`.
- Mọi request thuộc service bạn đang sửa sẽ chạy **code mới nhất trên máy bạn** (đặt breakpoint debug thoải mái) và ghi vào **DB thật trên Server**; 4 service còn lại tự chuyển tiếp lên container thật trên Server!
- **Lưu ý**: Nếu máy bạn đang bật Docker Postgres local chiếm cổng `5432`, tắt nó trước khi mở tunnel bằng:
  ```bash
  docker compose stop postgres adminer
  ```

---

### Chế độ 3 — Sửa cùng lúc 2 Service gọi chéo nhau (VD: Phong sửa `catalog` và muốn test `matching` gọi sang code `catalog` mới)
Chỉ cần chừa trống cả 2 cổng khi mở tunnel:
```bash
node scripts/ssh-tunnel.mjs all --exclude=3002,3003
```
Sau đó chạy `start:gateway:dev`, `start:catalog:dev` và `start:matching:dev` ở máy bạn. 3 service còn lại + 5 DB vẫn dùng trên Server, không ảnh hưởng 4 bạn khác!

---

## 4. Quy tắc bảo vệ dữ liệu thật & Backup dự phòng (Lưu Server / USB trước giờ thuyết trình)

1. **Tài khoản Golden Demo không được xóa**:
   - `admin@giftmatch.vn` (Quản trị viên)
   - `tu.user@giftmatch.vn` (Tài khoản người dùng chuẩn demo)
   - Khi test các tình huống xóa dữ liệu / khóa tài khoản / spam OTP, mỗi thành viên tự đăng ký tài khoản riêng dạng `test.<ten>@...`.
2. **Nạp thêm sản phẩm thật từ Tiki / TikTok Shop / Lazada**:
   - Do Tiki và TikTok Shop áp dụng WAF/anti-bot đối với crawler tự động, nếu muốn bổ sung thêm sản phẩm thật của Tiki / TikTok Shop, Admin xuất file `.csv` thật rồi nạp 2 bước an toàn (`dryRun` ➔ `Commit`) trực tiếp tại `/admin/products` ➔ tab **Import CSV** (đã hỗ trợ đủ `SHOPEE`, `LAZADA`, `TIKI`, `TIKTOK`).
   - Để crawl mới lại dữ liệu Lazada + 77 ngân hàng VietQR thật: chạy `npm run db:crawl`.
3. **Backup & Restore 5 DB chỉ bằng 1 lệnh (Phòng sự cố mạng hội trường hoặc lỡ tay xóa nhầm)**:
   ```bash
   # Xuất trọn bộ 5 DB ra file backups/giftmatch-5db-latest.json (copy ra USB / máy thuyết trình dự phòng)
   npm run db:backup

   # Khôi phục lại y nguyên toàn bộ 5 DB lên Server hoặc Docker local trong vài giây
   npm run db:restore -- --in backups/giftmatch-5db-latest.json
   ```
