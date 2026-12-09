export interface ReminderEmailParams {
  recipientName: string;
  eventTitle: string;
  daysLeft: number;
  eventDate: string;
  suggestedProducts?: Array<{ id: number; name: string; price: number }>;
  actionUrl?: string;
}

export function generateReminderEmailHtml(params: ReminderEmailParams): string {
  const formatVnd = (amount: number) =>
    new Intl.NumberFormat('vi-VN').format(amount);

  const productCardsHtml =
    params.suggestedProducts && params.suggestedProducts.length > 0
      ? params.suggestedProducts
          .map(
            (p) => `
      <div style="background:#ffffff; border:1px solid #E2E8F0; border-radius:12px; padding:16px; margin-bottom:12px; display:flex; align-items:center; justify-content:space-between; box-shadow:0 1px 3px rgba(0,0,0,0.04);">
        <div>
          <div style="font-weight:600; color:#1E293B; font-size:15px; margin-bottom:4px;">${p.name}</div>
          <div style="color:#D95D4C; font-weight:700; font-size:14px;">${formatVnd(p.price)} đ</div>
        </div>
        <a href="${params.actionUrl || 'https://giftmatch.vn/trang-chu'}" style="background:#EF6B5B; color:#ffffff; padding:8px 16px; border-radius:8px; text-decoration:none; font-size:13px; font-weight:600; display:inline-block;">Chọn quà</a>
      </div>
    `,
          )
          .join('')
      : `
      <div style="padding:16px; background:#F8FAFC; border-radius:10px; border:1px dashed #CBD5E1; color:#64748B; font-size:14px; text-align:center;">
        Danh mục quà đang cập nhật. Trợ lý GiGi sẵn sàng hỗ trợ bạn tìm kiếm món quà phù hợp nhất!
      </div>
    `;

  return `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Nhắc nhở ngày đặc biệt - GiftMatch</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #F8FAFC; margin: 0; padding: 24px 12px; color: #334155;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 16px; overflow: hidden; border: 1px solid #E2E8F0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
    
    <!-- Header -->
    <div style="background-color: #EF6B5B; background-image: linear-gradient(135deg, #EF6B5B 0%, #D95D4C 100%); padding: 32px 24px; text-align: center; color: #ffffff;">
      <div style="display: inline-block; background: rgba(255,255,255,0.2); padding: 4px 14px; border-radius: 20px; font-size: 12px; font-weight: 700; margin-bottom: 12px; letter-spacing: 0.5px; text-transform: uppercase;">
        GIFTMATCH · NHẮC LỊCH THÔNG MINH
      </div>
      <h1 style="margin: 0; font-size: 22px; font-weight: 800; line-height: 1.3;">
        Còn ${params.daysLeft} ngày nữa đến ${params.eventTitle}!
      </h1>
      <p style="margin: 8px 0 0 0; opacity: 0.9; font-size: 14px;">
        Người nhận: <strong>${params.recipientName}</strong> · Ngày diễn ra: <strong>${params.eventDate}</strong>
      </p>
    </div>

    <!-- Body -->
    <div style="padding: 24px;">
      <p style="font-size: 15px; line-height: 1.6; color: #475569; margin-top: 0;">
        Xin chào bạn, trợ lý quà tặng thông minh <strong>GiGi</strong> gửi lời nhắc để bạn có đủ thời gian chuẩn bị món quà chu đáo và trọn vẹn cảm xúc nhất dành cho <strong>${params.recipientName}</strong>.
      </p>

      <div style="margin: 24px 0;">
        <h3 style="font-size: 16px; font-weight: 700; color: #0F172A; margin: 0 0 14px 0; display:flex; align-items:center; gap:6px;">
          🎁 Gợi ý quà tặng chuẩn gu từ GiGi:
        </h3>
        ${productCardsHtml}
      </div>

      <!-- Call to Action -->
      <div style="text-align: center; margin: 32px 0 16px 0;">
        <a href="${params.actionUrl || 'https://giftmatch.vn/trang-chu'}" style="background: #EF6B5B; color: #ffffff; padding: 14px 28px; border-radius: 10px; font-weight: 700; text-decoration: none; display: inline-block; font-size: 15px; box-shadow: 0 4px 12px rgba(239, 107, 91, 0.3);">
          Xem gợi ý & Chọn quà ngay →
        </a>
      </div>
    </div>

    <!-- Footer -->
    <div style="background: #F1F5F9; padding: 16px 24px; text-align: center; font-size: 12px; color: #94A3B8; border-top: 1px solid #E2E8F0; line-height: 1.5;">
      Email tự động được gửi từ hệ thống GiftMatch theo cấu hình nhắc lịch của bạn.<br/>
      Bạn có thể tùy chỉnh mốc nhắc 7/3/1 ngày hoặc kênh nhận thông báo trong <a href="https://giftmatch.vn/cai-dat-thong-bao" style="color: #D95D4C; text-decoration: underline;">Cài đặt thông báo</a>.
    </div>

  </div>
</body>
</html>
  `;
}
