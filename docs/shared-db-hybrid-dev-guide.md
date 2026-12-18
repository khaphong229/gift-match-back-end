# Hướng Dẫn Dùng Chung 5 Database Thật Trên Server (Option A — Hybrid Local Gateway)

Tài liệu dành cho 5 thành viên nhóm **GiftMatch** (**Tú, Phong, Minh, Hòa, Phúc**) để toàn bộ nhóm **code local nhưng đọc/ghi chung 1 cụm dữ liệu thật trên VPS Server (`giftmatch.io.vn`)**, **không chia sẻ mật khẩu quản trị VPS**, không dùng mock data và đưa thẳng lên thuyết trình.

---

## 1. Kiến trúc bảo mật & kết nối Server dùng chung

- **Domain Web / Gateway**: `https://giftmatch.io.vn` · `https://gateway.giftmatch.io.vn/api/v1`
- **SSH Tunnel-Only User**: `gmtunnel@103.72.97.84` (cổng `24700`) — dùng **1 mật khẩu Tunnel nhóm riêng** (khác hoàn toàn pass quản trị VPS), bị khóa cứng `/usr/sbin/nologin`, `PermitTTY no`, `ForceCommand /usr/sbin/nologin`, `PermitOpen` chỉ cho chuyển tiếp đúng các cổng nội bộ (`5432, 8085, 3001..3005, 5672, 15672`). Không ai mở được dòng lệnh Linux trên VPS!
- **PostgreSQL 17 (5 DB trên Server)**: `user_db`, `catalog_db`, `matching_db`, `reminder_db`, `billing_db` — cả nhóm dùng tài khoản giới hạn quyền **`gm_dev`** (chỉ `SELECT/INSERT/UPDATE/DELETE`, không có quyền superuser `postgres` hay `DROP`/`TRUNCATE`).
- **Adminer xem 5 DB trực quan (qua SSH Tunnel)**: `http://localhost:8085`

---

## 2. Thiết lập 1 lần duy nhất (Chỉ Chủ VPS / Trưởng nhóm thực hiện)

```bash
# 1) Tạo user khóa cứng `gmtunnel` (đặt mật khẩu Tunnel riêng cho nhóm) + user DB `gm_dev` + in sẵn thông tin gửi nhóm
npm run tunnel:admin:setup
# Hoặc tự chọn mật khẩu Tunnel dễ nhớ cho nhóm:
npm run tunnel:admin:setup -- --pass "GiftMatch2026!"

# 2) Xem lại Mật khẩu Tunnel nhóm & đoạn .env an toàn bất cứ lúc nào
npm run tunnel:admin:team-env

# 3) Sau khi bảo vệ môn xong: khóa sạch quyền tunnel nhóm bằng 1 lệnh (không cần đổi pass VPS)
npm run tunnel:admin:disable
```

---

## 3. Ba chế độ làm việc hàng ngày cho 5 thành viên

### Chế độ 1 — Chỉ code giao diện Frontend (`gift-match-web` / `gift-match-mobile-app`)
Không cần bật Docker, không cần bật Backend hay SSH Tunnel!
Chỉ cần đặt trong `gift-match-web/.env.local`:
```env
NEXT_PUBLIC_API_GATEWAY_URL=https://gateway.giftmatch.io.vn/api/v1
```
Chạy `npm run dev` trên Web ➔ mọi API chảy thẳng vào DB thật trên Server.

---

### Chế độ 2 — Đang sửa code Backend của 1 Service ở máy cá nhân (Phổ biến nhất)
**Cài đặt 1 lần đầu (30 giây):** Dán đoạn `.env` chung (`SSH_TUNNEL_USER=gmtunnel`, `DATABASE_USERNAME=gm_dev`, `DATABASE_PASSWORD=...`, `AUTH_JWT_SECRET=...`) do Trưởng nhóm gửi vào cuối file `gift-match-back-end/.env`.

**Chạy hằng ngày — Mở 3 terminal trong `gift-match-back-end`:**

| Thành viên | Service đang sửa | Terminal 1 *(nhập Mật khẩu Tunnel nhóm)* | Terminal 2 *(Gateway local)* | Terminal 3 *(Code mới của bạn)* |
| :--- | :--- | :--- | :--- | :--- |
| **Tú** | `user-service` (`:3001`) | `npm run tunnel:user` | `npm run start:gateway:dev` | `npm run start:user:dev` |
| **Phong** | `catalog-service` (`:3002`) | `npm run tunnel:catalog` | `npm run start:gateway:dev` | `npm run start:catalog:dev` |
| **Minh** | `matching-service` (`:3003`) | `npm run tunnel:matching` | `npm run start:gateway:dev` | `npm run start:matching:dev` |
| **Hòa** | `reminder-service` (`:3004`) | `npm run tunnel:reminder` | `npm run start:gateway:dev` | `npm run start:reminder:dev` |
| **Phúc** | `billing-service` (`:3005`) | `npm run tunnel:billing` | `npm run start:gateway:dev` | `npm run start:billing:dev` |

- Trỏ Web local (`gift-match-web/.env.local`) về `NEXT_PUBLIC_API_GATEWAY_URL=http://localhost:8080/api/v1`.
- Nếu kẹt cổng `5432` do Docker Postgres local đang bật, tắt trước bằng `docker compose stop postgres adminer`.

---

### Chế độ 3 — Sửa cùng lúc 2 Service gọi chéo nhau
```bash
node scripts/ssh-tunnel.mjs all --exclude=3002,3003
```
Sau đó chạy `start:gateway:dev` cùng 2 service bạn đang sửa ở máy cá nhân.

---

## 4. Quy tắc bảo vệ dữ liệu thật & Backup dự phòng (Lưu Server / USB trước giờ thuyết trình)

1. **Tài khoản Golden Demo không được xóa**:
   - `admin@giftmatch.vn` / `secret123` (Quản trị viên)
   - `tu.user@giftmatch.vn` / `secret123` (Tài khoản người dùng chuẩn demo)
   - Khi test xóa dữ liệu / khóa tài khoản / spam OTP, tự đăng ký tài khoản riêng dạng `test.<ten>@...`.
2. **Backup & Restore 5 DB chỉ bằng 1 lệnh (Dành cho Chủ VPS trước giờ bảo vệ)**:
   ```bash
   npm run db:backup
   npm run db:restore -- --in backups/giftmatch-5db-latest.json
   ```
