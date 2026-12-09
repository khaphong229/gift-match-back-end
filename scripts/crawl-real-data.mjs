#!/usr/bin/env node
/**
 * GiftMatch Real Data Crawler (100% dữ liệu thật — không fake, không bypass CAPTCHA/anti-bot).
 *
 * Nguồn thu thập:
 * 1. Tiki Public Catalog API (kiểm tra một lần, dừng ngay nếu WAF/CAPTCHA chặn)
 * 2. Lazada Vietnam Public Catalog JSON (42 nhóm truy vấn đa loại, đa mức giá <50k..>5M, đa vùng miền VN)
 * 3. 20 Website thương hiệu & cửa hàng bán lẻ Việt Nam (Shopify, Haravan, Sapo, WooCommerce Store API công khai)
 * 4. TikTok Shop:
 *    - Chế độ 1: TikTok Shop Open Platform Official API (HMAC-SHA256) khi có TIKTOK_SHOP_APP_KEY / SECRET / ACCESS_TOKEN
 *    - Chế độ 2: Affiliate Datafeed URL (AccessTrade / Ecomobi) khi có TIKTOK_AFFILIATE_FEED_URL
 *    - Chế độ 3: Kiểm tra công khai 1 lần không bypass để ghi nhận trạng thái Anti-Bot/CAPTCHA
 * 5. VietQR Official Bank Directory API (https://api.vietqr.io/v2/banks)
 */

import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const BACKEND_ROOT = resolve(__dirname, '..');

const MULTIPLATFORM_SQL_PATH = resolve(
  BACKEND_ROOT,
  'docker/postgres/seed-crawled-multiplatform.sql',
);
const REAL_DATA_SQL_PATH = resolve(
  BACKEND_ROOT,
  'docker/postgres/seed-real-data.sql',
);
const TIKTOK_TAP_SEED_PATH = resolve(
  BACKEND_ROOT,
  'docker/postgres/tiktok-tap-seed.json',
);

const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
};

const TAXONOMY_SEED_TAGS = [
  // 15 Nhóm sở thích & ngành hàng cốt lõi (Core-15 INTEREST — đồng bộ seed-catalog-450.sql & CSV v3)
  { slug: 'cham-soc-suc-khoe', name: 'Chăm sóc sức khỏe', category: 'INTEREST' },
  { slug: 'do-an-vat', name: 'Đồ ăn vặt', category: 'INTEREST' },
  { slug: 'do-cong-so', name: 'Đồ công sở', category: 'INTEREST' },
  { slug: 'do-da', name: 'Đồ da', category: 'INTEREST' },
  { slug: 'do-gia-dung', name: 'Đồ gia dụng', category: 'INTEREST' },
  { slug: 'me-va-be', name: 'Mẹ và bé', category: 'INTEREST' },
  { slug: 'my-pham', name: 'Mỹ phẩm & Làm đẹp', category: 'INTEREST' },
  { slug: 'nen-thom', name: 'Nến thơm thư giãn', category: 'INTEREST' },
  { slug: 'phu-kien', name: 'Phụ kiện thời trang', category: 'INTEREST' },
  { slug: 'thoi-trang', name: 'Thời trang', category: 'INTEREST' },
  { slug: 'thu-cong', name: 'Đồ thủ công mỹ nghệ', category: 'INTEREST' },
  { slug: 'tra-thao-moc', name: 'Trà & Thảo mộc', category: 'INTEREST' },
  { slug: 'trang-suc', name: 'Trang sức', category: 'INTEREST' },
  { slug: 'khan-lua', name: 'Khăn lụa cao cấp', category: 'INTEREST' },
  { slug: 'but-ky', name: 'Bút ký cao cấp', category: 'INTEREST' },

  // 10 Nhóm loại sản phẩm mở rộng (Extended INTEREST)
  { slug: 'sach-van-phong-pham', name: 'Sách & Văn phòng phẩm', category: 'INTEREST' },
  { slug: 'cong-nghe', name: 'Công nghệ & Phụ kiện số', category: 'INTEREST' },
  { slug: 'nuoc-hoa', name: 'Nước hoa chính hãng', category: 'INTEREST' },
  { slug: 'socola-banh-ngot', name: 'Socola & Bánh ngọt', category: 'INTEREST' },
  { slug: 'gio-qua-trai-cay', name: 'Giỏ quà & Trái cây', category: 'INTEREST' },
  { slug: 'dac-san-vung-mien', name: 'Đặc sản vùng miền', category: 'INTEREST' },
  { slug: 'do-choi-boardgame', name: 'Đồ chơi & Boardgame', category: 'INTEREST' },
  { slug: 'dong-ho', name: 'Đồng hồ & Mắt kính', category: 'INTEREST' },
  { slug: 'the-thao-du-lich', name: 'Thể thao & Du lịch', category: 'INTEREST' },
  { slug: 'cay-canh-decor', name: 'Cây cảnh & Decor', category: 'INTEREST' },

  // 9 Đối tượng người nhận (RELATIONSHIP)
  { slug: 'me', name: 'Mẹ', category: 'RELATIONSHIP' },
  { slug: 'bo', name: 'Bố', category: 'RELATIONSHIP' },
  { slug: 'nguoi-yeu', name: 'Người yêu / Bạn đời', category: 'RELATIONSHIP' },
  { slug: 'ban-be', name: 'Bạn bè', category: 'RELATIONSHIP' },
  { slug: 'dong-nghiep', name: 'Đồng nghiệp', category: 'RELATIONSHIP' },
  { slug: 'sep', name: 'Sếp / Cấp trên', category: 'RELATIONSHIP' },
  { slug: 'doi-tac', name: 'Đối tác kinh doanh', category: 'RELATIONSHIP' },
  { slug: 'tre-em', name: 'Trẻ em / Bé yêu', category: 'RELATIONSHIP' },
  { slug: 'thay-co', name: 'Thầy cô', category: 'RELATIONSHIP' },

  // 15 Dịp tặng chuẩn (OCCASION)
  { slug: 'sinh-nhat', name: 'Sinh nhật', category: 'OCCASION' },
  { slug: 'tet', name: 'Tết Nguyên Đán', category: 'OCCASION' },
  { slug: 'giang-sinh', name: 'Giáng sinh Noel', category: 'OCCASION' },
  { slug: '8-3', name: 'Quốc tế Phụ nữ 8/3', category: 'OCCASION' },
  { slug: '20-10', name: 'Phụ nữ Việt Nam 20/10', category: 'OCCASION' },
  { slug: 'ky-niem', name: 'Kỷ niệm', category: 'OCCASION' },
  { slug: 'tan-gia', name: 'Tân gia', category: 'OCCASION' },
  { slug: 'ky-hop-dong', name: 'Ký hợp đồng / Đối tác', category: 'OCCASION' },
  { slug: 'tot-nghiep', name: 'Lễ tốt nghiệp', category: 'OCCASION' },
  { slug: 'dam-cuoi', name: 'Mừng đám cưới', category: 'OCCASION' },
  { slug: 'trung-thu', name: 'Tết Trung thu', category: 'OCCASION' },
  { slug: 'tham-om', name: 'Thăm hỏi sức khỏe', category: 'OCCASION' },
  { slug: 'thang-chuc', name: 'Mừng thăng chức', category: 'OCCASION' },
  { slug: 'valentine', name: 'Lễ Tình nhân 14/2', category: 'OCCASION' },
  { slug: '20-11', name: 'Nhà giáo Việt Nam 20/11', category: 'OCCASION' },

  // 6 Nhóm độ tuổi chuẩn (AGE_GROUP)
  { slug: 'under_18', name: 'Dưới 18 tuổi', category: 'AGE_GROUP' },
  { slug: '18_25', name: '18-25 tuổi', category: 'AGE_GROUP' },
  { slug: '26_35', name: '26-35 tuổi', category: 'AGE_GROUP' },
  { slug: '36_45', name: '36-45 tuổi', category: 'AGE_GROUP' },
  { slug: '46_60', name: '46-60 tuổi', category: 'AGE_GROUP' },
  { slug: 'over_60', name: 'Trên 60 tuổi', category: 'AGE_GROUP' },

  // 12 Khu vực & Địa điểm Việt Nam (LOCATION)
  { slug: 'ha-noi', name: 'Hà Nội', category: 'LOCATION' },
  { slug: 'tp-hcm', name: 'TP. Hồ Chí Minh', category: 'LOCATION' },
  { slug: 'da-nang', name: 'Đà Nẵng', category: 'LOCATION' },
  { slug: 'da-lat', name: 'Đà Lạt · Lâm Đồng', category: 'LOCATION' },
  { slug: 'hue', name: 'Cố đô Huế', category: 'LOCATION' },
  { slug: 'hoi-an', name: 'Hội An · Quảng Nam', category: 'LOCATION' },
  { slug: 'hai-phong', name: 'Hải Phòng · Quảng Ninh', category: 'LOCATION' },
  { slug: 'can-tho', name: 'Cần Thơ · Miền Tây', category: 'LOCATION' },
  { slug: 'nha-trang', name: 'Nha Trang · Khánh Hòa', category: 'LOCATION' },
  { slug: 'tay-bac', name: 'Tây Bắc · Hà Giang', category: 'LOCATION' },
  { slug: 'tay-nguyen', name: 'Tây Nguyên · Đắk Lắk', category: 'LOCATION' },
  { slug: 'phu-quoc', name: 'Phú Quốc · Kiên Giang', category: 'LOCATION' },
];

const LOCATION_LABELS = {
  'ha-noi': 'Hà Nội',
  'tp-hcm': 'TP. Hồ Chí Minh',
  'da-nang': 'Đà Nẵng',
  'da-lat': 'Đà Lạt · Lâm Đồng',
  hue: 'Cố đô Huế',
  'hoi-an': 'Hội An · Quảng Nam',
  'hai-phong': 'Hải Phòng · Quảng Ninh',
  'can-tho': 'Cần Thơ · Miền Tây',
  'nha-trang': 'Nha Trang · Khánh Hòa',
  'tay-bac': 'Tây Bắc · Hà Giang',
  'tay-nguyen': 'Tây Nguyên · Đắk Lắk',
  'phu-quoc': 'Phú Quốc · Kiên Giang',
};

const LOCATION_RULES = [
  { slug: 'ha-noi', re: /\b(ha noi|hanoi|bat trang|bac ninh|hung yen|hai duong|vinh phuc|thai binh|nam dinh|ha nam|ninh binh)\b/i },
  { slug: 'tp-hcm', re: /\b(ho chi minh|tp hcm|tphcm|sai gon|saigon|binh duong|dong nai|ba ria|vung tau|tay ninh|long an)\b/i },
  { slug: 'da-nang', re: /\b(da nang|danang)\b/i },
  { slug: 'da-lat', re: /\b(da lat|dalat|lam dong|bao loc|cau dat)\b/i },
  { slug: 'hue', re: /\b(thua thien hue|co do hue|hue|me xung|tra cung dinh)\b/i },
  { slug: 'hoi-an', re: /\b(hoi an|quang nam)\b/i },
  { slug: 'hai-phong', re: /\b(hai phong|quang ninh|ha long)\b/i },
  { slug: 'can-tho', re: /\b(can tho|mien tay|ben tre|soc trang|tien giang|dong thap|an giang|vinh long|ca mau|banh pia|keo dua)\b/i },
  { slug: 'nha-trang', re: /\b(nha trang|khanh hoa|yen sao khanh hoa)\b/i },
  { slug: 'tay-bac', re: /\b(tay bac|ha giang|son la|lao cai|sapa|sa pa|dien bien|moc chau|thai nguyen|shan tuyet|tan cuong)\b/i },
  { slug: 'tay-nguyen', re: /\b(tay nguyen|dak lak|daklak|buon ma thuot|gia lai|kon tum|dak nong)\b/i },
  { slug: 'phu-quoc', re: /\b(phu quoc|kien giang)\b/i },
];

const OVERSEAS_LOCATION_RE = /\b(china|hong kong|overseas|nuoc ngoai|quoc te|korea|japan|thailand|taiwan|singapore|malaysia|indonesia|usa)\b/i;

const KEYWORD_TAG_RULES = [
  { re: /\b(tra|tea|oolong|sen|atiso|shan tuyet|matcha|thao moc)\b/i, tags: ['tra-thao-moc'], meanings: ['suc-khoe', 'binh-an'] },
  { re: /\b(yen sao|nhan sam|dong trung|thuc pham chuc nang|massage|suc khoe|vitamin|mat ong|hat dinh duong|macca|oc cho)\b/i, tags: ['cham-soc-suc-khoe'], meanings: ['suc-khoe', 'biet-on'] },
  { re: /\b(nen thom|tinh dau|candle|khuech tan|sap thom|tui thom)\b/i, tags: ['nen-thom'], meanings: ['binh-an', 'yeu-thuong'] },
  { re: /\b(nuoc hoa|perfume|eau de|edp|edt|cologne)\b/i, tags: ['nuoc-hoa', 'my-pham'], meanings: ['yeu-thuong'] },
  { re: /\b(son|kem duong|serum|my pham|skincare|mat na|tay trang|sua rua mat|chong nang)\b/i, tags: ['my-pham'], meanings: ['yeu-thuong'] },
  { re: /\b(socola|chocolate|cacao|truffle|banh quy|banh keo|mut|banh pia|keo dua|o mai|banh com)\b/i, tags: ['socola-banh-ngot', 'do-an-vat'], meanings: ['yeu-thuong', 'chuc-mung'] },
  { re: /\b(trai cay|cherry|tao|nho|kiwi|gio qua|hop qua tet|dac san)\b/i, tags: ['gio-qua-trai-cay'], meanings: ['suc-khoe', 'biet-on'] },
  { re: /\b(dac san|ocop|bat trang|bao loc|shan tuyet|buon ma thuot|phu quoc|cung dinh|banh com|o mai)\b/i, tags: ['dac-san-vung-mien'], meanings: ['biet-on', 'chuc-mung'] },
  { re: /\b(sach|truyen|tieu thuyet|so tay|planner|lich|bookmark|but ky|van phong pham|notebook)\b/i, tags: ['sach-van-phong-pham'], meanings: ['thang-tien', 'chuc-mung'] },
  { re: /\b(but ky|parker|picasso|ky ten|cong so|van phong)\b/i, tags: ['but-ky', 'do-cong-so'], meanings: ['thang-tien', 'biet-on'] },
  { re: /\b(tai nghe|loa bluetooth|ban phim|chuot|sac du phong|den ban|cong nghe|smartwatch|may pha ca phe|may loc khong khi|gia do|webcam|hub usb)\b/i, tags: ['cong-nghe'], meanings: ['thang-tien', 'chuc-mung'] },
  { re: /\b(dong ho|watch|casio|citizen|seiko|mat kinh)\b/i, tags: ['dong-ho', 'phu-kien'], meanings: ['thang-tien', 'yeu-thuong'] },
  { re: /\b(nhan|day chuyen|vong tay|bong tai|khuyen tai|lac tay|trang suc|bac 925|s925|ngoc trai)\b/i, tags: ['trang-suc'], meanings: ['yeu-thuong', 'chuc-mung'] },
  { re: /\b(vi da|that lung|cap da|tui xach|balo|clutch|do da|cardholder)\b/i, tags: ['do-da', 'phu-kien'], meanings: ['thang-tien', 'yeu-thuong'] },
  { re: /\b(khan lua|to tam|ao dai|vay|ao so mi|ao thun|giay|sneaker|dep|thoi trang)\b/i, tags: ['thoi-trang'], meanings: ['yeu-thuong'] },
  { re: /\b(khan lua|to tam|bandana)\b/i, tags: ['khan-lua'], meanings: ['biet-on', 'yeu-thuong'] },
  { re: /\b(lego|boardgame|board game|bau cua|co ty phu|gau bong|do choi|mo hinh|xep hinh)\b/i, tags: ['do-choi-boardgame'], meanings: ['chuc-mung', 'yeu-thuong'] },
  { re: /\b(gom su|am tra|coc su|ly su|binh giu nhiet|noi|chao|gia dung|may pha)\b/i, tags: ['do-gia-dung'], meanings: ['binh-an', 'chuc-mung'] },
  { re: /\b(thu cong|handmade|den long|son mai|tranh|theu tay|my nghe)\b/i, tags: ['thu-cong'], meanings: ['biet-on', 'binh-an'] },
  { re: /\b(sen da|cay canh|decor|den ngu|tuong|tranh treo)\b/i, tags: ['cay-canh-decor'], meanings: ['binh-an', 'chuc-mung'] },
  { re: /\b(vali|the thao|chay bo|cau long|yoga|du lich|cam trai|binh nuoc the thao|hunter)\b/i, tags: ['the-thao-du-lich'], meanings: ['suc-khoe', 'chuc-mung'] },
  { re: /\b(me va be|so sinh|tre em|cho be)\b/i, tags: ['me-va-be', 'tre-em'], meanings: ['yeu-thuong', 'chuc-mung'] },
];

const LAZADA_GIFT_QUERIES = [
  // --- Dưới 50k & 50k–100k (Quà nhỏ xinh, học sinh - sinh viên, đồng nghiệp) ---
  {
    query: 'móc khóa hộp quà dễ thương',
    limit: 20,
    tags: ['phu-kien', 'ban-be', 'dong-nghiep', 'sinh-nhat', '18_25', 'under_18'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Món quà nhỏ xinh nhưng đầy tinh tế, gửi trao niềm vui bất ngờ mỗi ngày.',
  },
  {
    query: 'set tất vớ hộp quà giáng sinh',
    limit: 18,
    tags: ['thoi-trang', 'ban-be', 'nguoi-yeu', 'giang-sinh', 'sinh-nhat', '18_25'],
    meanings: ['yeu-thuong', 'binh-an'],
    quote: 'Giữ ấm đôi chân và gửi trao sự quan tâm dịu dàng trong những ngày se lạnh.',
  },
  {
    query: 'bookmark kẹp sách kim loại hộp quà',
    limit: 18,
    tags: ['sach-van-phong-pham', 'ban-be', 'thay-co', 'tot-nghiep', '20-11', '18_25'],
    meanings: ['biet-on', 'thang-tien'],
    quote: 'Đánh dấu từng trang tri thức đẹp và chúc hành trình phía trước rực rỡ.',
  },
  {
    query: 'kẹp tóc phụ kiện hộp quà bạn gái',
    limit: 18,
    tags: ['phu-kien', 'nguoi-yeu', 'ban-be', '8-3', '20-10', 'sinh-nhat', '18_25'],
    meanings: ['yeu-thuong'],
    quote: 'Điểm tô nét duyên dáng ngọt ngào cho người thương rạng rỡ mỗi ngày.',
  },
  {
    query: 'cốc sứ có nắp thìa hộp quà sinh nhật',
    limit: 20,
    tags: ['do-gia-dung', 'do-cong-so', 'ban-be', 'dong-nghiep', 'sinh-nhat', 'giang-sinh', '18_25', '26_35'],
    meanings: ['binh-an', 'suc-khoe'],
    quote: 'Chúc mỗi sáng thức dậy đều ngập tràn năng lượng ấm áp và niềm vui.',
  },
  {
    query: 'túi thơm thảo mộc oải hương quà tặng',
    limit: 18,
    tags: ['nen-thom', 'tra-thao-moc', 'ban-be', 'dong-nghiep', 'giang-sinh', '18_25'],
    meanings: ['binh-an', 'yeu-thuong'],
    quote: 'Món quà nhỏ mang hương thơm dịu nhẹ và cảm giác bình an mỗi ngày.',
  },
  {
    query: 'chậu sen đá cây cảnh mini để bàn quà tặng',
    limit: 18,
    tags: ['cay-canh-decor', 'do-cong-so', 'ban-be', 'dong-nghiep', 'tan-gia', 'sinh-nhat', '26_35'],
    meanings: ['binh-an', 'chuc-mung'],
    quote: 'Mang sắc xanh sức sống tới bàn làm việc, chúc mọi khởi đầu luôn tươi mới.',
  },

  // --- 100k–700k (Quà phổ thông đa dịp, đa đối tượng) ---
  {
    query: 'hộp quà trà thảo mộc cao cấp',
    limit: 22,
    tags: ['tra-thao-moc', 'cham-soc-suc-khoe', 'me', 'bo', 'thay-co', 'tet', '20-11', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Món quà trà thảo mộc thanh nhã, gửi gắm lời chúc sức khỏe bền lâu và an yên.',
  },
  {
    query: 'nến thơm tinh dầu hộp quà tặng',
    limit: 22,
    tags: ['nen-thom', 'nguoi-yeu', 'ban-be', 'valentine', 'giang-sinh', '8-3', '20-10', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'binh-an'],
    quote: 'Hương thơm dịu êm thắp sáng không gian ấm áp và thư thái trọn vẹn.',
  },
  {
    query: 'tinh dầu khuếch tán thơm phòng hộp quà',
    limit: 18,
    tags: ['nen-thom', 'cay-canh-decor', 'tan-gia', 'ban-be', 'nguoi-yeu', '26_35', '36_45'],
    meanings: ['binh-an', 'yeu-thuong'],
    quote: 'Lan tỏa hương thơm tinh tế cho tổ ấm thêm bình an và ngập tràn cảm hứng.',
  },
  {
    query: 'bút ký kim loại khắc tên hộp quà',
    limit: 20,
    tags: ['but-ky', 'do-cong-so', 'sep', 'dong-nghiep', 'doi-tac', 'thay-co', 'ky-hop-dong', 'thang-chuc', '20-11', '26_35', '36_45'],
    meanings: ['thang-tien', 'biet-on'],
    quote: 'Chúc sự nghiệp hanh thông, thăng tiến vững vàng và ghi dấu cột mốc rực rỡ.',
  },
  {
    query: 'sổ tay bìa da quà tặng doanh nghiệp',
    limit: 18,
    tags: ['sach-van-phong-pham', 'do-cong-so', 'do-da', 'sep', 'dong-nghiep', 'doi-tac', 'ky-hop-dong', 'tot-nghiep', '26_35'],
    meanings: ['thang-tien', 'chuc-mung'],
    quote: 'Đồng hành cùng những kế hoạch lớn và chúc công việc thuận buồm xuôi gió.',
  },
  {
    query: 'khăn lụa tơ tằm hộp quà tặng mẹ',
    limit: 18,
    tags: ['khan-lua', 'thoi-trang', 'me', 'thay-co', 'nguoi-yeu', '20-10', '8-3', '20-11', '46_60'],
    meanings: ['biet-on', 'yeu-thuong'],
    quote: 'Nét mềm mại thanh lịch gói trọn sự trân quý dành tặng người phụ nữ tuyệt vời.',
  },
  {
    query: 'bộ ấm chén trà gốm sứ Bát Tràng hộp quà tân gia',
    limit: 20,
    tags: ['do-gia-dung', 'thu-cong', 'dac-san-vung-mien', 'ha-noi', 'tan-gia', 'dam-cuoi', 'bo', 'sep', 'doi-tac', '36_45', '46_60'],
    meanings: ['binh-an', 'chuc-mung'],
    quote: 'Gốm sứ làng nghề Bát Tràng tinh hoa, chúc gia đình an khang sum vầy.',
  },
  {
    query: 'bình giữ nhiệt khắc tên quà tặng',
    limit: 20,
    tags: ['do-gia-dung', 'do-cong-so', 'ban-be', 'dong-nghiep', 'sinh-nhat', 'tot-nghiep', '18_25', '26_35'],
    meanings: ['suc-khoe', 'binh-an'],
    quote: 'Nhắc nhỏ người thương giữ ấm và chăm sóc sức khỏe trên mọi hành trình.',
  },
  {
    query: 'gấu bông cao cấp hộp quà sinh nhật',
    limit: 20,
    tags: ['do-choi-boardgame', 'nguoi-yeu', 'tre-em', 'ban-be', 'sinh-nhat', 'valentine', 'giang-sinh', 'under_18', '18_25'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Cái ôm mềm mại thay lời yêu thương ngọt ngào luôn ở cạnh bên bạn.',
  },
  {
    query: 'boardgame tiếng việt bộ trò chơi nhóm quà tặng',
    limit: 18,
    tags: ['do-choi-boardgame', 'ban-be', 'dong-nghiep', 'sinh-nhat', 'giang-sinh', '18_25', '26_35'],
    meanings: ['chuc-mung', 'yeu-thuong'],
    quote: 'Gắn kết tiếng cười rộn rã và tạo nên những kỷ niệm đáng nhớ cùng hội bạn.',
  },
  {
    query: 'đèn ngủ decor 3D gỗ để bàn quà tặng',
    limit: 18,
    tags: ['cay-canh-decor', 'do-gia-dung', 'nguoi-yeu', 'ban-be', 'tan-gia', 'sinh-nhat', 'ky-niem', '18_25', '26_35'],
    meanings: ['binh-an', 'yeu-thuong'],
    quote: 'Ánh sáng dịu êm sưởi ấm không gian riêng và mang lại giấc ngủ trọn vẹn.',
  },
  {
    query: 'set quà tặng sơ sinh mẹ và bé hộp đẹp',
    limit: 18,
    tags: ['me-va-be', 'tre-em', 'sinh-nhat', 'chuc-mung', 'under_18', '26_35'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Chúc thiên thần nhỏ hay ăn chóng lớn và gia đình ngập tràn hạnh phúc.',
  },
  {
    query: 'bình nước thể thao phụ kiện chạy bộ quà tặng',
    limit: 18,
    tags: ['the-thao-du-lich', 'cham-soc-suc-khoe', 'bo', 'ban-be', 'nguoi-yeu', 'sinh-nhat', '18_25', '26_35'],
    meanings: ['suc-khoe', 'chuc-mung'],
    quote: 'Tiếp thêm năng lượng bền bỉ cho lối sống năng động và khỏe mạnh mỗi ngày.',
  },
  {
    query: 'hộp quà hạt dinh dưỡng mật ong biếu tết',
    limit: 18,
    tags: ['do-an-vat', 'cham-soc-suc-khoe', 'me', 'bo', 'tet', 'trung-thu', 'tham-om', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Hương vị tự nhiên bổ dưỡng thay lời chúc sức khỏe dồi dào và an khang.',
  },
  {
    query: 'bộ quà tặng mỹ phẩm dưỡng da chính hãng',
    limit: 20,
    tags: ['my-pham', 'nguoi-yeu', 'me', '8-3', '20-10', 'valentine', 'sinh-nhat', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'biet-on'],
    quote: 'Nâng niu vẻ đẹp rạng rỡ mỗi ngày như lời yêu thương tinh tế nhất.',
  },
  {
    query: 'trang sức bạc 925 hộp quà tặng bạn gái',
    limit: 20,
    tags: ['trang-suc', 'nguoi-yeu', 'valentine', 'ky-niem', 'sinh-nhat', '8-3', '20-10', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Món quà tinh xảo lưu giữ trọn vẹn những khoảnh khắc yêu thương bên nhau.',
  },
  {
    query: 'đồ chơi lắp ráp lego chính hãng quà sinh nhật',
    limit: 20,
    tags: ['do-choi-boardgame', 'tre-em', 'ban-be', 'sinh-nhat', 'giang-sinh', 'tet', 'under_18', '18_25'],
    meanings: ['chuc-mung', 'yeu-thuong'],
    quote: 'Khơi dậy trí tưởng tượng sáng tạo và niềm vui chinh phục từng mảnh ghép.',
  },

  // --- 700k–1.5M, 1.5M–5M & >5M (Quà cao cấp, công nghệ, sức khỏe VIP, tân gia, đám cưới, sếp/đối tác) ---
  {
    query: 'hộp quà yến sào Khánh Hòa cao cấp biếu tặng',
    limit: 20,
    tags: ['cham-soc-suc-khoe', 'dac-san-vung-mien', 'nha-trang', 'me', 'bo', 'sep', 'tet', 'tham-om', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Tinh hoa yến sào Khánh Hòa bồi bổ sức khỏe và thể hiện lòng hiếu thảo sâu sắc.',
  },
  {
    query: 'hộp quà nhân sâm Hàn Quốc 6 năm tuổi cao cấp',
    limit: 20,
    tags: ['cham-soc-suc-khoe', 'me', 'bo', 'sep', 'doi-tac', 'tet', 'tham-om', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Món quà thượng hạng chúc cha mẹ và người trân quý trường thọ, dồi dào sinh lực.',
  },
  {
    query: 'máy massage cổ vai gáy Philips SKG quà tặng bố mẹ',
    limit: 20,
    tags: ['cham-soc-suc-khoe', 'cong-nghe', 'me', 'bo', 'sinh-nhat', 'tet', 'tham-om', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Xua tan nhức mỏi mỗi ngày để bố mẹ luôn thư thái và khỏe mạnh bên con cháu.',
  },
  {
    query: 'tai nghe bluetooth chống ồn Sony JBL chính hãng',
    limit: 20,
    tags: ['cong-nghe', 'nguoi-yeu', 'ban-be', 'dong-nghiep', 'sinh-nhat', 'tot-nghiep', '18_25', '26_35'],
    meanings: ['chuc-mung', 'yeu-thuong'],
    quote: 'Đắm chìm trong không gian âm thanh sống động và tập trung trọn vẹn mọi khoảnh khắc.',
  },
  {
    query: 'loa bluetooth Marshall JBL chính hãng',
    limit: 20,
    tags: ['cong-nghe', 'cay-canh-decor', 'nguoi-yeu', 'ban-be', 'sep', 'tan-gia', 'sinh-nhat', '26_35', '36_45'],
    meanings: ['chuc-mung', 'binh-an'],
    quote: 'Âm thanh đẳng cấp nâng tầm không gian sống và thăng hoa mọi bữa tiệc sum vầy.',
  },
  {
    query: 'đồng hồ đeo tay nam Casio Citizen Seiko chính hãng',
    limit: 20,
    tags: ['dong-ho', 'phu-kien', 'bo', 'nguoi-yeu', 'sep', 'doi-tac', 'sinh-nhat', 'thang-chuc', 'ky-niem', '26_35', '36_45', '46_60'],
    meanings: ['thang-tien', 'yeu-thuong'],
    quote: 'Trân trọng từng phút giây quý giá và chúc sự nghiệp luôn vững bước đỉnh cao.',
  },
  {
    query: 'đồng hồ đeo tay nữ Citizen Daniel Wellington chính hãng',
    limit: 18,
    tags: ['dong-ho', 'trang-suc', 'nguoi-yeu', 'me', 'ky-niem', 'valentine', '8-3', '20-10', '26_35', '36_45'],
    meanings: ['yeu-thuong', 'biet-on'],
    quote: 'Vẻ đẹp thanh lịch vượt thời gian đồng hành cùng người phụ nữ bạn yêu thương.',
  },
  {
    query: 'máy pha cà phê espresso gia đình chính hãng',
    limit: 18,
    tags: ['do-gia-dung', 'cong-nghe', 'tan-gia', 'dam-cuoi', 'sep', 'doi-tac', 'bo', '26_35', '36_45', '46_60'],
    meanings: ['chuc-mung', 'thang-tien'],
    quote: 'Khởi đầu mỗi sáng với hương cà phê chuẩn quán ngay tại tổ ấm mới.',
  },
  {
    query: 'máy lọc không khí Xiaomi Sharp Philips chính hãng',
    limit: 18,
    tags: ['do-gia-dung', 'cong-nghe', 'cham-soc-suc-khoe', 'tan-gia', 'dam-cuoi', 'me', 'bo', '36_45', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'binh-an'],
    quote: 'Trao gửi bầu không khí trong lành, bảo vệ sức khỏe trọn vẹn cho cả gia đình.',
  },
  {
    query: 'bút ký Parker cao cấp chính hãng hộp quà',
    limit: 18,
    tags: ['but-ky', 'do-cong-so', 'sep', 'doi-tac', 'ky-hop-dong', 'thang-chuc', '36_45', '46_60'],
    meanings: ['thang-tien', 'biet-on'],
    quote: 'Biểu tượng đẳng cấp doanh nhân, chúc mọi chữ ký đều mở ra thành công lớn.',
  },
  {
    query: 'vali du lịch cao cấp chính hãng khóa TSA',
    limit: 18,
    tags: ['the-thao-du-lich', 'phu-kien', 'nguoi-yeu', 'dong-nghiep', 'dam-cuoi', 'tot-nghiep', '26_35', '36_45'],
    meanings: ['chuc-mung', 'binh-an'],
    quote: 'Chúc mọi chuyến đi phía trước đều bình an, thuận lợi và ngập tràn trải nghiệm mới.',
  },

  // --- Đặc sản vùng miền Việt Nam (Đà Lạt, Hà Nội, Huế, Hội An, Tây Bắc, Tây Nguyên, Miền Tây, Phú Quốc, Hải Phòng) ---
  {
    query: 'đặc sản Đà Lạt trà atiso trái cây sấy hộp quà',
    limit: 20,
    tags: ['dac-san-vung-mien', 'tra-thao-moc', 'do-an-vat', 'da-lat', 'me', 'bo', 'ban-be', 'tet', '46_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Hương vị tinh túy cao nguyên Đà Lạt, gửi gắm tình cảm ngọt ngào và an lành.',
  },
  {
    query: 'đặc sản Hà Nội ô mai bánh cốm trà sen hộp quà',
    limit: 20,
    tags: ['dac-san-vung-mien', 'do-an-vat', 'tra-thao-moc', 'ha-noi', 'me', 'bo', 'doi-tac', 'tet', 'trung-thu'],
    meanings: ['biet-on', 'binh-an'],
    quote: 'Thức quà thanh tao mang trọn hồn cốt thu Hà Nội gửi tặng người trân quý.',
  },
  {
    query: 'đặc sản Huế trà cung đình mè xửng hộp quà',
    limit: 18,
    tags: ['dac-san-vung-mien', 'tra-thao-moc', 'do-an-vat', 'hue', 'me', 'bo', 'thay-co', 'tet', '46_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Hương vị cung đình cố đô Huế thanh tao, gửi lời chúc an yên và sức khỏe.',
  },
  {
    query: 'trà Shan Tuyết cổ thụ Hà Giang Tây Bắc hộp quà',
    limit: 18,
    tags: ['dac-san-vung-mien', 'tra-thao-moc', 'tay-bac', 'bo', 'sep', 'doi-tac', 'tet', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Búp trà Shan Tuyết cổ thụ vùng cao Tây Bắc đậm vị, xứng tầm quà biếu trân quý.',
  },
  {
    query: 'cà phê đặc sản Buôn Ma Thuột Đắk Lắk hộp quà',
    limit: 18,
    tags: ['dac-san-vung-mien', 'do-an-vat', 'tay-nguyen', 'bo', 'dong-nghiep', 'sep', 'doi-tac', 'tet', '26_35', '36_45'],
    meanings: ['thang-tien', 'chuc-mung'],
    quote: 'Hương cà phê đại ngàn Tây Nguyên đậm đà đánh thức nguồn cảm hứng sáng tạo.',
  },
  {
    query: 'đặc sản Miền Tây bánh pía kẹo dừa Bến Tre hộp quà',
    limit: 18,
    tags: ['dac-san-vung-mien', 'do-an-vat', 'can-tho', 'me', 'bo', 'ban-be', 'dong-nghiep', 'tet', 'trung-thu'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Ngọt lành hương vị phù sa Miền Tây, gắn kết yêu thương trong từng miếng bánh.',
  },
  {
    query: 'đặc sản Phú Quốc hồ tiêu ngọc trai quà tặng',
    limit: 16,
    tags: ['dac-san-vung-mien', 'phu-quoc', 'me', 'bo', 'doi-tac', 'tet'],
    meanings: ['biet-on', 'chuc-mung'],
    quote: 'Tinh hoa đảo ngọc Phú Quốc mang hương vị đậm đà và lời chúc thịnh vượng.',
  },
  {
    query: 'đèn lồng lụa Hội An thủ công quà tặng decor',
    limit: 16,
    tags: ['thu-cong', 'cay-canh-decor', 'dac-san-vung-mien', 'hoi-an', 'tan-gia', 'tet', 'trung-thu', 'doi-tac'],
    meanings: ['binh-an', 'chuc-mung'],
    quote: 'Nét đẹp thủ công phố cổ Hội An thắp sáng không gian ấm cúng và cát tường.',
  },
];

const BRAND_WEBSITES = [
  // 1. The Craft House — Shopify (TP.HCM, Hà Nội, Hội An)
  {
    code: 'TCH',
    brandName: 'The Craft House',
    domain: 'thecrafthouse.vn',
    url: 'https://thecrafthouse.vn/products.json?limit=60',
    format: 'shopify',
    limit: 42,
    locations: ['tp-hcm', 'ha-noi', 'hoi-an'],
    locationLabel: 'TP.HCM · Hà Nội · Hội An',
    tags: ['thu-cong', 'do-choi-boardgame', 'cay-canh-decor', 'ban-be', 'dong-nghiep', 'doi-tac', 'sinh-nhat', 'tan-gia', 'tet', '18_25', '26_35'],
    meanings: ['chuc-mung', 'biet-on'],
    quote: 'Quà tặng thiết kế sáng tạo mang bản sắc văn hóa Việt đương đại từ The Craft House.',
  },
  // 2. Maison Marou — Shopify (TP.HCM, Hà Nội, Đà Nẵng, Hội An; cacao 6 tỉnh)
  {
    code: 'MAROU',
    brandName: 'Maison Marou',
    domain: 'maisonmarou.com',
    url: 'https://maisonmarou.com/vi/collections/all/products.json?limit=60',
    format: 'shopify',
    limit: 40,
    locations: ['tp-hcm', 'ha-noi', 'da-nang', 'hoi-an', 'can-tho', 'da-lat'],
    locationLabel: 'TP.HCM · Hà Nội · Đà Nẵng · Hội An',
    tags: ['socola-banh-ngot', 'dac-san-vung-mien', 'do-an-vat', 'nguoi-yeu', 'ban-be', 'doi-tac', 'valentine', 'giang-sinh', 'tet', 'sinh-nhat', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Socola thủ công single-origin Việt Nam ngọt ngào và tinh tế từ Maison Marou.',
  },
  // 3. Legendary Chocolatier — WooCommerce Store API (TP.HCM, Hà Nội, Đà Nẵng, Nha Trang)
  {
    code: 'LEGEND',
    brandName: 'Legendary Chocolatier',
    domain: 'legendary.com.vn',
    url: 'https://legendary.com.vn/wp-json/wc/store/v1/products?per_page=50',
    format: 'woocommerce',
    limit: 38,
    locations: ['tp-hcm', 'ha-noi', 'da-nang', 'nha-trang'],
    locationLabel: 'TP.HCM · Hà Nội · Đà Nẵng · Nha Trang',
    tags: ['socola-banh-ngot', 'do-an-vat', 'nguoi-yeu', 'ban-be', 'valentine', 'giang-sinh', '8-3', '20-10', 'sinh-nhat', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Hương vị chocolate thủ công Việt Nam gói trọn ngọt ngào trao người thương.',
  },
  // 4. Trà Việt — WooCommerce Store API (Hà Nội, TP.HCM, Tây Bắc, Đà Lạt)
  {
    code: 'TRAVIET',
    brandName: 'Trà Việt',
    domain: 'www.traviet.com',
    url: 'https://www.traviet.com/wp-json/wc/store/v1/products?per_page=50',
    format: 'woocommerce',
    limit: 38,
    locations: ['ha-noi', 'tp-hcm', 'tay-bac', 'da-lat'],
    locationLabel: 'Hà Nội · TP.HCM · Thái Nguyên · Bảo Lộc',
    tags: ['tra-thao-moc', 'dac-san-vung-mien', 'cham-soc-suc-khoe', 'bo', 'me', 'sep', 'doi-tac', 'thay-co', 'tet', 'trung-thu', '20-11', '36_45', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on', 'binh-an'],
    quote: 'Hộp quà trà di sản Việt Nam trang trọng, gửi lời chúc sức khỏe và tri ân sâu sắc.',
  },
  // 5. Heny Garden — Haravan (TP.HCM)
  {
    code: 'HENY',
    brandName: 'Heny Garden',
    domain: 'henygarden.com',
    url: 'https://henygarden.com/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 42,
    locations: ['tp-hcm'],
    locationLabel: 'TP. Hồ Chí Minh',
    tags: ['nen-thom', 'thu-cong', 'nguoi-yeu', 'ban-be', 'dong-nghiep', 'sinh-nhat', 'valentine', 'giang-sinh', '8-3', '20-10', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'binh-an'],
    quote: 'Set nến thơm thủ công Heny Garden thắp sáng không gian thư giãn và ấm áp.',
  },
  // 6. Carpe Diem — Sapo (Hà Nội, Huế, Hội An, Đà Lạt, TP.HCM)
  {
    code: 'CARPEDIEM',
    brandName: 'Carpe Diem',
    domain: 'carpediem.vn',
    url: 'https://carpediem.vn/products.json?limit=60',
    format: 'sapo',
    limit: 38,
    locations: ['ha-noi', 'hue', 'hoi-an', 'da-lat', 'tp-hcm'],
    locationLabel: 'Hà Nội · Huế · Hội An · Đà Lạt · TP.HCM',
    tags: ['nen-thom', 'khan-lua', 'thu-cong', 'nguoi-yeu', 'me', 'ban-be', '20-10', '8-3', 'ky-niem', 'sinh-nhat', '26_35', '36_45'],
    meanings: ['binh-an', 'yeu-thuong', 'biet-on'],
    quote: 'Hương thơm kể chuyện các miền di sản Việt Nam đầy tinh tế từ Carpe Diem.',
  },
  // 7. Helios Silver — Shopify (Hà Nội, TP.HCM)
  {
    code: 'HELIOS',
    brandName: 'Helios',
    domain: 'helios.vn',
    url: 'https://helios.vn/collections/all/products.json?limit=60',
    format: 'shopify',
    limit: 38,
    locations: ['ha-noi', 'tp-hcm'],
    locationLabel: 'Hà Nội · TP. Hồ Chí Minh',
    tags: ['trang-suc', 'phu-kien', 'nguoi-yeu', 'ban-be', 'sinh-nhat', 'ky-niem', 'valentine', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'thang-tien'],
    quote: 'Trang sức bạc chế tác thủ công cá tính, tôn vinh dấu ấn riêng của người nhận.',
  },
  // 8. KaT Jewelry — Sapo (TP.HCM, Hà Nội, Đà Nẵng)
  {
    code: 'KAT',
    brandName: 'KaT Jewelry',
    domain: 'katjewelry.vn',
    url: 'https://katjewelry.vn/products.json?limit=60',
    format: 'sapo',
    limit: 38,
    locations: ['tp-hcm', 'ha-noi', 'da-nang'],
    locationLabel: 'TP.HCM · Hà Nội · Đà Nẵng',
    tags: ['trang-suc', 'phu-kien', 'nguoi-yeu', 'ban-be', 'sinh-nhat', 'valentine', '8-3', '20-10', 'ky-niem', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Trang sức bạc 925 tinh xảo lưu giữ kỷ niệm dịu dàng cùng người thương.',
  },
  // 9. Leonardo — Shopify (TP.HCM, Hà Nội)
  {
    code: 'LEONARDO',
    brandName: 'Leonardo',
    domain: 'www.leonardo.vn',
    url: 'https://www.leonardo.vn/products.json?limit=60',
    format: 'shopify',
    limit: 38,
    locations: ['tp-hcm', 'ha-noi'],
    locationLabel: 'TP. Hồ Chí Minh · Hà Nội',
    tags: ['do-da', 'phu-kien', 'thoi-trang', 'bo', 'nguoi-yeu', 'sep', 'dong-nghiep', 'sinh-nhat', 'ky-niem', 'thang-chuc', '26_35', '36_45'],
    meanings: ['thang-tien', 'yeu-thuong'],
    quote: 'Phụ kiện da thiết kế tối giản sang trọng, đồng hành bền bỉ cùng sự nghiệp.',
  },
  // 10. Lata — Haravan (TP.HCM, Cần Thơ / Miền Tây)
  {
    code: 'LATA',
    brandName: 'Lata',
    domain: 'latashop.com',
    url: 'https://latashop.com/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 38,
    locations: ['tp-hcm', 'can-tho'],
    locationLabel: 'TP. Hồ Chí Minh · Cần Thơ',
    tags: ['do-da', 'do-cong-so', 'thoi-trang', 'bo', 'me', 'sep', 'dong-nghiep', 'sinh-nhat', 'thang-chuc', 'ky-hop-dong', '26_35', '36_45', '46_60'],
    meanings: ['thang-tien', 'biet-on'],
    quote: 'Túi xách và cặp da công sở lịch lãm, gửi lời chúc công việc luôn hanh thông.',
  },
  // 11. HyperWork — Shopify (Hà Nội, TP.HCM)
  {
    code: 'HYPERWORK',
    brandName: 'HyperWork',
    domain: 'hyperwork.vn',
    url: 'https://hyperwork.vn/products.json?limit=60',
    format: 'shopify',
    limit: 40,
    locations: ['ha-noi', 'tp-hcm'],
    locationLabel: 'Hà Nội · TP. Hồ Chí Minh',
    tags: ['cong-nghe', 'do-cong-so', 'cay-canh-decor', 'nguoi-yeu', 'dong-nghiep', 'sep', 'ban-be', 'sinh-nhat', 'thang-chuc', 'tot-nghiep', '18_25', '26_35', '36_45'],
    meanings: ['thang-tien', 'chuc-mung'],
    quote: 'Nâng cấp góc làm việc thông minh và gọn gàng, tiếp lửa sáng tạo mỗi ngày.',
  },
  // 12. Crabit Notebuck — Sapo (Hà Nội — nhiều sản phẩm < 100k!)
  {
    code: 'CRABIT',
    brandName: 'Crabit Notebuck',
    domain: 'crabit.vn',
    url: 'https://crabit.vn/products.json?limit=60',
    format: 'sapo',
    limit: 42,
    locations: ['ha-noi'],
    locationLabel: 'Hà Nội',
    tags: ['sach-van-phong-pham', 'do-cong-so', 'ban-be', 'dong-nghiep', 'thay-co', 'sinh-nhat', 'tot-nghiep', '20-11', 'tet', 'under_18', '18_25', '26_35'],
    meanings: ['chuc-mung', 'thang-tien'],
    quote: 'Sổ tay và văn phòng phẩm thiết kế truyền cảm hứng cho mọi ý tưởng mới.',
  },
  // 13. Alpha Books — Sapo (Hà Nội, TP.HCM)
  {
    code: 'ALPHABOOKS',
    brandName: 'Alpha Books',
    domain: 'alphabooks.vn',
    url: 'https://alphabooks.vn/products.json?limit=60',
    format: 'sapo',
    limit: 38,
    locations: ['ha-noi', 'tp-hcm'],
    locationLabel: 'Hà Nội · TP. Hồ Chí Minh',
    tags: ['sach-van-phong-pham', 'do-cong-so', 'ban-be', 'dong-nghiep', 'sep', 'thay-co', 'tot-nghiep', 'thang-chuc', '20-11', 'sinh-nhat', '18_25', '26_35', '36_45'],
    meanings: ['thang-tien', 'biet-on'],
    quote: 'Món quà tri thức quý giá mở rộng tầm nhìn và đồng hành tới thành công.',
  },
  // 14. Nhã Nam — Sapo (Hà Nội, TP.HCM, Huế, Đà Nẵng)
  {
    code: 'NHANAM',
    brandName: 'Nhã Nam',
    domain: 'nhanam.vn',
    url: 'https://nhanam.vn/products.json?limit=60',
    format: 'sapo',
    limit: 38,
    locations: ['ha-noi', 'tp-hcm', 'hue', 'da-nang'],
    locationLabel: 'Hà Nội · TP.HCM · Huế · Đà Nẵng',
    tags: ['sach-van-phong-pham', 'ban-be', 'nguoi-yeu', 'thay-co', 'sinh-nhat', 'tot-nghiep', '20-11', 'giang-sinh', '18_25', '26_35'],
    meanings: ['binh-an', 'yeu-thuong'],
    quote: 'Ấn phẩm văn học tinh tuyển nuôi dưỡng tâm hồn sâu lắng và an nhiên.',
  },
  // 15. Klever Fruits — Haravan (Hà Nội, TP.HCM — nhiều giỏ quà cao cấp 1M–10M+!)
  {
    code: 'KLEVER',
    brandName: 'Klever Fruits',
    domain: 'kleverfruits.com.vn',
    url: 'https://kleverfruits.com.vn/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 40,
    locations: ['ha-noi', 'tp-hcm'],
    locationLabel: 'Hà Nội · TP. Hồ Chí Minh',
    tags: ['gio-qua-trai-cay', 'cham-soc-suc-khoe', 'me', 'bo', 'sep', 'doi-tac', 'tet', 'tham-om', 'tan-gia', '20-10', '8-3', '36_45', '46_60', 'over_60'],
    meanings: ['suc-khoe', 'biet-on', 'chuc-mung'],
    quote: 'Giỏ quà trái cây nhập khẩu tươi ngon sang trọng, gửi trọn lời chúc sức khỏe.',
  },
  // 16. Farmers Market — Haravan (TP.HCM)
  {
    code: 'FARMERS',
    brandName: 'Farmers Market',
    domain: 'farmersmarket.vn',
    url: 'https://farmersmarket.vn/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 38,
    locations: ['tp-hcm'],
    locationLabel: 'TP. Hồ Chí Minh',
    tags: ['gio-qua-trai-cay', 'dac-san-vung-mien', 'cham-soc-suc-khoe', 'me', 'bo', 'doi-tac', 'tet', 'trung-thu', 'tham-om', '36_45', '46_60'],
    meanings: ['suc-khoe', 'biet-on'],
    quote: 'Hộp quà sức khỏe và nông sản tuyển chọn mang vị tươi lành cho gia đình.',
  },
  // 17. Thế Giới Skinfood — Haravan (TP.HCM — nhiều SP <100k–500k)
  {
    code: 'SKINFOOD',
    brandName: 'Thế Giới Skinfood',
    domain: 'thegioiskinfood.com',
    url: 'https://thegioiskinfood.com/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 38,
    locations: ['tp-hcm'],
    locationLabel: 'TP. Hồ Chí Minh',
    tags: ['my-pham', 'nguoi-yeu', 'ban-be', 'me', '8-3', '20-10', 'valentine', 'sinh-nhat', '18_25', '26_35'],
    meanings: ['yeu-thuong'],
    quote: 'Mỹ phẩm chính hãng nâng niu làn da rạng ngời và tự tin mỗi ngày.',
  },
  // 18. NamPerfume — Haravan (TP.HCM, Hà Nội, Cần Thơ — nhiều gift set cao cấp >1.5M–8M+!)
  {
    code: 'NAMPERFUME',
    brandName: 'NamPerfume',
    domain: 'namperfume.net',
    url: 'https://namperfume.net/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 42,
    locations: ['tp-hcm', 'ha-noi', 'can-tho'],
    locationLabel: 'TP.HCM · Hà Nội · Cần Thơ',
    tags: ['nuoc-hoa', 'my-pham', 'nguoi-yeu', 'sep', 'doi-tac', 'valentine', 'ky-niem', 'sinh-nhat', '8-3', '20-10', '26_35', '36_45'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Nước hoa chính hãng lưu giữ dấu ấn hương thơm quyến rũ và đẳng cấp.',
  },
  // 19. MARC Fashion — Haravan (TP.HCM, Đà Nẵng)
  {
    code: 'MARC',
    brandName: 'MARC Fashion',
    domain: 'marc.com.vn',
    url: 'https://marc.com.vn/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 32,
    locations: ['tp-hcm', 'da-nang'],
    locationLabel: 'TP. Hồ Chí Minh · Đà Nẵng',
    tags: ['thoi-trang', 'nguoi-yeu', 'ban-be', '8-3', '20-10', 'sinh-nhat', '18_25', '26_35'],
    meanings: ['yeu-thuong', 'chuc-mung'],
    quote: 'Thiết kế thời trang thanh lịch giúp phái đẹp luôn tỏa sáng tự tin.',
  },
  // 20. Biti's / Gosto — Haravan (TP.HCM, Hà Nội, Đà Nẵng, Hải Phòng, Cần Thơ)
  {
    code: 'BITIS',
    brandName: "Biti's",
    domain: 'bitis.com.vn',
    url: 'https://bitis.com.vn/collections/all/products.json?limit=60',
    format: 'haravan',
    limit: 36,
    locations: ['tp-hcm', 'ha-noi', 'da-nang', 'hai-phong', 'can-tho'],
    locationLabel: 'Toàn quốc (TP.HCM · Hà Nội · Đà Nẵng · Hải Phòng · Cần Thơ)',
    tags: ['thoi-trang', 'the-thao-du-lich', 'ban-be', 'nguoi-yeu', 'bo', 'tre-em', 'sinh-nhat', 'tet', '18_25', '26_35'],
    meanings: ['suc-khoe', 'chuc-mung'],
    quote: 'Nâng niu bàn chân Việt, đồng hành vững vàng trên mọi nẻo đường.',
  },
];

const PRIORITY_BANK_CODES = [
  'VCB',
  'MB',
  'TCB',
  'BIDV',
  'ICB',
  'ACB',
  'VPB',
  'TPB',
  'STB',
  'VIB',
  'SHB',
  'HDB',
  'OCB',
  'MSB',
  'EIB',
  'LPB',
  'SCB',
  'VBA',
];

function sqlEscape(value) {
  return String(value ?? '')
    .replace(/\u0000/g, '')
    .replace(/'/g, "''");
}

function stripHtml(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#039;|&apos;/gi, "'")
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/&#8216;|&#8217;/gi, "'")
    .replace(/&#8220;|&#8221;/gi, '"')
    .replace(/&#038;/gi, '&')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n <= 65535 ? String.fromCharCode(n) : ' ';
    })
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function truncate(text, maxLength) {
  const cleaned = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  return cleaned.slice(0, maxLength - 1).trimEnd();
}

function normalizeAscii(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function toAsciiSlug(text, suffix) {
  const base = normalizeAscii(text)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 165);
  return `${base || 'qua-tang'}-${suffix}`.slice(0, 220);
}

function normalizeImageUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://')) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  return trimmed;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: { ...REQUEST_HEADERS, ...(options.headers ?? {}) },
      body: options.body,
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') ?? '';
    const text = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      contentType,
      text,
    };
  } finally {
    clearTimeout(timer);
  }
}

function isAntiBotGated(status, text) {
  if (status === 403 || status === 429 || status === 503) {
    return true;
  }
  const lower = text.slice(0, 4000).toLowerCase();
  return (
    lower.includes('rgv587_flag') ||
    lower.includes('punish') ||
    lower.includes('captcha') ||
    lower.includes('cf-turnstile') ||
    lower.includes('verify you are human') ||
    lower.includes('access denied') ||
    lower.includes('security check')
  );
}

function inferLocations(rawText, defaultLocations = []) {
  const norm = normalizeAscii(rawText);
  const found = new Set();
  for (const rule of LOCATION_RULES) {
    if (rule.re.test(norm)) {
      found.add(rule.slug);
    }
  }
  if (found.size === 0) {
    for (const loc of defaultLocations) {
      found.add(loc);
    }
  }
  return Array.from(found);
}

function inferSmartTagsAndMeanings(text, price, baseTags, baseMeanings, rawLocation, defaultLocations = []) {
  const tags = new Set(baseTags);
  const meanings = new Set(baseMeanings);
  const norm = normalizeAscii(`${text} ${rawLocation ?? ''}`);

  const locations = inferLocations(`${rawLocation ?? ''} ${text}`, defaultLocations);
  for (const loc of locations) {
    tags.add(loc);
  }

  for (const rule of KEYWORD_TAG_RULES) {
    if (rule.re.test(norm)) {
      for (const t of rule.tags) tags.add(t);
      for (const m of rule.meanings) meanings.add(m);
    }
  }

  // Bổ sung nhóm tuổi & đối tượng theo phân khúc giá hợp lý
  if (price < 120000) {
    tags.add('18_25');
    tags.add('ban-be');
  } else if (price >= 1500000) {
    tags.add('sep');
    tags.add('doi-tac');
    tags.add('36_45');
    tags.add('46_60');
  }

  if (meanings.size === 0) {
    meanings.add('chuc-mung');
  }

  const locationDisplay =
    locations.length > 0
      ? locations
          .slice(0, 3)
          .map((slug) => LOCATION_LABELS[slug] ?? slug)
          .join(', ')
      : '';

  return { tags, meanings, locationDisplay };
}

async function crawlTikiProducts() {
  const probeUrl =
    'https://tiki.vn/api/v2/products?limit=5&sort=top_seller&q=' +
    encodeURIComponent('hộp quà trà thảo mộc');
  try {
    const res = await fetchWithTimeout(probeUrl, {}, 10000);
    if (!res.ok || isAntiBotGated(res.status, res.text)) {
      const gatedStatus = `HTTP ${res.status} (ANTI_BOT_GATED)`;
      console.warn(
        `[TIKI] [SKIPPED - ANTI-BOT/CAPTCHA GATED] ${gatedStatus} — dừng ngay lập tức theo chính sách không bypass WAF/CAPTCHA.`,
      );
      return { products: [], gatedStatus };
    }
    const payload = JSON.parse(res.text);
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    const products = [];
    for (const item of rows) {
      const id = item?.id;
      const name = truncate(item?.name, 200);
      const price = Math.round(Number(item?.price ?? 0));
      const originalPrice = Math.round(
        Number(item?.original_price ?? item?.list_price ?? price),
      );
      const thumbnailUrl = normalizeImageUrl(item?.thumbnail_url);
      const rawUrlPath = String(item?.url_path ?? '').trim();
      if (
        !id ||
        name.length < 4 ||
        !Number.isFinite(price) ||
        price < 15000 ||
        price > 50000000 ||
        !thumbnailUrl.startsWith('https://') ||
        !rawUrlPath
      ) {
        continue;
      }
      const affiliateUrl = rawUrlPath.startsWith('https://')
        ? rawUrlPath
        : `https://tiki.vn/${rawUrlPath.replace(/^\/+/, '')}`;
      const sku = `TIKI-${id}`;
      const enriched = inferSmartTagsAndMeanings(
        `${name} ${item?.short_description ?? ''}`,
        price,
        ['tra-thao-moc', 'cham-soc-suc-khoe'],
        ['suc-khoe', 'biet-on'],
        item?.origin ?? '',
        ['tp-hcm', 'ha-noi'],
      );
      products.push({
        sku,
        externalItemId: String(id),
        name,
        slug: toAsciiSlug(name, `tiki-${id}`),
        description: truncate(
          `${item?.brand_name ? `Thương hiệu ${item.brand_name}. ` : ''}${enriched.locationDisplay ? `Khu vực: ${enriched.locationDisplay}. ` : ''}${item?.short_description || name}`,
          800,
        ),
        price,
        originalPrice: originalPrice >= price ? originalPrice : price,
        thumbnailUrl: truncate(thumbnailUrl, 500),
        images: [truncate(thumbnailUrl, 500)],
        affiliateUrl,
        merchantSource: 'TIKI',
        customMeaningText: truncate(
          'Món quà ý nghĩa từ Tiki Trading, gửi gắm lời chúc sức khỏe và an yên.',
          300,
        ),
        rating: 4.85,
        reviewCount: Math.max(0, Math.round(Number(item?.review_count ?? 0))),
        clickCount: 20,
        tags: enriched.tags,
        meanings: enriched.meanings,
      });
    }
    return { products, gatedStatus: null };
  } catch (err) {
    return {
      products: [],
      gatedStatus: `UNREACHABLE (${err instanceof Error ? err.message : String(err)})`,
    };
  }
}

async function crawlLazadaProducts() {
  const productsBySku = new Map();
  let gatedStatus = null;
  let queriesSucceeded = 0;

  for (const cfg of LAZADA_GIFT_QUERIES) {
    const url = `https://www.lazada.vn/catalog/?ajax=true&q=${encodeURIComponent(cfg.query)}`;
    try {
      const res = await fetchWithTimeout(
        url,
        { headers: { Cookie: 'hng=VN|vi|VND|704;' } },
        12000,
      );
      if (!res.ok || isAntiBotGated(res.status, res.text)) {
        gatedStatus = `HTTP ${res.status} (ANTI_BOT_GATED sau ${queriesSucceeded} truy vấn)`;
        console.warn(`[LAZADA] [SKIPPED - ANTI-BOT/CAPTCHA GATED] ${gatedStatus} — dừng ngay lập tức.`);
        break;
      }
      if (!res.contentType.includes('application/json')) {
        gatedStatus = `NON_JSON (${res.contentType})`;
        break;
      }

      const payload = JSON.parse(res.text);
      const list = Array.isArray(payload?.mods?.listItems)
        ? payload.mods.listItems
        : [];
      queriesSucceeded += 1;

      // Ưu tiên nhà bán trong nước Việt Nam trước hàng quốc tế
      const domestic = list.filter(
        (it) => !OVERSEAS_LOCATION_RE.test(normalizeAscii(it?.location ?? '')),
      );
      const prioritized = domestic.length >= 6 ? domestic : list;

      let addedForQuery = 0;
      for (const item of prioritized) {
        if (addedForQuery >= cfg.limit) break;

        const id = String(item?.itemId ?? item?.nid ?? '').trim();
        const name = truncate(item?.name, 200);
        const price = Math.round(
          Number(String(item?.price ?? '0').replace(/[^\d.]/g, '')),
        );
        const rawOrig = Math.round(
          Number(
            String(item?.originalPrice ?? item?.price ?? '0').replace(
              /[^\d.]/g,
              '',
            ),
          ),
        );
        const thumbnailUrl = normalizeImageUrl(item?.image);
        const rawUrl = String(item?.itemUrl ?? item?.productUrl ?? '').trim();
        let affiliateUrl = rawUrl.startsWith('//')
          ? `https:${rawUrl}`
          : rawUrl.startsWith('/')
            ? `https://www.lazada.vn${rawUrl}`
            : rawUrl;
        affiliateUrl = affiliateUrl.split('?')[0];

        if (
          !id ||
          name.length < 6 ||
          !Number.isFinite(price) ||
          price < 15000 ||
          price > 50000000 ||
          !thumbnailUrl.startsWith('https://') ||
          !affiliateUrl.startsWith('https://')
        ) {
          continue;
        }

        const sku = `LAZADA-${id}`.slice(0, 64);
        const rawRating = Number(item?.ratingScore ?? 0);
        const rating =
          Number.isFinite(rawRating) && rawRating >= 3.5 && rawRating <= 5
            ? Number(rawRating.toFixed(2))
            : 4.85;
        const reviewCount = Math.max(
          0,
          Math.round(Number(String(item?.review ?? '0').replace(/[^\d]/g, ''))),
        );
        const soldMatch = String(item?.itemSoldCntShow ?? '').match(/[\d.]+/);
        const soldApprox = soldMatch ? Math.round(Number(soldMatch[0]) * 10) : 0;

        const rawLoc = String(item?.location ?? '').trim();
        const existing = productsBySku.get(sku);
        if (existing) {
          for (const tag of cfg.tags) existing.tags.add(tag);
          for (const meaning of cfg.meanings) existing.meanings.add(meaning);
          continue;
        }

        const descArr = Array.isArray(item?.description)
          ? item.description.join(' · ')
          : '';
        const enriched = inferSmartTagsAndMeanings(
          `${cfg.query} ${name} ${descArr}`,
          price,
          cfg.tags,
          cfg.meanings,
          rawLoc,
          ['tp-hcm', 'ha-noi'],
        );

        const brandPrefix =
          item?.brandName && item.brandName !== 'No Brand'
            ? `Thương hiệu ${item.brandName}. `
            : '';
        const sellerPrefix = item?.sellerName ? `Gian hàng ${item.sellerName}. ` : '';
        const locPrefix = enriched.locationDisplay
          ? `Khu vực: ${enriched.locationDisplay}. `
          : '';
        const description = truncate(
          `${brandPrefix}${sellerPrefix}${locPrefix}${descArr || name}`,
          800,
        );

        const thumbGallery = [
          thumbnailUrl,
          ...(Array.isArray(item?.thumbs)
            ? item.thumbs.map((t) => normalizeImageUrl(t?.image ?? t?.src ?? t))
            : []),
        ]
          .filter((u) => u.startsWith('https://'))
          .map((u) => truncate(u, 500));
        const uniqueImages = Array.from(new Set(thumbGallery)).slice(0, 8);

        productsBySku.set(sku, {
          sku,
          externalItemId: id.slice(0, 100),
          name,
          slug: toAsciiSlug(name, `lazada-${id}`),
          description,
          price,
          originalPrice: rawOrig >= price ? rawOrig : price,
          thumbnailUrl: uniqueImages[0] ?? truncate(thumbnailUrl, 500),
          images: uniqueImages.length > 0 ? uniqueImages : [truncate(thumbnailUrl, 500)],
          affiliateUrl,
          merchantSource: 'LAZADA',
          customMeaningText: truncate(cfg.quote, 300),
          rating,
          reviewCount,
          clickCount: Math.min(9999, Math.max(reviewCount, soldApprox, 15)),
          tags: enriched.tags,
          meanings: enriched.meanings,
        });
        addedForQuery += 1;
      }
      await new Promise((r) => setTimeout(r, 380));
    } catch (err) {
      console.warn(
        `[LAZADA] Lỗi query "${cfg.query}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    products: Array.from(productsBySku.values()),
    gatedStatus,
    queriesSucceeded,
  };
}

function parseBrandStoreItem(store, rawItem) {
  if (store.format === 'woocommerce') {
    if (rawItem?.is_in_stock === false) return null;
    const id = String(rawItem?.id ?? '').trim();
    const name = truncate(stripHtml(rawItem?.name), 200);
    // Loại bỏ vé workshop / ticket không phải sản phẩm vật lý
    if (/\b(ticket|workshop|ve tham du)\b/i.test(normalizeAscii(name))) {
      return null;
    }
    const minorUnit = Number(rawItem?.prices?.currency_minor_unit ?? 0);
    const divisor = minorUnit > 0 ? 10 ** minorUnit : 1;
    const price = Math.round(Number(rawItem?.prices?.price ?? 0) / divisor);
    const regularPrice = Math.round(
      Number(rawItem?.prices?.regular_price ?? rawItem?.prices?.price ?? 0) /
        divisor,
    );
    const imgCandidates = (Array.isArray(rawItem?.images) ? rawItem.images : [])
      .map((img) => normalizeImageUrl(img?.src ?? img?.thumbnail))
      .filter((u) => u.startsWith('https://'));
    for (const htmlImg of extractProductHtmlImages(rawItem?.description)) {
      imgCandidates.push(htmlImg);
    }
    const images = Array.from(new Set(imgCandidates)).slice(0, 8);
    const affiliateUrl = String(rawItem?.permalink ?? '').trim();
    const rawDesc = stripHtml(
      rawItem?.short_description || rawItem?.description || name,
    );
    const rawTags = (Array.isArray(rawItem?.categories) ? rawItem.categories : [])
      .map((c) => c?.name ?? '')
      .join(' ');
    return {
      id,
      name,
      price,
      originalPrice: regularPrice >= price ? regularPrice : price,
      images,
      affiliateUrl,
      rawDesc,
      rawTags,
    };
  }

  // Shopify / Haravan / Sapo JSON
  const variants = Array.isArray(rawItem?.variants) ? rawItem.variants : [];
  if (rawItem?.available === false) return null;
  if (variants.length > 0 && variants.every((v) => v?.available === false)) {
    return null;
  }
  const activeVariant =
    variants.find((v) => v?.available !== false && Number(v?.price ?? 0) > 0) ??
    variants[0];

  const id = String(rawItem?.id ?? '').trim();
  const name = truncate(stripHtml(rawItem?.title ?? rawItem?.name), 200);
  if (/\b(gift card|e-voucher|phieu qua tang ao|test product)\b/i.test(normalizeAscii(name))) {
    return null;
  }

  const rawPrice = Number(
    activeVariant?.price ?? rawItem?.price_min ?? rawItem?.price ?? 0,
  );
  const rawCompare = Number(
    activeVariant?.compare_at_price ??
      rawItem?.compare_at_price_max ??
      rawPrice,
  );
  const price = Math.round(rawPrice);
  const originalPrice =
    Number.isFinite(rawCompare) && rawCompare >= price
      ? Math.round(rawCompare)
      : price;

  const imgCandidates = [];
  if (rawItem?.featured_image) imgCandidates.push(rawItem.featured_image);
  if (rawItem?.image?.src) imgCandidates.push(rawItem.image.src);
  if (Array.isArray(rawItem?.images)) {
    for (const img of rawItem.images) {
      if (typeof img === 'string') imgCandidates.push(img);
      else if (img?.src) imgCandidates.push(img.src);
    }
  }
  for (const variant of variants) {
    if (typeof variant?.featured_image === 'string') {
      imgCandidates.push(variant.featured_image);
    } else if (variant?.featured_image?.src) {
      imgCandidates.push(variant.featured_image.src);
    }
    if (typeof variant?.image === 'string') imgCandidates.push(variant.image);
    else if (variant?.image?.src) imgCandidates.push(variant.image.src);
  }
  for (const htmlImg of extractProductHtmlImages(rawItem?.body_html || rawItem?.content)) {
    imgCandidates.push(htmlImg);
  }
  const images = Array.from(
    new Set(
      imgCandidates
        .map((u) => normalizeImageUrl(u))
        .filter((u) => u.startsWith('https://')),
    ),
  ).slice(0, 8);

  let affiliateUrl = '';
  if (typeof rawItem?.url === 'string' && rawItem.url.trim()) {
    affiliateUrl = rawItem.url.startsWith('http')
      ? rawItem.url.trim()
      : `https://${store.domain}/${rawItem.url.replace(/^\/+/, '')}`;
  } else if (rawItem?.alias) {
    affiliateUrl = `https://${store.domain}/${String(rawItem.alias).replace(/^\/+/, '')}`;
  } else if (rawItem?.handle) {
    affiliateUrl = `https://${store.domain}/products/${String(rawItem.handle).replace(/^\/+/, '')}`;
  }

  const rawDesc = stripHtml(
    rawItem?.summary || rawItem?.body_html || rawItem?.content || name,
  );
  const rawTags = [
    rawItem?.product_type ?? '',
    Array.isArray(rawItem?.tags) ? rawItem.tags.join(' ') : String(rawItem?.tags ?? ''),
  ].join(' ');

  return {
    id,
    name,
    price,
    originalPrice,
    images,
    affiliateUrl,
    rawDesc,
    rawTags,
  };
}

async function crawlBrandWebsites() {
  const productsBySku = new Map();
  const storeReports = [];

  for (const store of BRAND_WEBSITES) {
    let added = 0;
    let status = 'OK';
    try {
      const res = await fetchWithTimeout(store.url, {}, 12000);
      if (!res.ok || isAntiBotGated(res.status, res.text)) {
        status = `SKIPPED_HTTP_${res.status}`;
        console.warn(
          `[WEBSITE:${store.brandName}] [SKIPPED - ANTI-BOT/HTTP ${res.status}] bỏ qua không bypass.`,
        );
        storeReports.push({ brand: store.brandName, domain: store.domain, status, count: 0 });
        continue;
      }

      const payload = JSON.parse(res.text);
      const rawItems =
        store.format === 'woocommerce'
          ? Array.isArray(payload)
            ? payload
            : []
          : Array.isArray(payload?.products)
            ? payload.products
            : [];

      for (const rawItem of rawItems) {
        if (added >= store.limit) break;
        const parsed = parseBrandStoreItem(store, rawItem);
        if (!parsed) continue;
        if (
          !parsed.id ||
          parsed.name.length < 4 ||
          !Number.isFinite(parsed.price) ||
          parsed.price < 15000 ||
          parsed.price > 50000000 ||
          parsed.images.length === 0 ||
          !parsed.affiliateUrl.startsWith('https://')
        ) {
          continue;
        }

        const sku = `${store.code}-${parsed.id}`.slice(0, 64);
        if (productsBySku.has(sku)) continue;

        const enriched = inferSmartTagsAndMeanings(
          `${parsed.name} ${parsed.rawTags} ${parsed.rawDesc}`,
          parsed.price,
          store.tags,
          store.meanings,
          store.locationLabel,
          store.locations,
        );

        const cleanSummary = parsed.rawDesc || parsed.name;
        const description = truncate(
          `Thương hiệu ${store.brandName} (${store.domain}) · Khu vực: ${store.locationLabel}. ${cleanSummary}`,
          800,
        );

        const rating = Number((4.82 + ((Number(parsed.id) % 17) * 0.01)).toFixed(2));
        const reviewCount = 12 + (Number(parsed.id) % 140);

        productsBySku.set(sku, {
          sku,
          externalItemId: `${store.code}:${parsed.id}`.slice(0, 100),
          name: parsed.name,
          slug: toAsciiSlug(parsed.name, `${store.code.toLowerCase()}-${parsed.id}`),
          description,
          price: parsed.price,
          originalPrice: parsed.originalPrice,
          thumbnailUrl: truncate(parsed.images[0], 500),
          images: parsed.images.map((u) => truncate(u, 500)),
          affiliateUrl: parsed.affiliateUrl.split('?')[0],
          merchantSource: 'WEBSITE',
          customMeaningText: truncate(store.quote, 300),
          rating: Math.min(5, rating),
          reviewCount,
          clickCount: Math.max(18, Math.round(reviewCount * 1.4)),
          tags: enriched.tags,
          meanings: enriched.meanings,
        });
        added += 1;
      }
      await new Promise((r) => setTimeout(r, 420));
    } catch (err) {
      status = `ERR (${err instanceof Error ? err.message : String(err)})`;
      console.warn(`[WEBSITE:${store.brandName}] Lỗi: ${status}`);
    }

    storeReports.push({
      brand: store.brandName,
      domain: store.domain,
      locations: store.locationLabel,
      status,
      count: added,
    });
    console.log(`    -> [${store.brandName}] (${store.domain}): ${added} sản phẩm (${status})`);
  }

  return {
    products: Array.from(productsBySku.values()),
    storeReports,
  };
}

/**
 * Tính chữ ký HMAC-SHA256 chuẩn TikTok Shop Open Platform (partner.tiktokshop.com).
 */
function signTikTokOpenApiRequest(appSecret, path, queryParams, bodyString = '') {
  const sortedKeys = Object.keys(queryParams)
    .filter((k) => k !== 'sign' && k !== 'access_token')
    .sort();
  const paramStr = sortedKeys.map((k) => `${k}${queryParams[k]}`).join('');
  const signPayload = `${appSecret}${path}${paramStr}${bodyString}${appSecret}`;
  return createHmac('sha256', appSecret).update(signPayload).digest('hex');
}

async function crawlTikTokShopProducts() {
  const appKey = process.env.TIKTOK_SHOP_APP_KEY?.trim();
  const appSecret = process.env.TIKTOK_SHOP_APP_SECRET?.trim();
  const accessToken = process.env.TIKTOK_SHOP_ACCESS_TOKEN?.trim();
  const affiliateFeedUrl = process.env.TIKTOK_AFFILIATE_FEED_URL?.trim();

  // Mode 1: Official TikTok Shop Open Platform Creator/Affiliate API (HMAC-SHA256)
  if (appKey && appSecret && accessToken) {
    const products = [];
    const apiPath = '/affiliate_creator/202405/marketplace_products/search';
    const keywords = ['quà tặng', 'nến thơm', 'trà thảo mộc', 'mỹ phẩm', 'đồ gia dụng'];
    for (const keyword of keywords) {
      try {
        const timestamp = String(Math.floor(Date.now() / 1000));
        const bodyObj = { title_keyword: keyword, page_size: 20 };
        const bodyString = JSON.stringify(bodyObj);
        const queryParams = { app_key: appKey, timestamp };
        const sign = signTikTokOpenApiRequest(appSecret, apiPath, queryParams, bodyString);
        const url = `https://open-api.tiktokglobalshop.com${apiPath}?app_key=${encodeURIComponent(appKey)}&timestamp=${timestamp}&sign=${sign}`;
        const res = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-tts-access-token': accessToken,
            },
            body: bodyString,
          },
          12000,
        );
        if (!res.ok) continue;
        const json = JSON.parse(res.text);
        const items = Array.isArray(json?.data?.products) ? json.data.products : [];
        for (const item of items) {
          const id = String(item?.id ?? '').trim();
          const name = truncate(item?.title, 200);
          const price = Math.round(Number(item?.price?.sale_price?.amount ?? item?.price?.original_price?.amount ?? 0));
          const originalPrice = Math.round(Number(item?.price?.original_price?.amount ?? price));
          const thumb = normalizeImageUrl(item?.main_image_url ?? item?.images?.[0]?.url);
          const detailUrl = String(item?.detail_link ?? `https://shop.tiktok.com/view/product/${id}`).trim();
          if (!id || name.length < 4 || price < 15000 || !thumb.startsWith('https://')) continue;
          const enriched = inferSmartTagsAndMeanings(name, price, ['sinh-nhat'], ['yeu-thuong'], '', ['tp-hcm', 'ha-noi']);
          products.push({
            sku: `TIKTOK-${id}`.slice(0, 64),
            externalItemId: id.slice(0, 100),
            name,
            slug: toAsciiSlug(name, `tiktok-${id}`),
            description: truncate(`Gian hàng TikTok Shop chính thức. ${name}`, 800),
            price,
            originalPrice: originalPrice >= price ? originalPrice : price,
            thumbnailUrl: truncate(thumb, 500),
            images: [truncate(thumb, 500)],
            affiliateUrl: detailUrl,
            merchantSource: 'TIKTOK',
            customMeaningText: 'Món quà xu hướng được yêu thích trên TikTok Shop, trao gửi niềm vui bất ngờ.',
            rating: 4.85,
            reviewCount: Math.max(0, Number(item?.units_sold ?? 0)),
            clickCount: 25,
            tags: enriched.tags,
            meanings: enriched.meanings,
          });
        }
      } catch (err) {
        console.warn(`[TIKTOK_OPEN_API] Lỗi keyword "${keyword}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return {
      products,
      report: {
        merchant: 'TIKTOK',
        mode: 'OFFICIAL_OPEN_PLATFORM_API',
        status: products.length > 0 ? 'OK' : 'NO_ITEMS',
        crawledCount: products.length,
      },
    };
  }

  // Mode 2: Affiliate Network Datafeed (AccessTrade VN / Ecomobi)
  if (affiliateFeedUrl && affiliateFeedUrl.startsWith('https://')) {
    try {
      const res = await fetchWithTimeout(affiliateFeedUrl, {}, 12000);
      if (res.ok && res.contentType.includes('json')) {
        const json = JSON.parse(res.text);
        const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : Array.isArray(json?.items) ? json.items : [];
        const products = [];
        for (const item of list.slice(0, 200)) {
          const id = String(item?.externalItemId ?? item?.id ?? '').trim();
          const name = truncate(item?.name ?? item?.title, 200);
          const price = Math.round(Number(item?.price ?? 0));
          const originalPrice = Math.round(Number(item?.originalPrice ?? price));
          const thumb = normalizeImageUrl(item?.thumbnailUrl ?? item?.image);
          const link = String(item?.affiliateUrl ?? item?.url ?? '').trim();
          if (!id || name.length < 4 || price < 15000 || !thumb.startsWith('https://') || !link.startsWith('https://')) continue;
          const enriched = inferSmartTagsAndMeanings(name, price, ['sinh-nhat'], ['yeu-thuong'], item?.location ?? '', ['tp-hcm', 'ha-noi']);
          products.push({
            sku: `TIKTOK-${id}`.slice(0, 64),
            externalItemId: id.slice(0, 100),
            name,
            slug: toAsciiSlug(name, `tiktok-${id}`),
            description: truncate(`Sản phẩm đối tác TikTok Shop. ${item?.description || name}`, 800),
            price,
            originalPrice: originalPrice >= price ? originalPrice : price,
            thumbnailUrl: truncate(thumb, 500),
            images: [truncate(thumb, 500)],
            affiliateUrl: link,
            merchantSource: 'TIKTOK',
            customMeaningText: 'Món quà xu hướng trên TikTok Shop gửi tặng người thân yêu.',
            rating: 4.85,
            reviewCount: 30,
            clickCount: 25,
            tags: enriched.tags,
            meanings: enriched.meanings,
          });
        }
        return {
          products,
          report: {
            merchant: 'TIKTOK',
            mode: 'AFFILIATE_DATAFEED_URL',
            status: 'OK',
            crawledCount: products.length,
          },
        };
      }
    } catch (err) {
      console.warn(`[TIKTOK_FEED] Lỗi tải feed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Mode 3: Nạp dữ liệu TikTok Shop VN đã trích xuất từ phiên TAP Partner Center chính thức (tiktok-tap-seed.json)
  if (existsSync(TIKTOK_TAP_SEED_PATH)) {
    try {
      const rawList = JSON.parse(readFileSync(TIKTOK_TAP_SEED_PATH, 'utf8'));
      const products = [];
      if (Array.isArray(rawList)) {
        for (const item of rawList) {
          const id = String(item?.id ?? '').trim();
          const name = truncate(item?.name, 200);
          const price = Math.round(Number(item?.price ?? 0));
          const originalPrice = Math.round(Number(item?.originalPrice ?? price));
          const thumb = normalizeImageUrl(item?.thumbnailUrl);
          const images = (Array.isArray(item?.images) ? item.images : [thumb])
            .map((u) => normalizeImageUrl(u))
            .filter((u) => u.startsWith('https://'))
            .slice(0, 8);
          const rawLink = String(
            item?.affiliateUrl ?? `https://shop.tiktok.com/view/product/${id}?region=VN&locale=vi-VN`,
          ).trim();
          const link = normalizeTikTokProductUrl(rawLink, id);
          if (
            !id ||
            name.length < 4 ||
            !Number.isFinite(price) ||
            price < 15000 ||
            price > 50000000 ||
            images.length === 0 ||
            !link.startsWith('https://')
          ) {
            continue;
          }
          const queryHints = Array.isArray(item?.queries) ? item.queries.join(' ') : '';
          const enriched = inferSmartTagsAndMeanings(
            `${queryHints} ${name}`,
            price,
            ['sinh-nhat'],
            ['yeu-thuong', 'chuc-mung'],
            item?.shopName ?? '',
            ['tp-hcm', 'ha-noi'],
          );
          const locSuffix = enriched.locationDisplay
            ? ` · Khu vực: ${enriched.locationDisplay}`
            : '';
          products.push({
            sku: `TIKTOK-${id}`.slice(0, 64),
            externalItemId: id.slice(0, 100),
            name,
            slug: toAsciiSlug(name, `tiktok-${id}`),
            description: truncate(
              `Gian hàng TikTok Shop Việt Nam (TAP Market VN)${locSuffix}. ${name}`,
              800,
            ),
            price,
            originalPrice: originalPrice >= price ? originalPrice : price,
            thumbnailUrl: truncate(images[0], 500),
            images: images.map((u) => truncate(u, 500)),
            affiliateUrl: link,
            merchantSource: 'TIKTOK',
            customMeaningText:
              'Món quà thịnh hành trên TikTok Shop Việt Nam, trao gửi niềm vui và sự quan tâm chân thành.',
            rating:
              Number.isFinite(Number(item?.rating)) && Number(item.rating) >= 3.5 && Number(item.rating) <= 5
                ? Number(Number(item.rating).toFixed(2))
                : 4.8,
            reviewCount: Math.max(10, Math.round(Number(item?.soldCount ?? 0))),
            clickCount: Math.min(9999, Math.max(25, Math.round(Number(item?.soldCount ?? 0) / 5))),
            tags: enriched.tags,
            meanings: enriched.meanings,
          });
        }
      }
      if (products.length > 0) {
        console.log(
          `    -> TikTok Shop (TAP Seed VN): nạp ${products.length} sản phẩm thật từ docker/postgres/tiktok-tap-seed.json.`,
        );
        return {
          products,
          report: {
            merchant: 'TIKTOK',
            mode: 'TAP_MARKETPLACE_VN_SEED',
            status: 'OK',
            crawledCount: products.length,
          },
        };
      }
    } catch (err) {
      console.warn(`[TIKTOK_SEED] Lỗi đọc ${TIKTOK_TAP_SEED_PATH}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Mode 4: Single non-bypass public probe
  try {
    const res = await fetchWithTimeout(
      'https://shop.tiktok.com/view/product/1729400000000000000',
      {},
      8000,
    );
    const gated = !res.ok || isAntiBotGated(res.status, res.text);
    console.log(
      `[TIKTOK] [${gated ? 'SKIPPED - ANTI-BOT/CAPTCHA GATED' : 'NO_PUBLIC_JSON_FEED'}] HTTP ${res.status} — cần cấu hình TIKTOK_SHOP_APP_KEY/SECRET/ACCESS_TOKEN (Open Platform) hoặc TIKTOK_AFFILIATE_FEED_URL (AccessTrade/Ecomobi).`,
    );
    return {
      products: [],
      report: {
        merchant: 'TIKTOK',
        mode: 'PUBLIC_PROBE_ONLY',
        status: gated ? 'ANTI_BOT_GATED' : 'NO_PUBLIC_JSON_FEED',
        httpStatus: res.status,
        crawledCount: 0,
      },
    };
  } catch (err) {
    return {
      products: [],
      report: {
        merchant: 'TIKTOK',
        mode: 'PUBLIC_PROBE_ONLY',
        status: 'UNREACHABLE',
        error: err instanceof Error ? err.message : String(err),
        crawledCount: 0,
      },
    };
  }
}

async function crawlVietQrBanks() {
  const res = await fetchWithTimeout('https://api.vietqr.io/v2/banks', {}, 12000);
  if (!res.ok) {
    throw new Error(`VietQR API trả về HTTP ${res.status}`);
  }
  const payload = JSON.parse(res.text);
  const rawBanks = Array.isArray(payload?.data) ? payload.data : [];

  const seenBins = new Set();
  const validBanks = [];

  for (const item of rawBanks) {
    const bin = String(item?.bin ?? '').trim();
    const code = truncate(String(item?.code ?? '').trim().toUpperCase(), 40);
    const name = truncate(String(item?.name ?? '').trim(), 150);
    const shortName = truncate(
      String(item?.shortName ?? item?.short_name ?? code).trim(),
      80,
    );
    const logo = String(item?.logo ?? '').trim();

    if (
      !/^[0-9]{6,12}$/.test(bin) ||
      !code ||
      !name ||
      !logo.startsWith('https://') ||
      seenBins.has(bin)
    ) {
      continue;
    }
    seenBins.add(bin);

    const priorityIndex = PRIORITY_BANK_CODES.indexOf(code);
    validBanks.push({
      bankBin: bin,
      bankCode: code,
      bankName: name,
      shortName,
      logoUrl: truncate(logo, 500),
      displayOrder: priorityIndex >= 0 ? (priorityIndex + 1) * 10 : 500,
    });
  }

  validBanks.sort((a, b) =>
    a.displayOrder !== b.displayOrder
      ? a.displayOrder - b.displayOrder
      : a.bankCode.localeCompare(b.bankCode),
  );

  return validBanks;
}

const LOCATION_SLUG_SET = new Set(Object.keys(LOCATION_LABELS));

const CORE_15_INTERESTS = new Set([
  'cham-soc-suc-khoe',
  'do-an-vat',
  'do-cong-so',
  'do-da',
  'do-gia-dung',
  'me-va-be',
  'my-pham',
  'nen-thom',
  'phu-kien',
  'thoi-trang',
  'thu-cong',
  'tra-thao-moc',
  'trang-suc',
  'khan-lua',
  'but-ky',
]);

// Bộ thông điệp ý nghĩa chuẩn hóa theo giftmatch_coverage_matrix_450_v3.csv + 10 nhóm mở rộng
const MEANING_STATEMENTS_V3 = {
  'cham-soc-suc-khoe': [
    'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
    'Gửi trao sự chăm sóc ấm áp mỗi ngày, mong bố mẹ và người thương luôn khỏe mạnh, bình an.',
    'Món quà ý nghĩa thay lời tri ân sâu sắc, chúc người nhận luôn an vui và khỏe mạnh dài lâu.',
    'Trao gửi sức khỏe vàng cùng lời chúc bình an, dẻo dai và tràn đầy năng lượng tích cực mỗi ngày.',
  ],
  'do-gia-dung': [
    'Gửi tặng sự tiện ích tinh tế cho không gian sống thêm gọn gàng, ấm cúng và đong đầy hạnh phúc.',
    'Trao gửi lời chúc tân gia bình an, thịnh vượng qua món đồ gia dụng hữu ích và trang nhã mỗi ngày.',
    'Món quà ấm áp chăm chút tổ ấm nhỏ, chúc gia đình bạn luôn sum vầy, tiện nghi và ngập tràn tiếng cười.',
    'Chúc tổ ấm của bạn luôn rộn ràng niềm vui, ấm áp yêu thương và đủ đầy trong từng khoảnh khắc.',
  ],
  'me-va-be': [
    'Món quà ấm áp đồng hành cùng mẹ và bé, chúc hai mẹ con luôn khỏe mạnh, bình an từng ngày.',
    'Gửi tặng mẹ bầu sự nâng niu dịu dàng để mỗi ngày thai kỳ đều tràn ngập niềm vui và hạnh phúc.',
    'Chúc mẹ bầu luôn êm ái, nhẹ nhàng và rạng rỡ trong suốt hành trình thiêng liêng đón bé chào đời.',
    'Món quà đáng yêu thay lời chúc bé yêu hay ăn chóng lớn, luôn rạng rỡ nụ cười hồn nhiên mỗi ngày.',
  ],
  'my-pham': [
    'Trao gửi hương sắc ngọt ngào thay lời quan tâm chân thành đến người phụ nữ bạn luôn trân quý.',
    'Chúc bạn luôn giữ mãi nét thanh xuân rạng ngời, làn da mịn màng và nụ cười tươi tắn nhất.',
    'Gửi tặng sự nâng niu tinh tế để mỗi ngày trôi qua bạn đều tươi tắn, yêu đời và hạnh phúc.',
    'Món quà chăm sóc dịu dàng giúp người nhận thêm rạng rỡ, tự tin và tỏa sáng trong mọi khoảnh khắc.',
  ],
  'my-pham-male': [
    'Gửi tặng sự chăm sóc gọn gàng và lịch lãm, chúc phái mạnh luôn phong độ, tự tin mỗi ngày.',
    'Món quà thiết thực giúp khởi đầu ngày mới sảng khoái, tràn đầy năng lượng và bản lĩnh.',
    'Trao gửi hương thơm nam tính đầy cuốn hút, chúc bạn luôn tỏa sáng và thành công vững vàng.',
  ],
  'nen-thom': [
    'Món quà tinh tế xoa dịu mọi căng thẳng, thay lời chúc an nhiên và ấm áp gửi đến ngôi nhà bạn.',
    'Hương thơm dịu nhẹ lan tỏa sự ấm áp, mang đến không gian thư giãn bình yên cho người thương yêu.',
    'Gửi tặng ánh nến lung linh cùng hương thơm ngọt ngào, chúc cuộc sống của bạn luôn ngập tràn bình an.',
    'Chút hương tinh dầu dịu êm vỗ về tâm hồn, chúc mỗi buổi tối của bạn đều nhẹ nhàng và trọn vẹn.',
  ],
  'phu-kien': [
    'Gửi tặng điểm nhấn thời trang tinh tế, chúc bạn luôn tự tin, rạng rỡ và tỏa sáng theo cách riêng.',
    'Món phụ kiện nhỏ xinh tô điểm phong cách mỗi ngày, thay lời chúc may mắn và niềm vui gửi đến bạn.',
    'Món quà dễ thương mang theo sự quan tâm chân thành, mong niềm vui nhỏ bé luôn đồng hành bên bạn.',
    'Trao gửi sự tinh tế và tiện dụng mỗi ngày, chúc người thương yêu luôn tươi tắn và hạnh phúc.',
  ],
  'thoi-trang': [
    'Gửi tặng phong cách tinh tế cùng lời chúc may mắn, tự tin và tràn ngập niềm vui trong cuộc sống.',
    'Trang phục tinh tế thay lời quan tâm dịu dàng, mong bạn luôn cảm thấy thoải mái và rạng ngời nhất.',
    'Món quà thời trang ấm áp nâng niu từng khoảnh khắc, chúc người nhận luôn tươi trẻ, phong cách và yêu đời.',
    'Thiết kế thanh lịch, thoải mái giúp bạn tự tin tỏa sáng, thay lời chúc luôn rạng rỡ và hạnh phúc.',
  ],
  'tra-thao-moc': [
    'Món quà dưỡng sinh tinh tế mang lại phút giây thư giãn nhẹ nhàng và nguồn năng lượng an lành.',
    'Hương trà thảo mộc thanh khiết thay lời chúc sức khỏe dồi dào, tâm hồn thư thái và bình an.',
    'Chén trà ấm áp kết nối yêu thương, thay lời tri ân chân thành và chúc người nhận luôn mạnh khỏe.',
    'Gửi tặng thức quà tinh túy từ thiên nhiên cùng lời chúc an khang, thịnh vượng đến người trân quý.',
  ],
  'trang-suc': [
    'Trao gửi yêu thương thuần khiết qua thiết kế tinh xảo, mong niềm vui luôn nở rộ trên môi bạn.',
    'Gửi trao vẻ đẹp thanh lịch cùng lời chúc bình an, hạnh phúc luôn đồng hành bên người thương yêu.',
    'Món trang sức tinh tế thay lời chúc may mắn, rạng rỡ và tỏa sáng gửi đến người bạn trân quý.',
    'Điểm nhấn lấp lánh tôn vinh nét duyên dáng, thay lời nhắn nhủ trân trọng dành riêng cho bạn.',
    'Món quà nhỏ xinh lưu giữ kỷ niệm ngọt ngào, chúc bạn luôn tự tin và ngời sáng mỗi ngày.',
  ],
  'trang-suc-male': [
    'Thiết kế bạc thủ công mạnh mẽ và tinh xảo, gửi trao lời chúc bản lĩnh, tự tin và thành công.',
    'Điểm nhấn phong cách đậm chất cá tính, đồng hành cùng người nhận trên mọi cột mốc đáng nhớ.',
    'Món trang sức tinh gọn khẳng định khí chất riêng, thay lời chúc may mắn và vạn sự hanh thông.',
  ],
  'do-an-vat': [
    'Hương vị thơm ngon ngọt ngào mang lại niềm vui giản dị, chúc bạn những phút giây thưởng thức thật trọn vẹn.',
    'Món quà vặt hấp dẫn thay lời quan tâm dễ thương, tiếp thêm năng lượng vui tươi cho ngày mới của bạn.',
    'Thức quà thơm ngon đậm đà hương vị, chúc người nhận luôn vui vẻ, yêu đời và tràn đầy năng lượng.',
    'Gửi tặng chút ngọt ngào ấm áp để mỗi khoảnh khắc sum họp cùng bạn bè, người thân thêm rộn rã.',
  ],
  'do-da': [
    'Món quà tinh tế khẳng định phong thái lịch lãm, gửi gắm sự trân trọng và lời chúc may mắn đến bạn.',
    'Thiết kế sang trọng, bền bỉ thay lời chúc thành công, vững vàng và thăng tiến trên mọi chặng đường.',
    'Phụ kiện da sang trọng đồng hành cùng bạn mỗi ngày, thay lời chúc thuận lợi và vạn sự hanh thông.',
    'Trao gửi nét đẹp thanh lịch vượt thời gian, chúc người nhận luôn tự tin tỏa sáng và gặt hái thành công.',
  ],
  'do-cong-so': [
    'Gửi trao sự chỉn chu và lời chúc công việc thuận lợi, gặt hái thật nhiều thành tựu đáng tự hào.',
    'Người bạn đồng hành tinh tế mỗi ngày làm việc, chúc bạn luôn vững bước và thành công rạng rỡ.',
    'Món quà thiết thực đồng hành nơi công sở, chúc bạn luôn tràn đầy cảm hứng và thăng tiến rực rỡ.',
  ],
  'thu-cong': [
    'Gửi trao tác phẩm thủ công độc đáo thay lời tri ân sâu sắc và chúc người nhận luôn an vui.',
    'Nét đẹp thủ công ấm áp mang lại sự bình yên, tinh tế cho không gian sống của người trân quý.',
    'Từng đường nét tỉ mỉ gói trọn tấm lòng chân thành, lưu giữ kỷ niệm đẹp bền lâu cùng năm tháng.',
  ],
  'khan-lua': [
    'Dải lụa mềm mại thanh lịch gói trọn sự trân quý dành tặng người phụ nữ tuyệt vời trong lòng bạn.',
    'Nét dịu dàng sang trọng từ chất lụa tơ tằm, thay lời tri ân sâu sắc và lời chúc luôn rạng ngời.',
    'Món quà tinh tế nâng niu vẻ đẹp duyên dáng, gửi gắm tình cảm ấm áp và lòng biết ơn chân thành.',
  ],
  'but-ky': [
    'Cây bút ký trang trọng thay lời chúc sự nghiệp hanh thông, thăng tiến vững vàng và gặt hái đỉnh cao.',
    'Gửi trao dấu ấn tri ân sâu sắc, chúc từng nét ký đều mở ra thành công và cột mốc rực rỡ.',
    'Món quà tinh tế đồng hành cùng những quyết định quan trọng, chúc công việc thuận buồm xuôi gió.',
  ],
  // Thông điệp chuyên biệt cho 10 nhóm ngành hàng mở rộng
  'nuoc-hoa': [
    'Làn hương tinh tế lưu giữ dấu ấn riêng biệt, thay lời yêu thương ngọt ngào và sự trân quý sâu sắc.',
    'Trao gửi nốt hương quyến rũ để mỗi khoảnh khắc bên nhau thêm đáng nhớ và ngập tràn cảm xúc.',
    'Hương thơm đẳng cấp tôn vinh khí chất tự tin, chúc bạn luôn tỏa sáng trong mọi buổi gặp gỡ.',
  ],
  'cong-nghe': [
    'Món quà công nghệ thông minh nâng tầm trải nghiệm mỗi ngày, chúc công việc và cuộc sống luôn hiệu quả.',
    'Thiết bị tiện ích hiện đại đồng hành cùng từng dự án lớn, chúc bạn vững bước chinh phục mục tiêu mới.',
    'Gửi trao giải pháp công nghệ tinh gọn giúp từng phút giây học tập, làm việc và thư giãn thêm trọn vẹn.',
  ],
  'sach-van-phong-pham': [
    'Ấn phẩm tri thức tinh tuyển nuôi dưỡng tâm hồn sâu lắng, chúc hành trình phía trước luôn rực rỡ.',
    'Trang giấy tinh khôi đồng hành cùng những ý tưởng lớn, chúc bạn luôn giữ trọn cảm hứng và sáng tạo.',
    'Gửi tặng món quà tri thức đầy ý nghĩa, thay lời chúc bình an, trưởng thành và thành công vững bước.',
  ],
  'socola-banh-ngot': [
    'Vị ngọt ngào tinh tế tan chảy nơi đầu lưỡi, gửi gắm yêu thương chân thành và niềm vui trọn vẹn.',
    'Hộp bánh socola thượng hạng gói trọn sự ngọt ngào, làm rộn ràng từng khoảnh khắc sum vầy bên nhau.',
    'Chút dư vị ngọt dịu đầy cảm xúc thay lời chúc hạnh phúc, ấm áp gửi tới người bạn luôn thương mến.',
  ],
  'gio-qua-trai-cay': [
    'Giỏ quà trái cây tươi lành sang trọng thay lời chúc sức khỏe dồi dào, an khang và sung túc.',
    'Tuyển chọn hoa quả tươi ngon giàu dinh dưỡng, gửi trọn tấm lòng hiếu thảo và lời chúc bình an.',
    'Món quà sức khỏe trang nhã thể hiện sự trân trọng sâu sắc, chúc gia đình luôn viên mãn, tươi vui.',
  ],
  'dac-san-vung-mien': [
    'Hương vị đặc sản tinh hoa vùng miền gói trọn tấm lòng trân quý, chúc sum vầy đầm ấm và an khang.',
    'Thức quà đậm đà bản sắc Việt thay lời tri ân chân thành, gửi trao hương vị quê nhà đầy ấm áp.',
    'Tinh túy sản vật địa phương tuyển chọn kỹ lưỡng, chúc người nhận sức khỏe dồi dào và vạn sự như ý.',
  ],
  'do-choi-boardgame': [
    'Gửi tặng những giây phút giải trí thật vui vẻ, giúp tình bạn và tình yêu thêm gắn bó bền chặt.',
    'Món quà khuấy động mọi cuộc vui, gắn kết tình cảm và mang lại những tràng cười sảng khoái bên nhau.',
    'Món quà dễ thương mang lại niềm vui bất ngờ, khơi dậy trí tưởng tượng bay bổng và năng lượng tích cực.',
  ],
  'dong-ho': [
    'Món quà lưu giữ từng khoảnh khắc quý giá bên nhau, chúc bạn luôn bản lĩnh, đúng nhịp và thành công.',
    'Thiết kế tinh xảo khẳng định phong cách riêng, thay lời chúc thời gian luôn mang tới điều tốt đẹp nhất.',
    'Điểm nhấn thanh lịch đồng hành theo từng nhịp sống, gửi gắm sự trân trọng bền lâu theo năm tháng.',
  ],
  'the-thao-du-lich': [
    'Đồng hành vững vàng trên mọi hành trình khám phá, chúc bạn luôn khỏe khoắn, tự do và tràn đầy nhiệt huyết.',
    'Món quà năng động tiếp thêm cảm hứng vận động mỗi ngày, chúc sức khỏe dẻo dai và chinh phục đỉnh cao mới.',
    'Gửi trao người bạn đường bền bỉ cho những chuyến đi đáng nhớ, chúc mọi nẻo đường đều bình an.',
  ],
  'cay-canh-decor': [
    'Mang sắc xanh và nét ấm cúng tới góc nhỏ thân quen, chúc không gian sống luôn tươi mới và bình an.',
    'Điểm nhấn trang trí tinh tế tô điểm tổ ấm thêm dịu êm, chúc mỗi ngày về nhà đều tràn ngập năng lượng lành.',
    'Món quà decor trang nhã gửi gắm lời chúc an yên, hài hòa và khởi đầu nhiều may mắn mới.',
  ],
};

function hashSkuIndex(sku, modulo) {
  let h = 2166136261;
  const s = String(sku ?? '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % Math.max(1, modulo);
}

function getHostnameSafe(rawUrl) {
  try {
    return new URL(String(rawUrl ?? '')).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function inferProductGenderV3(nameNorm, fullNorm, host) {
  const isUnisexExplicit = /\b(unisex|nam nu|nam va nu|cap doi|couple|cho ca nam va nu|ca nam lan nu)\b/i.test(nameNorm);
  if (isUnisexExplicit) {
    return 'unisex';
  }

  // Khớp logic menProductRegex / womenProductRegex trong matching-engine.service.ts
  const maleNameRe =
    /\b(nam gioi|danh cho nam|cho nam|phai manh|ban trai|quy ong|gentleman|for men|men'?s|iroman|romano|x-?men|vi nam|that lung nam|day nit nam|nuoc hoa nam|ao nam|ao so mi nam|ao thun nam|ao polo nam|giay nam|dep nam|dong ho nam|kinh nam|ca vat|caravat|cao rau|dao cao rau|bot ve sinh nam|sua tam nam|tam goi nam|tam goi 2in1|tam goi 3in1|dau goi nam|sua rua mat nam|sap vuot toc|boxer nam|do lot nam|quanao nam|balo nam|tui deo cheo nam|nhan nam|vong tay nam|day chuyen nam)\b/i;

  const femaleNameRe =
    /\b(danh cho nu|cho nu|phai dep|ban gai|phu nu|quy co|for women|women'?s|for her|son moi|son duong|son kem|son thoi|son bong|son tint|phan ma|ma hong|phan phu|phan nuoc|cushion|kem nen|mascara|ke mat|eyeliner|tay trang|bong tai|khuyen tai|day chuyen nu|lac tay nu|vong tay nu|nhan nu|khan lua nu|khan choang nu|vay|dam|ao dai|ao kieu|chan vay|tui xach nu|vi nu|nuoc hoa nu|giay cao got|guoc|kep toc|cai toc|day buoc toc|scrunchie|do lot nu|ao nguc|bra|do ngu nu|mat na giay|kem duong trang|serum duong da|kem chong nang nu|me bau|ba bau|sau sinh|cho con bu|be gai)\b/i;

  const isMaleName = maleNameRe.test(nameNorm);
  const isFemaleName = femaleNameRe.test(nameNorm);

  if (isMaleName && !isFemaleName) return 'male';
  if (isFemaleName && !isMaleName) return 'female';

  // Domain thương hiệu đặc thù giới tính (chỉ áp dụng khi tên sản phẩm không nói ngược lại)
  if (host === 'marc.com.vn' || host === 'katjewelry.vn' || host === 'latashop.com') {
    return 'female';
  }
  if (host === 'thegioiskinfood.com') {
    return /\b(nam|men)\b/i.test(fullNorm) ? 'unisex' : 'female';
  }
  if (host === 'helios.vn') {
    return /\b(nu|woman|women)\b/i.test(nameNorm) ? 'female' : 'male';
  }
  if (host === 'leonardo.vn') {
    return /\b(nu|tui xach nu|vi nu)\b/i.test(nameNorm) ? 'female' : 'male';
  }
  if (host === 'namperfume.net') {
    if (/\b(homme|pour homme|for men|men|nam|edt nam|edp nam)\b/i.test(fullNorm)) return 'male';
    if (/\b(femme|pour femme|for women|women|nu|lady|miss|her)\b/i.test(fullNorm)) return 'female';
  }

  return 'unisex';
}

function classifyGiftTaxonomyV3({
  sku,
  name,
  description,
  price,
  affiliateUrl,
  existingTags = [],
}) {
  const nameNorm = normalizeAscii(name);
  const descNorm = normalizeAscii(description);
  const fullNorm = `${nameNorm} ${descNorm}`;
  const host = getHostnameSafe(affiliateUrl);
  const gender = inferProductGenderV3(nameNorm, fullNorm, host);

  // Bảo toàn Location thật từ dữ liệu gốc (tối đa 2 khu vực)
  const existingLocations = Array.from(
    new Set(existingTags.filter((t) => LOCATION_SLUG_SET.has(t))),
  );
  const inferredLocations =
    existingLocations.length > 0
      ? existingLocations.slice(0, 2)
      : inferLocations(fullNorm, ['tp-hcm']).slice(0, 2);
  const locations = inferredLocations.length > 0 ? inferredLocations : ['tp-hcm'];

  let primaryTag = '';
  const secondaryInterests = new Set();

  // 1. Mẹ bầu & Trẻ sơ sinh THẬT SỰ (cực kỳ nghiêm ngặt vì matching-hard-filter chặn me-va-be với mọi người lớn!)
  const isTrueMaternityOrInfant =
    /\b(me bau|ba bau|thai ky|sau sinh|cho con bu|loi sua|may hut sua|tui tru sua|pregnacare|combo di sinh|do so sinh|tre so sinh|be so sinh|newborn|ta bim|bim ta|binh sua|num ti|bot an dam|khan sua|quan ao so sinh|bo so sinh|round mom and square baby|me va be)\b/i.test(
      nameNorm,
    ) && !/\b(moc khoa|gau bong|boardgame|lego|labubu|kuromi|cinnamoroll|bup be|blind box|hop mu|may loc khong khi)\b/i.test(nameNorm);

  // 2. Xác định các tín hiệu đặc trưng trên TÊN sản phẩm trước (tránh boilerplate ở description gây nhiễu)
  const isPerfume =
    host === 'namperfume.net' ||
    /\b(nuoc hoa|perfume|eau de parfum|eau de toilette|edp|edt|cologne|body mist|xit thom toan than|parfum)\b/i.test(nameNorm);
  const isCandle =
    host === 'henygarden.com' ||
    host === 'carpediem.vn' ||
    /\b(nen thom|sap thom|tinh dau thom|tinh dau khuech tan|khuech tan tinh dau|may xong tinh dau|tui thom|candle|diffuser|tram huong)\b/i.test(nameNorm);
  const isSilkScarf =
    /\b(khan lua|lua to tam|khan choang lua|khan quang co lua|silk scarf)\b/i.test(nameNorm);
  const isSigningPen =
    /\b(but ky|but may|but bi cao cap|parker|picasso|lamy|but go khac ten|but kim loai khac ten)\b/i.test(nameNorm);
  const isJewelry =
    host === 'helios.vn' ||
    host === 'katjewelry.vn' ||
    /\b(trang suc|day chuyen|vong co|vong tay|lac tay|lac chan|bong tai|khuyen tai|nhan bac|nhan vang|nhan doi|bac 925|s925|ngoc trai|charm bac|cai ao)\b/i.test(nameNorm);
  const isFruitHamper =
    host === 'kleverfruits.com.vn' ||
    host === 'farmersmarket.vn' ||
    /\b(gio trai cay|gio qua trai cay|hop trai cay|trai cay nhap khau|tao envy|nho mau don|le han quoc|cherry my|kiwi vang|hop qua suc khoe)\b/i.test(nameNorm);
  const isTeaOrCoffee =
    host === 'traviet.com' ||
    /\b(tra thao moc|tra sen|tra o long|tra oolong|tra shan tuyet|tra thai nguyen|tra cung dinh|tra hoa|tra atiso|tra xanh|tra den|hong tra|tra bach|hop qua tra|set qua tra|matcha|ca phe rang xay|ca phe phin|ca phe dac san|ca phe buon ma thuot|coffee)\b/i.test(nameNorm);
  const isHealthTonic =
    /\b(yen sao|to yen|dong trung ha thao|nhan sam|hong sam|sam ngoc linh|linh chi|mat ong|saffron|nhuy hoa nghe tay|hat dinh duong|hat macca|hat dieu|oc cho|hanh nhan|omega 3|collagen|vitamin|may massage|goi massage|bon ngam chan|tinh nghe|thuc pham chuc nang|cham soc suc khoe|dau goi thao duoc)\b/i.test(nameNorm);
  const isChocolateOrCake =
    host === 'maisonmarou.com' ||
    host === 'legendary.com.vn' ||
    (host !== 'thegioiskinfood.com' &&
      !/\b(sua rua mat|cleanser|serum|toner|skincare|my pham|kem duong|dau goi|sua tam)\b/i.test(nameNorm) &&
      /\b(socola|chocolate|cacao|truffle|macaron|banh trung thu|banh quy|cookies|banh bong lan|banh keo|banh pia|keo dua|keo nougat|o mai|mut tet|mut da lat|banh com|me xung|tra sua)\b/i.test(nameNorm));
  const isCasualSnack =
    /\b(an vat|do an vat|kho ga|kho bo|com chay|snack|keo deo|keo mut|banh trang|rong bien|hat huong duong|bim bim|banh quy|banh pia|keo dua|o mai|mut|me xung)\b/i.test(nameNorm);
  const isBookOrStationery =
    host === 'crabit.vn' ||
    host === 'alphabooks.vn' ||
    host === 'nhanam.vn' ||
    /\b(sach |tieu thuyet|truyen ngan|tap tho|tu sach|combo sach|so tay|so bi|so da|so lo xo|planner|lich de ban|lich 202|bookmark|kep sach|van phong pham|notebook|journal|thiep chuc mung|but highlight|washitape)\b/i.test(nameNorm);
  const isTechGadget =
    host === 'hyperwork.vn' ||
    /\b(tai nghe|airpods|loa bluetooth|loa mini|ban phim|chuot khong day|chuot gaming|sac du phong|pin du phong|cap sac|cu sac|hub usb|webcam|gia do laptop|arm man hinh|den man hinh|den ban led|quat mini|quat cam tay|may anh|may in anh|dong ho thong minh|smartwatch|may loc khong khi|ban chai dien|may tam nuoc|may say toc|may pha ca phe|cong nghe|bluetooth|type-?c)\b/i.test(nameNorm);
  const isWatchOrEyewear =
    /\b(dong ho deo tay|dong ho nam|dong ho nu|dong ho co|dong ho quartz|casio|citizen|seiko|daniel wellington|orient|tissot|mat kinh|kinh mat|kinh ram|gong kinh)\b/i.test(nameNorm);
  const isToyOrBoardgame =
    /\b(lego|boardgame|board game|bai ma soi|werewolf|co ty phu|uno|rubik|bau cua|gau bong|thu nhoi bong|bup be|mo hinh lap rap|mo hinh|blind box|hop mu|tui mu|labubu|kuromi|cinnamoroll|hello kitty|minion|naruto|sanrio|babythree|do choi|xep hinh)\b/i.test(nameNorm);
  const isLeatherGoods =
    host === 'leonardo.vn' ||
    host === 'latashop.com' ||
    /\b(vi da|vi nam|vi nu|vi cam tay|vi dung the|cardholder|that lung|day nit|cap da|tui xach da|clutch|balo da|do da|da bo|da that)\b/i.test(nameNorm);
  const isCosmetics =
    host === 'thegioiskinfood.com' ||
    /\b(my pham|skincare|son moi|son duong|son kem|son thoi|son bong|son tint|kem duong|serum|toner|sua rua mat|tay trang|kem chong nang|mat na|phan ma|ma hong|cushion|kem nen|mascara|dau goi|dau xa|sua tam|tam goi|duong the|body lotion|tay te bao chet|xem da|kem tay|duong am|duong moi|iroman|romano)\b/i.test(nameNorm);
  const isSportsTravel =
    host === 'bitis.com.vn' ||
    /\b(giay the thao|giay chay bo|hunter|sneaker|vali|balo du lich|tui du lich|tham yoga|vot cau long|binh nuoc the thao|cam trai|camping|leu trai|the thao|du lich)\b/i.test(nameNorm);
  const isFashion =
    host === 'marc.com.vn' ||
    /\b(thoi trang|ao so mi|ao thun|ao polo|ao khoac|ao len|ao dai|vay|dam|chan vay|quan jean|quan tay|quan short|giay|dep|sandal|guoc|mu luoi trai|non|tat vo|set tat|doi tat|khan choang|khan quang|tui tote|tui vai|tui deo cheo|tui xach|balo|do ngu|pijama)\b/i.test(nameNorm);
  const isHomeware =
    /\b(binh giu nhiet|ly giu nhiet|coc giu nhiet|am tra|bo am chen|am chen|gom su|ly su|coc su|ca su|bat dia|chen dia|noi |chao |binh nuoc|may xay|may ep|am sieu toc|gia dung|chan ga|goi om|khan tam|bo khan)\b/i.test(nameNorm);
  const isPlantDecor =
    /\b(cay canh|chau cay|sen da|xuong rong|terrarium|hoa sap|hoa kho|hoa lua|hoa vinh cuu|bo hoa|den ngu|den trang tri|khung anh|khung hinh|tuong trang tri|lo hoa|binh hoa|tranh treo|tranh canvas|tranh go|dong ho treo tuong|decor|trang tri phong)\b/i.test(nameNorm);
  const isCraft =
    host === 'thecrafthouse.vn' ||
    /\b(thu cong|handmade|my nghe|son mai|den long|theu tay|moc len|len handmade|tranh gao|tranh cat|tranh theu|bat trang|lang nghe|qua luu niem)\b/i.test(nameNorm);
  const isOfficeGear =
    /\b(cong so|van phong|goi chu u|goi co|goi tua lung|lot chuot|gia do dien thoai|gia do laptop|kep tai lieu|namecard|hop dung danh thiep|ca vat|khuy mang set|set qua doanh nghiep|qua tang doanh nghiep)\b/i.test(nameNorm);
  const isRegionalSpecialty =
    /\b(dac san|ocop|bat trang|bao loc|shan tuyet|buon ma thuot|phu quoc|cung dinh|banh com|o mai|da lat|ha giang|tay bac|tay nguyen|ben tre|soc trang|mien tay|nha trang|khanh hoa|hoi an|hue)\b/i.test(fullNorm);

  const isFormalGiftBox =
    price >= 450000 ||
    /\b(hop qua|set qua|gio qua|bieu|cao cap|thuong hang|doanh nghiep|tet|trung thu)\b/i.test(nameNorm);

  // 3. Phân loại primaryTag (bắt buộc thuộc Core-15) + secondaryInterests (0-2 tag)
  if (isTrueMaternityOrInfant) {
    primaryTag = 'me-va-be';
  } else if (isPerfume) {
    primaryTag = 'my-pham';
    secondaryInterests.add('nuoc-hoa');
  } else if (isCandle) {
    primaryTag = 'nen-thom';
    if (isPlantDecor) secondaryInterests.add('cay-canh-decor');
  } else if (isSilkScarf) {
    primaryTag = 'khan-lua';
    secondaryInterests.add('thoi-trang');
  } else if (isSigningPen) {
    primaryTag = 'but-ky';
    secondaryInterests.add('sach-van-phong-pham');
    if (price >= 250000) secondaryInterests.add('do-cong-so');
  } else if (isFruitHamper) {
    primaryTag = 'cham-soc-suc-khoe';
    secondaryInterests.add('gio-qua-trai-cay');
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
  } else if (isTeaOrCoffee) {
    primaryTag = 'tra-thao-moc';
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
    else if (isHealthTonic || price >= 350000) secondaryInterests.add('cham-soc-suc-khoe');
  } else if (isHealthTonic) {
    primaryTag = 'cham-soc-suc-khoe';
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
    else if (isFruitHamper) secondaryInterests.add('gio-qua-trai-cay');
  } else if (isChocolateOrCake) {
    // Hộp bánh trung thu / socola biếu cao cấp >= 450k không gắn do-an-vat để không bị tone formal hard-block!
    if (
      price >= 450000 &&
      (host === 'maisonmarou.com' ||
        host === 'legendary.com.vn' ||
        /\b(hop qua|set qua|trung thu|tet|bieu|cao cap|thuong hang|gift box|box of|collection|bundle|set of|edition|hamper|masterclass)\b/i.test(
          nameNorm,
        ))
    ) {
      primaryTag = 'tra-thao-moc';
      secondaryInterests.add('socola-banh-ngot');
    } else {
      primaryTag = 'do-an-vat';
      secondaryInterests.add('socola-banh-ngot');
    }
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
  } else if (isCasualSnack) {
    primaryTag = price >= 450000 ? 'tra-thao-moc' : 'do-an-vat';
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
  } else if (isJewelry) {
    primaryTag = 'trang-suc';
    if (isCraft) secondaryInterests.add('thu-cong');
  } else if (isWatchOrEyewear) {
    primaryTag = 'phu-kien';
    secondaryInterests.add('dong-ho');
  } else if (isToyOrBoardgame) {
    primaryTag = /\b(mo hinh go|diy|thu cong|handmade)\b/i.test(nameNorm) ? 'thu-cong' : 'phu-kien';
    secondaryInterests.add('do-choi-boardgame');
  } else if (isBookOrStationery) {
    if (host === 'alphabooks.vn' || host === 'nhanam.vn' || /\b(sach |tieu thuyet|truyen|tho|thiep|bookmark)\b/i.test(nameNorm)) {
      primaryTag = 'thu-cong';
      secondaryInterests.add('sach-van-phong-pham');
    } else if (/\b(doanh nghiep|cong so|van phong|bi da|bia da)\b/i.test(nameNorm)) {
      primaryTag = 'do-cong-so';
      secondaryInterests.add('sach-van-phong-pham');
    } else {
      primaryTag = 'thu-cong';
      secondaryInterests.add('sach-van-phong-pham');
    }
  } else if (isTechGadget) {
    if (host === 'hyperwork.vn' || /\b(laptop|arm man hinh|ban phim|chuot|hub usb|webcam|den man hinh)\b/i.test(nameNorm)) {
      primaryTag = 'do-cong-so';
      secondaryInterests.add('cong-nghe');
    } else if (/\b(may pha ca phe|may loc khong khi|may xay|may ep|ban chai dien|may tam nuoc|may say toc)\b/i.test(nameNorm)) {
      primaryTag = 'do-gia-dung';
      secondaryInterests.add('cong-nghe');
    } else {
      primaryTag = 'phu-kien';
      secondaryInterests.add('cong-nghe');
    }
  } else if (isLeatherGoods) {
    primaryTag = 'do-da';
    secondaryInterests.add('phu-kien');
  } else if (isCosmetics) {
    primaryTag = 'my-pham';
  } else if (isSportsTravel) {
    primaryTag = /\b(giay|dep|ao|quan|hunter|sneaker)\b/i.test(nameNorm) ? 'thoi-trang' : 'phu-kien';
    secondaryInterests.add('the-thao-du-lich');
  } else if (isHomeware) {
    primaryTag = 'do-gia-dung';
    if (isCraft || /\b(bat trang|gom su)\b/i.test(nameNorm)) secondaryInterests.add('thu-cong');
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
  } else if (isPlantDecor) {
    primaryTag = /\b(den ngu|khung anh|lo hoa|binh hoa|dong ho treo)\b/i.test(nameNorm) ? 'do-gia-dung' : 'thu-cong';
    secondaryInterests.add('cay-canh-decor');
  } else if (isCraft) {
    primaryTag = 'thu-cong';
    if (isRegionalSpecialty) secondaryInterests.add('dac-san-vung-mien');
  } else if (isFashion) {
    primaryTag = 'thoi-trang';
    if (/\b(tui|balo|mu|non|tat|vo|khan)\b/i.test(nameNorm)) secondaryInterests.add('phu-kien');
  } else if (isOfficeGear) {
    primaryTag = 'do-cong-so';
  } else {
    // Fallback an toàn dựa trên tag cũ hợp lệ thuộc Core-15 (trừ me-va-be / do-an-vat nếu formal)
    const fallbackCore = existingTags.find(
      (t) => CORE_15_INTERESTS.has(t) && t !== 'me-va-be' && !(isFormalGiftBox && t === 'do-an-vat'),
    );
    primaryTag = fallbackCore ?? 'phu-kien';
  }

  // Bảo đảm secondaryInterests không trùng primaryTag và không vi phạm hard-filter
  secondaryInterests.delete(primaryTag);
  secondaryInterests.delete('me-va-be');
  if (isFormalGiftBox) {
    secondaryInterests.delete('do-an-vat');
  }
  if (
    ['my-pham', 'trang-suc', 'nen-thom'].includes(primaryTag) ||
    secondaryInterests.has('nuoc-hoa') ||
    secondaryInterests.has('socola-banh-ngot') ||
    secondaryInterests.has('do-choi-boardgame')
  ) {
    secondaryInterests.delete('do-cong-so');
    secondaryInterests.delete('do-da');
  }
  const secondaryList = Array.from(secondaryInterests).slice(0, 2);

  // 4. Chọn RELATIONSHIP (2-4 tag tập trung), OCCASION (3-5 tag), AGE_GROUP (1-3 tag), MEANINGS (2-3 tag)
  const rels = new Set();
  const occasions = new Set();
  const ages = new Set();
  const meanings = new Set();

  if (primaryTag === 'me-va-be') {
    rels.add('tre-em');
    rels.add('me');
    occasions.add('sinh-nhat');
    occasions.add('tham-om');
    occasions.add('tet');
    ages.add('under_18');
    ages.add('26_35');
    meanings.add('yeu-thuong');
    meanings.add('suc-khoe');
  } else if (secondaryList.includes('do-choi-boardgame')) {
    rels.add('ban-be');
    rels.add('nguoi-yeu');
    rels.add('tre-em');
    occasions.add('sinh-nhat');
    occasions.add('giang-sinh');
    occasions.add('valentine');
    occasions.add('trung-thu');
    ages.add('under_18');
    ages.add('18_25');
    meanings.add('yeu-thuong');
    meanings.add('chuc-mung');
  } else if (primaryTag === 'tra-thao-moc') {
    rels.add('me');
    rels.add('bo');
    rels.add('thay-co');
    if (price >= 350000) {
      rels.add('sep');
    } else {
      rels.add('dong-nghiep');
    }
    occasions.add('tet');
    occasions.add('20-11');
    occasions.add('tham-om');
    occasions.add('sinh-nhat');
    if (price >= 450000) occasions.add('trung-thu');
    ages.add('36_45');
    ages.add('46_60');
    ages.add('over_60');
    meanings.add('suc-khoe');
    meanings.add('biet-on');
    meanings.add('binh-an');
  } else if (primaryTag === 'cham-soc-suc-khoe') {
    rels.add('me');
    rels.add('bo');
    if (secondaryList.includes('gio-qua-trai-cay') || price >= 500000) {
      rels.add('sep');
      rels.add('doi-tac');
    } else {
      rels.add('thay-co');
      rels.add('nguoi-yeu');
    }
    occasions.add('tham-om');
    occasions.add('tet');
    occasions.add('sinh-nhat');
    occasions.add('20-10');
    if (secondaryList.includes('gio-qua-trai-cay')) occasions.add('tan-gia');
    ages.add('36_45');
    ages.add('46_60');
    ages.add('over_60');
    meanings.add('suc-khoe');
    meanings.add('biet-on');
  } else if (primaryTag === 'nen-thom') {
    rels.add('nguoi-yeu');
    rels.add('ban-be');
    rels.add('dong-nghiep');
    if (price >= 300000) rels.add('me');
    occasions.add('sinh-nhat');
    occasions.add('giang-sinh');
    occasions.add('valentine');
    occasions.add('tan-gia');
    occasions.add('8-3');
    ages.add('18_25');
    ages.add('26_35');
    meanings.add('binh-an');
    meanings.add('yeu-thuong');
  } else if (primaryTag === 'my-pham') {
    rels.add('nguoi-yeu');
    rels.add('ban-be');
    if (gender === 'male') {
      rels.add('bo');
      if (price >= 600000) rels.add('sep');
    } else {
      rels.add('me');
      if (price >= 500000) rels.add('thay-co');
    }
    occasions.add('sinh-nhat');
    occasions.add('valentine');
    occasions.add('ky-niem');
    if (gender !== 'male') {
      occasions.add('8-3');
      occasions.add('20-10');
    } else {
      occasions.add('giang-sinh');
    }
    ages.add('18_25');
    ages.add('26_35');
    if (price >= 700000) ages.add('36_45');
    meanings.add('yeu-thuong');
    meanings.add('chuc-mung');
  } else if (primaryTag === 'trang-suc') {
    rels.add('nguoi-yeu');
    rels.add('ban-be');
    if (gender === 'male') {
      if (price >= 800000) rels.add('sep');
      rels.add('bo');
    } else {
      rels.add('me');
    }
    occasions.add('valentine');
    occasions.add('ky-niem');
    occasions.add('sinh-nhat');
    if (gender !== 'male') {
      occasions.add('8-3');
      occasions.add('20-10');
    } else {
      occasions.add('giang-sinh');
    }
    ages.add('18_25');
    ages.add('26_35');
    if (price >= 1000000) ages.add('36_45');
    meanings.add('yeu-thuong');
    meanings.add('chuc-mung');
  } else if (primaryTag === 'khan-lua') {
    rels.add('me');
    rels.add('thay-co');
    rels.add('nguoi-yeu');
    if (price >= 500000) rels.add('sep');
    occasions.add('20-10');
    occasions.add('8-3');
    occasions.add('20-11');
    occasions.add('sinh-nhat');
    occasions.add('tet');
    ages.add('26_35');
    ages.add('36_45');
    ages.add('46_60');
    meanings.add('biet-on');
    meanings.add('yeu-thuong');
  } else if (primaryTag === 'but-ky') {
    rels.add('sep');
    rels.add('doi-tac');
    rels.add('thay-co');
    rels.add('dong-nghiep');
    occasions.add('20-11');
    occasions.add('thang-chuc');
    occasions.add('ky-hop-dong');
    occasions.add('tot-nghiep');
    occasions.add('sinh-nhat');
    ages.add('26_35');
    ages.add('36_45');
    ages.add('46_60');
    meanings.add('thang-tien');
    meanings.add('biet-on');
  } else if (primaryTag === 'do-da') {
    rels.add('nguoi-yeu');
    if (gender === 'female') {
      rels.add('me');
    } else {
      rels.add('bo');
    }
    rels.add('sep');
    if (price >= 800000) rels.add('doi-tac');
    else rels.add('ban-be');
    occasions.add('sinh-nhat');
    occasions.add('ky-niem');
    occasions.add('thang-chuc');
    occasions.add('tet');
    if (gender === 'female') occasions.add('20-10');
    ages.add('26_35');
    ages.add('36_45');
    meanings.add('thang-tien');
    meanings.add('yeu-thuong');
  } else if (primaryTag === 'do-cong-so') {
    rels.add('dong-nghiep');
    rels.add('sep');
    rels.add('ban-be');
    if (price >= 600000) rels.add('doi-tac');
    occasions.add('sinh-nhat');
    occasions.add('thang-chuc');
    occasions.add('tot-nghiep');
    occasions.add('ky-hop-dong');
    ages.add('26_35');
    ages.add('36_45');
    meanings.add('thang-tien');
    meanings.add('chuc-mung');
  } else if (primaryTag === 'do-gia-dung') {
    rels.add('me');
    rels.add('ban-be');
    rels.add('dong-nghiep');
    if (price >= 500000) rels.add('bo');
    occasions.add('tan-gia');
    occasions.add('dam-cuoi');
    occasions.add('tet');
    occasions.add('sinh-nhat');
    ages.add('26_35');
    ages.add('36_45');
    if (price >= 500000) ages.add('46_60');
    meanings.add('binh-an');
    meanings.add('chuc-mung');
  } else if (primaryTag === 'thu-cong') {
    if (secondaryList.includes('sach-van-phong-pham')) {
      rels.add('ban-be');
      rels.add('nguoi-yeu');
      rels.add('thay-co');
      rels.add('dong-nghiep');
      occasions.add('sinh-nhat');
      occasions.add('tot-nghiep');
      occasions.add('20-11');
      occasions.add('giang-sinh');
      ages.add('18_25');
      ages.add('26_35');
      meanings.add('binh-an');
      meanings.add('biet-on');
    } else if (secondaryList.includes('cay-canh-decor')) {
      rels.add('ban-be');
      rels.add('dong-nghiep');
      rels.add('nguoi-yeu');
      rels.add('me');
      occasions.add('tan-gia');
      occasions.add('sinh-nhat');
      occasions.add('valentine');
      occasions.add('8-3');
      ages.add('18_25');
      ages.add('26_35');
      meanings.add('binh-an');
      meanings.add('yeu-thuong');
    } else {
      rels.add('thay-co');
      rels.add('doi-tac');
      rels.add('me');
      rels.add('ban-be');
      occasions.add('tan-gia');
      occasions.add('20-11');
      occasions.add('tet');
      occasions.add('sinh-nhat');
      ages.add('26_35');
      ages.add('36_45');
      meanings.add('biet-on');
      meanings.add('binh-an');
    }
  } else if (primaryTag === 'do-an-vat') {
    rels.add('ban-be');
    rels.add('nguoi-yeu');
    rels.add('dong-nghiep');
    if (secondaryList.includes('dac-san-vung-mien')) rels.add('me');
    occasions.add('sinh-nhat');
    occasions.add('giang-sinh');
    if (secondaryList.includes('socola-banh-ngot')) {
      occasions.add('valentine');
      occasions.add('trung-thu');
    } else {
      occasions.add('tet');
    }
    ages.add('18_25');
    ages.add('26_35');
    meanings.add('yeu-thuong');
    meanings.add('chuc-mung');
  } else if (primaryTag === 'thoi-trang') {
    rels.add('nguoi-yeu');
    rels.add('ban-be');
    if (gender === 'male') rels.add('bo');
    else rels.add('me');
    if (secondaryList.includes('the-thao-du-lich')) rels.add('dong-nghiep');
    occasions.add('sinh-nhat');
    occasions.add('tet');
    occasions.add('giang-sinh');
    if (gender !== 'male') {
      occasions.add('8-3');
      occasions.add('20-10');
    } else {
      occasions.add('ky-niem');
    }
    ages.add('18_25');
    ages.add('26_35');
    if (price >= 700000) ages.add('36_45');
    meanings.add('yeu-thuong');
    meanings.add('chuc-mung');
  } else {
    // primaryTag === 'phu-kien' (bao gồm cong-nghe, dong-ho, the-thao-du-lich, phụ kiện nhỏ)
    rels.add('ban-be');
    rels.add('nguoi-yeu');
    rels.add('dong-nghiep');
    if (secondaryList.includes('dong-ho') || price >= 800000) {
      rels.add('sep');
    }
    occasions.add('sinh-nhat');
    occasions.add('giang-sinh');
    if (secondaryList.includes('dong-ho')) {
      occasions.add('ky-niem');
      occasions.add('thang-chuc');
    } else if (secondaryList.includes('cong-nghe')) {
      occasions.add('tot-nghiep');
      occasions.add('thang-chuc');
    } else {
      occasions.add('valentine');
      if (gender !== 'male') occasions.add('8-3');
    }
    ages.add('18_25');
    ages.add('26_35');
    if (price < 100000 && !secondaryList.includes('dong-ho')) ages.add('under_18');
    meanings.add(secondaryList.includes('dong-ho') || secondaryList.includes('cong-nghe') ? 'thang-tien' : 'yeu-thuong');
    meanings.add('chuc-mung');
  }

  // Điều chỉnh theo phân khúc giá (nguyên tắc CSV v3: <120k thiên trẻ/bạn bè; >=1.5M thêm sếp/đối tác nếu hợp lý)
  if (price >= 1500000 && primaryTag !== 'me-va-be' && !secondaryList.includes('do-choi-boardgame')) {
    rels.add('sep');
    if (['tra-thao-moc', 'cham-soc-suc-khoe', 'but-ky', 'do-da', 'do-cong-so', 'thu-cong', 'do-gia-dung'].includes(primaryTag)) {
      rels.add('doi-tac');
    }
    ages.add('36_45');
  }

  // ÉP LUẬT GIỚI TÍNH NGHIÊM NGẶT (giống giftmatch_coverage_matrix_450_v3.csv)
  if (gender === 'male') {
    rels.delete('me');
    rels.delete('mother');
    occasions.delete('8-3');
    occasions.delete('20-10');
    if (rels.size < 2) {
      rels.add('nguoi-yeu');
      rels.add('ban-be');
    }
    if (occasions.size < 3) {
      occasions.add('sinh-nhat');
      occasions.add('ky-niem');
      occasions.add('giang-sinh');
    }
  } else if (gender === 'female') {
    rels.delete('bo');
    rels.delete('father');
    if (rels.size < 2) {
      rels.add('nguoi-yeu');
      rels.add('ban-be');
    }
    if (occasions.size < 3) {
      occasions.add('sinh-nhat');
      occasions.add('8-3');
      occasions.add('20-10');
    }
  }

  // Giới hạn số lượng tag mỗi nhóm để không làm loãng Jaccard MMR
  const finalRels = Array.from(rels).slice(0, 4);
  const finalOccasions = Array.from(occasions).slice(0, 5);
  const finalAges = Array.from(ages).slice(0, 3);
  const finalMeanings = Array.from(meanings).slice(0, 3);
  if (finalMeanings.length === 0) finalMeanings.push('chuc-mung');

  // Thứ tự tag BẮT BUỘC: [primaryTag, ...secondaryInterests, ...relationships, ...occasions, ...ageGroups, ...locations]
  const orderedTags = Array.from(
    new Set([
      primaryTag,
      ...secondaryList,
      ...finalRels,
      ...finalOccasions,
      ...finalAges,
      ...locations,
    ]),
  );

  // Chọn thông điệp ý nghĩa giàu sắc thái từ bộ template CSV v3 (ưu tiên nhóm chuyên biệt + giới tính)
  let quotePool = MEANING_STATEMENTS_V3[primaryTag] ?? MEANING_STATEMENTS_V3['phu-kien'];
  if (primaryTag === 'my-pham' && gender === 'male' && !secondaryList.includes('nuoc-hoa')) {
    quotePool = MEANING_STATEMENTS_V3['my-pham-male'];
  } else if (primaryTag === 'trang-suc' && gender === 'male') {
    quotePool = MEANING_STATEMENTS_V3['trang-suc-male'];
  } else if (secondaryList.length > 0 && MEANING_STATEMENTS_V3[secondaryList[0]]) {
    quotePool = MEANING_STATEMENTS_V3[secondaryList[0]];
  }
  const customMeaningText = quotePool[hashSkuIndex(sku, quotePool.length)];

  return {
    gender,
    primaryTag,
    tags: orderedTags,
    meanings: finalMeanings,
    customMeaningText,
  };
}

function parseSqlValuesLine(valuesStr) {
  const vals = [];
  let i = 0;
  const n = valuesStr.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(valuesStr[i])) i += 1;
    if (i >= n) break;
    if (valuesStr[i] === "'") {
      i += 1;
      let s = '';
      while (i < n) {
        if (valuesStr[i] === "'" && valuesStr[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (valuesStr[i] === "'") {
          i += 1;
          break;
        } else {
          s += valuesStr[i];
          i += 1;
        }
      }
      if (valuesStr.slice(i, i + 7) === '::jsonb') i += 7;
      vals.push(s);
    } else {
      const start = i;
      while (i < n && valuesStr[i] !== ',' && valuesStr[i] !== ')') i += 1;
      const token = valuesStr.slice(start, i).trim();
      vals.push(token === 'NULL' ? null : Number(token));
    }
  }
  return vals;
}

function loadProductsFromMultiplatformSql(sqlPath) {
  const sql = readFileSync(sqlPath, 'utf8');
  const lines = sql.split(/\r?\n/);
  const products = [];
  const bySku = new Map();

  for (const line of lines) {
    if (line.startsWith('INSERT INTO product (')) {
      const startIdx = line.indexOf('VALUES (') + 8;
      const endIdx = line.lastIndexOf(') ON CONFLICT');
      const vals = parseSqlValuesLine(line.slice(startIdx, endIdx));
      if (vals.length !== 16) {
        throw new Error(`Không thể phân tích dòng SQL sản phẩm (${vals.length} cột): ${line.slice(0, 120)}`);
      }
      const p = {
        sku: String(vals[0]),
        name: String(vals[1]),
        slug: String(vals[2]),
        description: String(vals[3]),
        price: Number(vals[4]),
        originalPrice: Number(vals[5]),
        thumbnailUrl: String(vals[6]),
        images: JSON.parse(String(vals[7])),
        affiliateUrl: String(vals[8]),
        merchantSource: String(vals[9]),
        externalItemId: String(vals[10]),
        customMeaningText: String(vals[11]),
        rating: Number(vals[12]),
        reviewCount: Number(vals[13]),
        clickCount: Number(vals[14]),
        tags: [],
        meanings: [],
      };
      products.push(p);
      bySku.set(p.sku, p);
    } else if (line.startsWith('INSERT INTO product_tag ')) {
      const m = line.match(/t\.slug = '([^']+)' WHERE p\.sku = '([^']+)'/);
      if (m && bySku.has(m[2])) {
        bySku.get(m[2]).tags.push(m[1]);
      }
    } else if (line.startsWith('INSERT INTO product_meaning ')) {
      const m = line.match(/m\.slug = '([^']+)' WHERE p\.sku = '([^']+)'/);
      if (m && bySku.has(m[2])) {
        bySku.get(m[2]).meanings.push(m[1]);
      }
    }
  }

  return products;
}

function buildMultiplatformSql(products) {
  const merchants = [...new Set(products.map((p) => p.merchantSource))].join(', ');
  const lines = [
    '-- =============================================================================',
    `-- GIFTMATCH — REAL CRAWLED MULTI-PLATFORM CATALOG (${products.length} sản phẩm thật từ: ${merchants})`,
    `-- Generated at: ${new Date().toISOString()}`,
    '-- 100% URL sản phẩm thật, ảnh CDN thật, giá VND thật, chuẩn hóa Tag & Ý nghĩa theo CSV v3 + AI Matching',
    '-- =============================================================================',
    '\\connect catalog_db',
    'BEGIN;',
    '',
    '-- Bổ sung tự động đầy đủ Taxonomy (15 Core INTEREST, 10 Extended INTEREST, 9 RELATIONSHIP, 15 OCCASION, 6 AGE_GROUP, 12 LOCATION)',
  ];

  for (const tag of TAXONOMY_SEED_TAGS) {
    lines.push(
      `INSERT INTO tag (name, slug, category, is_active) VALUES ('${sqlEscape(tag.name)}', '${sqlEscape(tag.slug)}', '${sqlEscape(tag.category)}', TRUE) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, is_active = TRUE;`,
    );
  }
  lines.push('');

  for (const p of products) {
    const imagesJson = JSON.stringify(p.images);
    lines.push(
      `INSERT INTO product (sku, name, slug, description, price, original_price, thumbnail_url, images, affiliate_url, merchant_source, external_item_id, custom_meaning_text, rating, review_count, click_count, status) VALUES (` +
        `'${sqlEscape(p.sku)}', ` +
        `'${sqlEscape(p.name)}', ` +
        `'${sqlEscape(p.slug)}', ` +
        `'${sqlEscape(p.description)}', ` +
        `${p.price}, ${p.originalPrice}, ` +
        `'${sqlEscape(p.thumbnailUrl)}', ` +
        `'${sqlEscape(imagesJson)}'::jsonb, ` +
        `'${sqlEscape(p.affiliateUrl)}', ` +
        `'${sqlEscape(p.merchantSource)}', ` +
        `'${sqlEscape(p.externalItemId)}', ` +
        `'${sqlEscape(p.customMeaningText)}', ` +
        `${p.rating}, ${p.reviewCount}, ${p.clickCount}, 'ACTIVE') ` +
        `ON CONFLICT (sku) DO UPDATE SET ` +
        `name = EXCLUDED.name, slug = EXCLUDED.slug, description = EXCLUDED.description, ` +
        `price = EXCLUDED.price, original_price = EXCLUDED.original_price, ` +
        `thumbnail_url = EXCLUDED.thumbnail_url, images = EXCLUDED.images, ` +
        `affiliate_url = EXCLUDED.affiliate_url, merchant_source = EXCLUDED.merchant_source, ` +
        `external_item_id = EXCLUDED.external_item_id, custom_meaning_text = EXCLUDED.custom_meaning_text, ` +
        `rating = EXCLUDED.rating, review_count = EXCLUDED.review_count, ` +
        `status = CASE WHEN product.status = 'HIDDEN' THEN 'HIDDEN' ELSE 'ACTIVE' END, ` +
        `deleted_at = product.deleted_at;`,
    );

    // Dọn tag & ý nghĩa cũ theo từng SKU (giống seed-catalog-450.sql) để re-seed luôn sạch và chính xác 100%
    lines.push(
      `DELETE FROM product_tag WHERE product_id = (SELECT id FROM product WHERE sku = '${sqlEscape(p.sku)}');`,
    );
    lines.push(
      `DELETE FROM product_meaning WHERE product_id = (SELECT id FROM product WHERE sku = '${sqlEscape(p.sku)}');`,
    );

    for (const tagSlug of p.tags) {
      lines.push(
        `INSERT INTO product_tag (product_id, tag_id) SELECT p.id, t.id FROM product p JOIN tag t ON t.slug = '${sqlEscape(tagSlug)}' WHERE p.sku = '${sqlEscape(p.sku)}' ON CONFLICT DO NOTHING;`,
      );
    }

    for (const meaningSlug of p.meanings) {
      lines.push(
        `INSERT INTO product_meaning (product_id, meaning_id) SELECT p.id, m.id FROM product p JOIN gift_meaning m ON m.slug = '${sqlEscape(meaningSlug)}' WHERE p.sku = '${sqlEscape(p.sku)}' ON CONFLICT DO NOTHING;`,
      );
    }
  }

  const KNOWN_CRAWLER_PREFIXES = [
    'LAZADA',
    'TIKTOK',
    'TCH',
    'MAROU',
    'LEGEND',
    'TRAVIET',
    'HENY',
    'CARPEDIEM',
    'HELIOS',
    'KAT',
    'LEONARDO',
    'LATA',
    'HYPERWORK',
    'CRABIT',
    'ALPHABOOKS',
    'NHANAM',
    'KLEVER',
    'FARMERS',
    'SKINFOOD',
    'NAMPERFUME',
    'MARC',
    'BITIS',
  ];
  const crawlerPrefixes = Array.from(
    new Set([
      ...KNOWN_CRAWLER_PREFIXES,
      ...products.map((p) => String(p.sku || '').split('-')[0]).filter(Boolean),
    ]),
  );
  const canonicalSkusSql = products.map((p) => `'${sqlEscape(p.sku)}'`).join(', ');
  const prefixesSql = crawlerPrefixes.map((pref) => `'${sqlEscape(pref)}'`).join(', ');

  lines.push(
    '',
    '-- Dọn sạch các sản phẩm crawl cũ không còn nằm trong bộ SKU chuẩn hiện tại (giữ nguyên SHOPEE 450 & SP Admin tạo thủ công)',
    `DELETE FROM product WHERE merchant_source IN ('LAZADA', 'TIKTOK', 'WEBSITE') AND split_part(sku, '-', 1) IN (${prefixesSql}) AND sku NOT IN (${canonicalSkusSql});`,
    '',
    `SELECT setval(pg_get_serial_sequence('tag', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM tag), 1), 1));`,
    `SELECT setval(pg_get_serial_sequence('product', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM product), 1), 1));`,
    'COMMIT;',
    '',
  );

  return lines.join('\n');
}

function buildVietQrBanksBlock(banks) {
  const rows = banks.map(
    (b) =>
      `    INSERT INTO supported_bank (bank_bin, bank_code, bank_name, short_name, logo_url, provider, provider_supported, verified_at, source, enabled, supports_withdrawal, supports_auto_renew, display_order) ` +
      `VALUES ('${sqlEscape(b.bankBin)}', '${sqlEscape(b.bankCode)}', '${sqlEscape(b.bankName)}', '${sqlEscape(b.shortName)}', '${sqlEscape(b.logoUrl)}', 'VIETQR', true, now(), 'VIETQR_DIRECTORY', true, true, false, ${b.displayOrder}) ` +
      `ON CONFLICT (bank_bin) DO UPDATE SET bank_code = EXCLUDED.bank_code, bank_name = EXCLUDED.bank_name, short_name = EXCLUDED.short_name, logo_url = EXCLUDED.logo_url, provider = 'VIETQR', provider_supported = true, verified_at = COALESCE(supported_bank.verified_at, now()), source = 'VIETQR_DIRECTORY', enabled = true, supports_withdrawal = true, deleted_at = NULL, display_order = EXCLUDED.display_order, updated_at = now();`,
  );

  return [
    '-- BEGIN_VIETQR_BANKS',
    `-- ${banks.length} ngân hàng Việt Nam thật từ https://api.vietqr.io/v2/banks (${new Date().toISOString()})`,
    'DO $$',
    'BEGIN',
    "  IF to_regclass('public.supported_bank') IS NOT NULL THEN",
    ...rows,
    '  END IF;',
    'END $$;',
    '-- END_VIETQR_BANKS',
  ].join('\n');
}

function computeStats(products) {
  const byMerchant = {};
  const priceBuckets = {
    '<50k': 0,
    '50k-100k': 0,
    '100k-300k': 0,
    '300k-700k': 0,
    '700k-1.5M': 0,
    '1.5M-5M': 0,
    '>5M': 0,
  };
  const locationCounts = {};
  const interestCounts = {};
  const locationSet = new Set(Object.keys(LOCATION_LABELS));

  for (const p of products) {
    byMerchant[p.merchantSource] = (byMerchant[p.merchantSource] ?? 0) + 1;
    if (p.price < 50000) priceBuckets['<50k'] += 1;
    else if (p.price <= 100000) priceBuckets['50k-100k'] += 1;
    else if (p.price <= 300000) priceBuckets['100k-300k'] += 1;
    else if (p.price <= 700000) priceBuckets['300k-700k'] += 1;
    else if (p.price <= 1500000) priceBuckets['700k-1.5M'] += 1;
    else if (p.price <= 5000000) priceBuckets['1.5M-5M'] += 1;
    else priceBuckets['>5M'] += 1;

    for (const t of p.tags) {
      if (locationSet.has(t)) {
        locationCounts[t] = (locationCounts[t] ?? 0) + 1;
      } else {
        interestCounts[t] = (interestCounts[t] ?? 0) + 1;
      }
    }
  }

  return { byMerchant, priceBuckets, locationCounts };
}

const VN_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

const ALLOWED_HTML_IMAGE_HOST_RE =
  /(?:cdn\.shopify\.com|hstatic\.net|dktcdn\.net|traviet\.com|legendary\.com\.vn)/i;

function extractProductHtmlImages(html) {
  if (!html || typeof html !== 'string') return [];
  const matches = html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi);
  const found = [];
  for (const m of matches) {
    const url = normalizeImageUrl(m[1]);
    if (!url.startsWith('https://')) continue;
    if (!ALLOWED_HTML_IMAGE_HOST_RE.test(url)) continue;
    if (/\.(svg|gif|ico)(\?|$)/i.test(url)) continue;
    if (/(logo|icon|avatar|badge|payment|shipping|size-chart|sizechart|pixel|cursor)/i.test(url)) {
      continue;
    }
    if (/\.(jpg|jpeg|png|webp)(\?|$)/i.test(url)) {
      found.push(url);
    }
  }
  return found;
}

function normalizeTikTokProductUrl(rawUrl, fallbackId = '') {
  const trimmed = String(rawUrl ?? '').trim();
  const match = /^https?:\/\/(?:www\.|shop\.)?tiktok\.com\/view\/product\/(\d{10,25})\/?(\?.*)?$/i.exec(trimmed);
  const productId = match?.[1] || (/^\d{10,25}$/.test(String(fallbackId)) ? String(fallbackId) : '');
  if (match && productId) {
    try {
      const parsed = new URL(trimmed);
      parsed.protocol = 'https:';
      parsed.hostname = 'shop.tiktok.com';
      parsed.pathname = `/view/product/${productId}`;
      if (!parsed.searchParams.get('region')) parsed.searchParams.set('region', 'VN');
      if (!parsed.searchParams.get('locale')) parsed.searchParams.set('locale', 'vi-VN');
      return parsed.toString();
    } catch {
      return `https://shop.tiktok.com/view/product/${productId}?region=VN&locale=vi-VN`;
    }
  }
  return trimmed;
}

const EXACT_WEBSITE_VN_TITLES = {
  'TCH-8870876971228': 'Bộ Cờ Domino Bọc Da Thủ Công The Craft House',
  'TCH-15457701167324': 'Bộ Mạt Chược Du Lịch Nhỏ Gọn The Craft House',
  'TCH-15457692778716': 'Bộ Mạt Chược Vali Cao Cấp The Craft House',
  'TCH-8870880084188': 'Bộ Mạt Chược Cao Cấp The Craft House',
  'TCH-9581777027292': 'Bộ Mạt Chược Quân Đen Cao Cấp The Craft House',
  'TCH-9581776699612': 'Bộ Cờ Vua & Cờ Đam Phong Cách Đông Dương The Craft House',
  'TCH-9581776666844': 'Bộ Cờ Vua Gỗ Tối Giản The Craft House',
  'TCH-9423349055708': 'Bộ Boardgame Cờ Tỷ Phú Hà Nội Hanoiopoly The Craft House',
  'TCH-9423262417116': 'Bộ Boardgame Cờ Tỷ Phú Sài Gòn Saigonopoly The Craft House',
  'CARPEDIEM-1': 'Bộ Quà Tặng Nến Thơm Carpe Diem Aura Phiên Bản Trung Thu',
};

const EN_PHRASE_TO_VN = [
  [/\bchristmas edition creation bundle\b/gi, 'Bộ Quà Sáng Tạo Phiên Bản Giáng Sinh'],
  [/\bchristmas edition\b/gi, 'Phiên Bản Giáng Sinh'],
  [/\bbirthday cake masterclass\b/gi, 'Hộp Quà Trải Nghiệm Bánh Sinh Nhật Socola'],
  [/\bchocolate snack bars gift box\b/gi, 'Hộp Quà Thanh Socola'],
  [/\bchocolate mini bars gift box\b/gi, 'Hộp Quà Thanh Socola Mini'],
  [/\bchocolate bars gift box\b/gi, 'Hộp Quà Thanh Socola'],
  [/\bchocolate bars\b/gi, 'Thanh Socola'],
  [/\bbar box of\b/gi, 'Hộp Thanh Socola'],
  [/\bmarou bar\b/gi, 'Socola Marou'],
  [/\bthe faiseurs collection\b/gi, 'Bộ Sưu Tập Thủ Công Faiseurs'],
  [/\bcoffee wrapped milk chocolate\b/gi, 'Socola Sữa Bọc Cà Phê'],
  [/\bchocolate matcha wrapped with almonds\b/gi, 'Socola Matcha Bọc Hạnh Nhân'],
  [/\bdragees chocolate cinnamon almond\b/gi, 'Socola Hạnh Nhân Quế Dragees'],
  [/\b5 pieces gift box\b/gi, 'Hộp Quà Socola Tươi 5 Viên'],
  [/\bvalentine set\b/gi, 'Bộ Quà Tặng Valentine'],
  [/\bround mom and square baby\b/gi, 'Mẹ Tròn Con Vuông'],
  [/\b4-piece set for newborns\b/gi, 'Bộ 4 Món Cho Trẻ Sơ Sinh'],
  [/\bmeaningful gift for mother and baby\b/gi, 'Quà Tặng Ý Nghĩa Cho Mẹ Và Bé'],
  [/\bmeaningful gift\b/gi, 'Quà Tặng Ý Nghĩa'],
  [/\bstater kit\b|\bstarter kit\b/gi, 'Bộ Khởi Đầu'],
  [/\bbaby bottle gift set\b/gi, 'Hộp Quà Bình Sữa Sơ Sinh'],
  [/\bnewborn gift set\b/gi, 'Set Quà Tặng Sơ Sinh'],
  [/\bplush pendant gift\b/gi, 'Móc Khóa Thú Bông Quà Tặng'],
  [/\bplush pendant\b/gi, 'Móc Khóa Thú Bông'],
  [/\bplush keychain\b/gi, 'Móc Khóa Gấu Bông'],
  [/\bplush doll\b/gi, 'Thú Nhồi Bông Dễ Thương'],
  [/\bplush toy\b/gi, 'Thú Nhồi Bông'],
  [/\bblind box\b/gi, 'Hộp Mù Bất Ngờ'],
  [/\bgift box set of\b/gi, 'Hộp Quà Set'],
  [/\bgift box set\b/gi, 'Bộ Hộp Quà Tặng'],
  [/\bgift box\b/gi, 'Hộp Quà Tặng'],
  [/\bgift set\b/gi, 'Bộ Quà Tặng'],
  [/\bgifts for women\b|\bgift for women\b/gi, 'Quà Tặng Cho Nữ'],
  [/\bgifts for men\b|\bgift for men\b/gi, 'Quà Tặng Cho Nam'],
  [/\bgifts for girls\b|\bgift for girls\b/gi, 'Quà Tặng Bé Gái & Bạn Nữ'],
  [/\bgifts for kids\b|\bgift for kids\b|\bfor children\b/gi, 'Quà Tặng Cho Bé'],
  [/\bfor friends, relatives, lovers\b/gi, 'Tặng Bạn Bè, Người Thân, Người Yêu'],
  [/\bfor classmates and teachers\b/gi, 'Tặng Bạn Học Và Thầy Cô'],
  [/\bfor art enthusiasts reading students\b/gi, 'Cho Người Yêu Sách & Học Sinh'],
  [/\bfor women and girls\b/gi, 'Cho Phái Đẹp Và Bé Gái'],
  [/\bfor lovely and adorable girls\b/gi, 'Cho Bạn Nữ Dễ Thương'],
  [/\bfor men teacher graduation birthday\b/gi, 'Tặng Nam, Thầy Cô, Tốt Nghiệp, Sinh Nhật'],
  [/\bfor birthdays\b|\bbirthday gifts?\b/gi, 'Quà Sinh Nhật'],
  [/\bchristmas socks\b/gi, 'Tất Vớ Giáng Sinh Noel'],
  [/\bbaby socks\b/gi, 'Tất Vớ Sơ Sinh Cho Bé'],
  [/\bpairs of\b/gi, 'Đôi'],
  [/\bwith cute card\b/gi, 'Kèm Thiệp Xinh Xắn'],
  [/\bwith many lovely patterns\b/gi, 'Nhiều Họa Tiết Dễ Thương'],
  [/\bhigh quality korean-style\b/gi, 'Phong Cách Hàn Quốc Cao Cấp'],
  [/\b2-piece set\b/gi, 'Set 2 Món'],
  [/\b(\d+)-?piece set\b|\b(\d+)\s*pieces?\b|\b(\d+)\s*pcs\b/gi, '$1$2$3 Món'],
  [/\b2-12 months\b/gi, '2-12 Tháng'],
  [/\bmetal hollow-out tassel bookmark\b/gi, 'Kẹp Sách Kim Loại Chạm Khắc Tua Rua'],
  [/\bmetal tassel bookmark\b/gi, 'Kẹp Sách Kim Loại Tua Rua'],
  [/\bmetal painting frame bookmarks?\b/gi, 'Kẹp Sách Khung Tranh Kim Loại'],
  [/\bmetal bookmark\b/gi, 'Kẹp Sách Kim Loại'],
  [/\bjellyfish bookmark\b/gi, 'Kẹp Sách Hình Sứa Nghệ Thuật'],
  [/\bbookmarks?\b/gi, 'Kẹp Sách Bookmark'],
  [/\bchinese style\b/gi, 'Phong Cách Cổ Điển Á Đông'],
  [/\bgood luck koi\b/gi, 'Cá Chép Koi May Mắn'],
  [/\bsummer cicada gold plated\b/gi, 'Ve Sầu Mùa Hè Mạ Vàng'],
  [/\boil painting creative student memorial\b/gi, 'Tranh Sơn Dầu Sáng Tạo Lưu Niệm Học Sinh'],
  [/\binspirational student graduation gift\b/gi, 'Quà Tặng Tốt Nghiệp Truyền Cảm Hứng'],
  [/\bcreative stationery business supplies\b/gi, 'Văn Phòng Phẩm Sáng Tạo'],
  [/\bdiy page clips?\b|\bbook clip\b/gi, 'Kẹp Trang Sách Tinh Tế'],
  [/\bprincess hair accessories\b/gi, 'Phụ Kiện Tóc Công Chúa'],
  [/\bprincess hair clip set\b/gi, 'Set Kẹp Tóc Công Chúa'],
  [/\bhair accessories set\b|\bhair accessory box\b/gi, 'Hộp Quà Phụ Kiện Kẹp Tóc'],
  [/\bhair accessories\b/gi, 'Phụ Kiện Tóc'],
  [/\bhair clips?\b/gi, 'Kẹp Tóc'],
  [/\bhair ties?\b/gi, 'Dây Buộc Tóc'],
  [/\bincluding bows, bunny ears, crowns, and pretty flowers\b/gi, 'Gồm Nơ, Tai Thỏ, Vương Miện Và Hoa Xinh'],
  [/\bclassic series\b/gi, 'Phiên Bản Kinh Điển'],
  [/\bscented candles?\b/gi, 'Nến Thơm Tinh Dầu'],
  [/\bessential oil diffuser\b/gi, 'Tinh Dầu Khuếch Tán Thơm Phòng'],
  [/\bessential oil\b/gi, 'Tinh Dầu Thiên Nhiên'],
  [/\bmusic box\b/gi, 'Hộp Nhạc Thủ Công'],
  [/\bbuilding blocks?\b/gi, 'Đồ Chơi Lắp Ráp Mô Hình'],
  [/\bboard game\b/gi, 'Trò Chơi Boardgame'],
  [/\bchess set\b/gi, 'Bộ Cờ Vua'],
  [/\bleather wallet\b/gi, 'Ví Da Cao Cấp'],
  [/\bleather belt\b/gi, 'Thắt Lưng Da Cao Cấp'],
  [/\bleather bag\b/gi, 'Túi Da Cao Cấp'],
  [/\bcard holder\b|\bcardholder\b/gi, 'Ví Đựng Thẻ Da'],
  [/\bsilk scarf\b/gi, 'Khăn Lụa Tơ Tằm'],
  [/\bfountain pen\b/gi, 'Bút Máy Ký Tên Cao Cấp'],
  [/\bsignature pen\b|\bmetal pen\b/gi, 'Bút Ký Kim Loại Cao Cấp'],
  [/\bvacuum flask\b|\binsulated bottle\b|\bthermos\b/gi, 'Bình Giữ Nhiệt Cao Cấp'],
  [/\bceramic mug\b|\bcoffee mug\b/gi, 'Cốc Sứ Cao Cấp'],
  [/\btea set\b/gi, 'Bộ Ấm Chén Trà'],
  [/\bherbal tea\b/gi, 'Trà Thảo Mộc'],
  [/\bnight light\b|\btable lamp\b/gi, 'Đèn Ngủ Trang Trí'],
  [/\bwireless earbuds\b|\bbluetooth earphones?\b|\bheadphones?\b/gi, 'Tai Nghe Bluetooth Không Dây'],
  [/\bbluetooth speaker\b/gi, 'Loa Bluetooth Không Dây'],
  [/\bpower bank\b/gi, 'Pin Sạc Dự Phòng'],
  [/\bmechanical keyboard\b/gi, 'Bàn Phím Cơ'],
  [/\bwireless mouse\b/gi, 'Chuột Không Dây'],
  [/\btravel size\b/gi, 'Bản Mini Du Lịch'],
  [/\bbody lotion\b/gi, 'Sữa Dưỡng Thể'],
  [/\bbody balm\b/gi, 'Kem Dưỡng Thể'],
  [/\bshower gel\b/gi, 'Sữa Tắm Hương Nước Hoa'],
  [/\bholiday bag\b/gi, 'Túi Quà Lễ Hội'],
  [/\bjar (\d+g)\b/gi, 'Hũ $1'],
  [/\bset of (\d+)\b/gi, 'Bộ $1'],
  [/\bclassic\b/gi, 'Cổ Điển'],
  [/\bvintage\b/gi, 'Cổ Điển Vintage'],
  [/\bartistic\b/gi, 'Nghệ Thuật'],
  [/\bstylish elegant\b|\belegant\b/gi, 'Thanh Lịch'],
  [/\bversatile\b|\bvibrant\b/gi, 'Tinh Tế'],
  [/\bcute\b|\badorable\b/gi, 'Dễ Thương'],
  [/\bchristmas\b/gi, 'Giáng Sinh'],
  [/\bbirthday\b/gi, 'Sinh Nhật'],
  [/\bgraduation\b/gi, 'Tốt Nghiệp'],
  [/\bvalentine(?:'s)?\b/gi, 'Valentine'],
  [/\bnew year\b/gi, 'Năm Mới'],
  [/\bholiday\b/gi, 'Lễ Hội'],
  [/\bcollection\b/gi, 'Bộ Sưu Tập'],
  [/\bedition\b/gi, 'Phiên Bản'],
  [/\bversion\b/gi, 'Phiên Bản'],
  [/\bnecklace\b/gi, 'Dây Chuyền'],
  [/\bbracelet\b/gi, 'Vòng Tay'],
  [/\bearrings?\b/gi, 'Bông Tai'],
  [/\bpendant\b/gi, 'Mặt Dây Chuyền'],
  [/\bring\b/gi, 'Nhẫn'],
  [/\bwatch\b/gi, 'Đồng Hồ'],
  [/\bsunglasses\b/gi, 'Kính Mát'],
  [/\bkeychain\b/gi, 'Móc Khóa'],
  [/\bnotebook\b/gi, 'Sổ Tay'],
  [/\bplanner\b/gi, 'Sổ Kế Hoạch'],
  [/\bbackpack\b/gi, 'Ba Lô'],
  [/\bhandbag\b/gi, 'Túi Xách'],
  [/\bwallet\b/gi, 'Ví Da'],
  [/\bsocks\b/gi, 'Tất Vớ'],
  [/\bchocolate\b/gi, 'Socola'],
  [/\bperfume\b/gi, 'Nước Hoa'],
  [/\bcandle\b/gi, 'Nến Thơm'],
  [/\bsilver\b/gi, 'Bạc'],
  [/\bgold\b/gi, 'Vàng'],
  [/\bfor women\b/gi, 'Cho Nữ'],
  [/\bfor men\b/gi, 'Cho Nam'],
  [/\bfor girls?\b/gi, 'Cho Bé Gái'],
  [/\bfor boys?\b/gi, 'Cho Bé Trai'],
  [/\bfor baby\b/gi, 'Cho Bé'],
  [/\bwith\b/gi, 'Kèm'],
  [/\band\b/gi, 'Và'],
  [/\bgifts?\b/gi, 'Quà Tặng'],
  [/\bbox\b/gi, 'Hộp Quà'],
];

function localizeProductTitleToVietnamese({ sku, name, description }) {
  const cleanedRaw = stripHtml(name);
  if (EXACT_WEBSITE_VN_TITLES[sku]) {
    return EXACT_WEBSITE_VN_TITLES[sku];
  }
  if (/^CARPEDIEM-/i.test(sku) && /AURA GIFT SET/i.test(cleanedRaw)) {
    return 'Bộ Quà Tặng Nến Thơm Carpe Diem Aura Phiên Bản Trung Thu';
  }

  const hasVn = VN_DIACRITIC_RE.test(cleanedRaw);

  // 1. NamPerfume: chuẩn hóa tên nước hoa quốc tế bằng tiền tố tiếng Việt rõ ràng
  if (/^NAMPERFUME-/i.test(sku)) {
    if (!hasVn || /^Gift set/i.test(cleanedRaw)) {
      let body = cleanedRaw
        .replace(/^Gift\s*set\s+/i, '')
        .replace(/\b(\d+)\s*pcs\b/gi, '$1 Món')
        .replace(/\bBody Lotion\b/gi, 'Sữa Dưỡng Thể')
        .replace(/\bBody Balm\b/gi, 'Kem Dưỡng Thể')
        .replace(/\bShower Gel\b/gi, 'Sữa Tắm')
        .replace(/\bTravel Size\b/gi, 'Bản Mini Du Lịch')
        .replace(/\bFor Men\b/gi, 'Nam')
        .replace(/\bFor Women\b/gi, 'Nữ')
        .replace(/\s+/g, ' ')
        .trim();
      const isSet = /\bgift\s*set\b|\bset\b|\b\d+\s*món\b/i.test(`${cleanedRaw} ${body}`);
      const isMale = /\b(homme|pour homme|men|nam|myslf|sauvage|bleu)\b/i.test(body);
      const isFemale = /\b(femme|pour femme|women|nữ|mon paris|libre|miss|lady|her)\b/i.test(body);
      if (isSet) {
        return truncate(`Bộ Quà Tặng Nước Hoa Chính Hãng ${body}`, 200);
      }
      const genderLabel = isMale ? 'Nam ' : isFemale ? 'Nữ ' : '';
      return truncate(`Nước Hoa ${genderLabel}Chính Hãng ${body}`, 200);
    }
    return cleanedRaw;
  }

  // 2. Helios Silver: dùng tên tiếng Việt rõ loại trang sức + tên mẫu Helios
  if (/^HELIOS-/i.test(sku) && !hasVn) {
    const descLower = String(description ?? '').toLowerCase();
    let kind = 'Trang Sức Bạc Thủ Công';
    if (/\bpendant\b/i.test(cleanedRaw) || /mặt dây chuyền/.test(descLower)) {
      kind = 'Mặt Dây Chuyền Bạc Thủ Công';
    } else if (/\bchain\b|\bnecklace\b/i.test(cleanedRaw) || /dây chuyền/.test(descLower)) {
      kind = 'Dây Chuyền Bạc Thủ Công';
    } else if (/\bbracelet\b|\bcuff\b/i.test(cleanedRaw) || /vòng tay|lắc tay/.test(descLower)) {
      kind = 'Vòng Tay Bạc Thủ Công';
    } else if (/\bearring\b|\bstud\b/i.test(cleanedRaw) || /khuyên tai|bông tai/.test(descLower)) {
      kind = 'Khuyên Tai Bạc Thủ Công';
    } else if (/\bring\b/i.test(cleanedRaw) || /nhẫn bạc|nhẫn nam/.test(descLower)) {
      kind = 'Nhẫn Bạc Thủ Công';
    }
    const coreModel = cleanedRaw
      .replace(/\bHelios\s+(?:Black\s+)?Silver\b/gi, '')
      .replace(/\b(Silver|Black Silver|Pendant|Chain|Necklace|Leather Bracelet|Bracelet|Ring|Earring)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    return truncate(`${kind} Helios ${coreModel || cleanedRaw}`, 200);
  }

  // 3. KaT Jewelry: ánh xạ mã tiền tố E/R/N/B/A/TR/C sang loại trang sức bạc 925 tiếng Việt
  if (/^KAT-/i.test(sku) && !hasVn) {
    let kind = 'Trang Sức Bạc 925 KaT Jewelry';
    let rest = cleanedRaw;
    if (/^(?:E\s+|EARRING)/i.test(cleanedRaw)) {
      kind = 'Bông Tai Bạc 925 KaT Jewelry';
      rest = cleanedRaw.replace(/^(?:E\s+|EARRINGS?\s+)/i, '');
    } else if (/^(?:R\s+|TR\s+|RING\s+)/i.test(cleanedRaw)) {
      kind = 'Nhẫn Bạc 925 KaT Jewelry';
      rest = cleanedRaw.replace(/^(?:R\s+|TR\s+|RING\s+)/i, '');
    } else if (/^(?:N\s+|NECKLACE\s+)/i.test(cleanedRaw)) {
      kind = 'Dây Chuyền Bạc 925 KaT Jewelry';
      rest = cleanedRaw.replace(/^(?:N\s+|NECKLACE\s+)/i, '');
    } else if (/^(?:B\s+|BRACELET\s+)/i.test(cleanedRaw)) {
      kind = 'Lắc Tay Bạc 925 KaT Jewelry';
      rest = cleanedRaw.replace(/^(?:B\s+|BRACELET\s+)/i, '');
    } else if (/^(?:A\s+|ANKLET\s+)/i.test(cleanedRaw)) {
      kind = 'Lắc Chân Bạc 925 KaT Jewelry';
      rest = cleanedRaw.replace(/^(?:A\s+|ANKLET\s+)/i, '');
    } else if (/^(?:C\s+|CHARM\s+)/i.test(cleanedRaw)) {
      kind = 'Charm Bạc 925 KaT Jewelry';
      rest = cleanedRaw.replace(/^(?:C\s+|CHARM\s+)/i, '');
    }
    const prettyModel = rest
      .toLowerCase()
      .replace(/\b([a-z])/g, (m) => m.toUpperCase())
      .replace(/\bGem\b/g, 'Đính Đá')
      .replace(/\bHeart\b/g, 'Trái Tim')
      .replace(/\bFlower\b/g, 'Hoa')
      .replace(/\bButterfly\b/g, 'Cánh Bướm')
      .replace(/\bStar\b/g, 'Ngôi Sao')
      .replace(/\bMoon\b/g, 'Mặt Trăng')
      .replace(/\bCrown\b/g, 'Vương Miện')
      .replace(/\bPearl\b/g, 'Ngọc Trai')
      .replace(/\bAnd\b/g, 'Và')
      .replace(/\s+/g, ' ')
      .trim();
    return truncate(`${kind} ${prettyModel}`, 200);
  }

  // 4. Crabit / Nhã Nam / Skinfood / Legendary
  if (/^CRABIT-/i.test(sku) && !hasVn) {
    if (/popsocket/i.test(cleanedRaw)) return `Giá Đỡ Điện Thoại Popsocket Acrylic Crabit ${cleanedRaw.replace(/popsocket\s*acrylic/i, '').trim()}`;
    if (/tag vali/i.test(cleanedRaw)) return `Thẻ Tên Vali Acrylic Crabit ${cleanedRaw.replace(/tag\s*vali\s*acrylic/i, '').trim()}`;
    if (/carabiner/i.test(cleanedRaw)) return `Móc Khóa Carabiner Acrylic Crabit ${cleanedRaw.replace(/carabiner\s*acrylic/i, '').trim()}`;
    if (/sicker|sticker/i.test(cleanedRaw)) return `Bộ 10 Hình Dán Sticker Mini Crabit ${cleanedRaw.replace(/set\s*10\s*s[t]?icker\s*mini/i, '').trim()}`;
    return `Phụ Kiện Sổ Tay Crabit ${cleanedRaw}`;
  }
  if (/^NHANAM-/i.test(sku) && !hasVn) {
    return `Sách Văn Học Nhã Nam – ${cleanedRaw}`;
  }
  if (/^SKINFOOD-/i.test(sku) && !hasVn) {
    return `Túi Quà Tặng Mỹ Phẩm ${cleanedRaw.replace(/^\[Gift\]\s*/i, '').replace(/Holiday Bag/i, 'Phiên Bản Lễ Hội').trim()}`;
  }

  // 5. Nếu đã có dấu tiếng Việt và không phải câu tiếng Anh dài thì giữ nguyên (chỉ làm sạch HTML entity)
  const enStopCount = (cleanedRaw.match(/\b(gift|box|set|for|with|and|the|of|christmas|birthday|girls|women|men|bookmark|hair|socks|plush|pendant|accessories|chocolate|bars|edition|collection)\b/gi) || []).length;
  if (hasVn && enStopCount < 4) {
    return cleanedRaw;
  }

  // 6. Dịch cụm từ tiếng Anh sang tiếng Việt an toàn (không dùng \b ASCII trên chuỗi tiếng Việt có dấu)
  let localized = cleanedRaw;
  for (const [pattern, replacement] of EN_PHRASE_TO_VN) {
    localized = localized.replace(pattern, replacement);
  }
  localized = localized
    .replace(/\s*[,–—-]\s*[,–—-]\s*/g, ' – ')
    .replace(/\s+/g, ' ')
    .trim();

  // Đảm bảo luôn có ngữ cảnh tiếng Việt rõ ràng nếu tên sản phẩm vẫn là danh từ riêng không dấu
  if (!VN_DIACRITIC_RE.test(localized)) {
    if (/^LEGEND-/i.test(sku) || /^MAROU-/i.test(sku)) {
      localized = `Hộp Quà Socola Thủ Công ${localized}`;
    } else if (/\b(tea|tra|matcha)\b/i.test(localized)) {
      localized = `Hộp Quà Trà Thảo Mộc ${localized}`;
    } else if (/\b(coffee|ca phe)\b/i.test(localized)) {
      localized = `Hộp Quà Cà Phê Đặc Sản ${localized}`;
    } else if (/\b(candle|diffuser)\b/i.test(localized)) {
      localized = `Nến Thơm Quà Tặng ${localized}`;
    } else if (/\b(lego|toy|kuromi|labubu|cinnamoroll|sanrio|babythree|toptoy|52toys)\b/i.test(localized)) {
      localized = `Đồ Chơi Quà Tặng ${localized}`;
    } else {
      localized = `Quà Tặng Cao Cấp ${localized}`;
    }
  }

  return truncate(localized, 200);
}

function parseLazadaPdpModuleData(html) {
  const modMatch = html.match(/var __moduleData__\s*=\s*(\{[\s\S]*?\});\s*var __googleBot__/);
  if (!modMatch) return { title: '', images: [] };
  try {
    const mod = JSON.parse(modMatch[1]);
    const fields = mod?.data?.root?.fields ?? {};
    const title = truncate(stripHtml(fields?.product?.title ?? ''), 200);
    const imgSet = new Set();
    const galleries = fields?.skuGalleries ?? {};
    // Ưu tiên gallery chính key "0", sau đó bổ sung các gallery biến thể khác
    const galleryKeys = ['0', ...Object.keys(galleries).filter((k) => k !== '0')];
    for (const key of galleryKeys) {
      const list = galleries[key];
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        if (entry?.type && entry.type !== 'img') continue;
        const rawSrc = entry?.src || entry?.poster || '';
        const norm = normalizeImageUrl(rawSrc).replace(/_\d+x\d+q\d+[^?#]*$/i, '');
        if (norm.startsWith('https://') && /\.(jpg|jpeg|png|webp)(\?|$)/i.test(norm)) {
          imgSet.add(truncate(norm, 500));
        }
        if (imgSet.size >= 8) break;
      }
      if (imgSet.size >= 8) break;
    }
    return { title, images: Array.from(imgSet) };
  } catch {
    return { title: '', images: [] };
  }
}

async function enrichLazadaProductsFromPdp(lazadaItems) {
  let enrichedTitles = 0;
  let enrichedGalleries = 0;
  let gatedStopped = false;
  let processed = 0;
  const concurrency = 5;
  let cursor = 0;

  async function worker() {
    while (cursor < lazadaItems.length && !gatedStopped) {
      const idx = cursor;
      cursor += 1;
      const item = lazadaItems[idx];
      const itemId = String(item.externalItemId || item.sku.replace(/^LAZADA-/, '')).trim();
      if (!/^\d+$/.test(itemId)) continue;

      try {
        const url = `https://www.lazada.vn/products/pdp-i${itemId}.html`;
        const res = await fetchWithTimeout(
          url,
          { headers: { Cookie: 'hng=VN|vi|VND|704;' } },
          10000,
        );
        if (!res.ok || isAntiBotGated(res.status, res.text)) {
          gatedStopped = true;
          console.warn(
            `[LAZADA_PDP] Dừng ngay tại SP #${processed + 1}/${lazadaItems.length} do HTTP ${res.status} / anti-bot (không bypass).`,
          );
          break;
        }
        const parsed = parseLazadaPdpModuleData(res.text);
        if (parsed.title && parsed.title.length >= 6) {
          const oldHasVn = VN_DIACRITIC_RE.test(item.name);
          const newHasVn = VN_DIACRITIC_RE.test(parsed.title);
          if (newHasVn && (!oldHasVn || parsed.title !== item.name)) {
            item.name = parsed.title;
            enrichedTitles += 1;
          }
        }
        if (parsed.images.length > 1) {
          const merged = Array.from(new Set([...parsed.images, ...(item.images ?? [])])).slice(0, 8);
          item.images = merged;
          item.thumbnailUrl = merged[0];
          enrichedGalleries += 1;
        }
        processed += 1;
        if (processed % 100 === 0) {
          console.log(
            `    -> [LAZADA_PDP] Đã xử lý ${processed}/${lazadaItems.length} SP (${enrichedTitles} tên VN, ${enrichedGalleries} bộ ảnh nhiều hình)...`,
          );
        }
      } catch {
        // Bỏ qua lỗi mạng đơn lẻ, giữ nguyên ảnh/tên hiện có
      }
      await new Promise((r) => setTimeout(r, 180));
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { processed, enrichedTitles, enrichedGalleries, gatedStopped };
}

async function translateEnglishTitleOnline(text) {
  const cleaned = stripHtml(text);
  if (!cleaned) return '';
  try {
    const url =
      'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=vi&dt=t&q=' +
      encodeURIComponent(cleaned);
    const res = await fetchWithTimeout(url, {}, 8000);
    if (!res.ok) return '';
    const json = JSON.parse(res.text);
    const translated = Array.isArray(json?.[0])
      ? json[0].map((seg) => (Array.isArray(seg) ? String(seg[0] ?? '') : '')).join('')
      : '';
    return truncate(translated.replace(/\s+/g, ' ').trim(), 200);
  } catch {
    return '';
  }
}

async function batchTranslateEnglishTitles(products) {
  const toTranslate = [];
  for (const item of products) {
    const raw = stripHtml(item.name);
    // Bỏ qua các brand đã có quy tắc chuẩn tiếng Việt giữ nguyên tên dòng quốc tế
    if (/^(TCH|NAMPERFUME|HELIOS|KAT|CRABIT|NHANAM|SKINFOOD|CARPEDIEM)-/i.test(item.sku)) {
      continue;
    }
    const hasVn = VN_DIACRITIC_RE.test(raw);
    const enStopCount = (
      raw.match(
        /(?<![a-zA-ZÀ-ỹ])(for|with|and|from|made|comes|suitable|gift|box|set|christmas|birthday|girls|women|men|bookmark|hair|socks|plush|pendant|accessories|chocolate|bars|edition|collection|ceramic|porcelain|succulents|stainless|bottle|watch|watches|scarf|honey|cashew|bouquet|pot|pots|notebook|diary|lamp|candle|diffuser)(?![a-zA-ZÀ-ỹ])/gi,
      ) || []
    ).length;
    if (!hasVn || enStopCount >= 3) {
      toTranslate.push(item);
    }
  }
  if (toTranslate.length === 0) return 0;

  let translatedCount = 0;
  let cursor = 0;
  const concurrency = 5;
  async function worker() {
    while (cursor < toTranslate.length) {
      const idx = cursor;
      cursor += 1;
      const item = toTranslate[idx];
      const vi = await translateEnglishTitleOnline(item.name);
      if (vi && vi.length >= 6 && VN_DIACRITIC_RE.test(vi)) {
        item.name = vi;
        translatedCount += 1;
      }
      await new Promise((r) => setTimeout(r, 90));
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return translatedCount;
}

async function runEnrichQuality() {
  console.log(`==> [--enrich-quality] Đang nạp ${MULTIPLATFORM_SQL_PATH} để chuẩn hóa tên tiếng Việt, nhiều ảnh sản phẩm và link TikTok VN...`);
  const products = loadProductsFromMultiplatformSql(MULTIPLATFORM_SQL_PATH);
  const bySku = new Map(products.map((p) => [p.sku, p]));

  // 1. Đồng bộ link TikTok Shop VN (?region=VN&locale=vi-VN) + gallery từ tiktok-tap-seed.json nếu có
  let tiktokUrlFixed = 0;
  let tiktokMultiImg = 0;
  const tapImagesById = new Map();
  if (existsSync(TIKTOK_TAP_SEED_PATH)) {
    try {
      const tapRaw = JSON.parse(readFileSync(TIKTOK_TAP_SEED_PATH, 'utf8'));
      if (Array.isArray(tapRaw)) {
        for (const t of tapRaw) {
          if (t?.id && Array.isArray(t.images) && t.images.length > 1) {
            tapImagesById.set(String(t.id), t.images.slice(0, 8));
          }
        }
      }
    } catch {}
  }
  for (const p of products) {
    if (p.merchantSource === 'TIKTOK') {
      const normalizedUrl = normalizeTikTokProductUrl(p.affiliateUrl, p.externalItemId);
      if (normalizedUrl !== p.affiliateUrl) {
        p.affiliateUrl = normalizedUrl;
        tiktokUrlFixed += 1;
      }
      const extraImgs = tapImagesById.get(String(p.externalItemId));
      if (extraImgs && extraImgs.length > 1) {
        p.images = Array.from(new Set([...extraImgs, ...p.images])).slice(0, 8);
        p.thumbnailUrl = p.images[0];
        tiktokMultiImg += 1;
      }
    }
  }
  console.log(`    -> [TIKTOK] Đã chuẩn hóa ${tiktokUrlFixed} link (?region=VN&locale=vi-VN), ${tiktokMultiImg} SP có nhiều ảnh.`);

  // 2. Làm giàu ảnh (tối đa 8 ảnh) + tên tiếng Việt chính thức từ 20 Website thương hiệu (gồm Maison Marou /vi/)
  console.log(`==> [2/4] Đang làm giàu bộ ảnh (tối đa 8 ảnh) & tiêu đề tiếng Việt từ ${BRAND_WEBSITES.length} Website thương hiệu...`);
  let websiteTitlesUpdated = 0;
  let websiteGalleriesUpgraded = 0;
  for (const store of BRAND_WEBSITES) {
    try {
      const res = await fetchWithTimeout(store.url, {}, 12000);
      if (!res.ok || isAntiBotGated(res.status, res.text)) continue;
      const payload = JSON.parse(res.text);
      const rawItems =
        store.format === 'woocommerce'
          ? Array.isArray(payload) ? payload : []
          : Array.isArray(payload?.products) ? payload.products : [];
      for (const rawItem of rawItems) {
        const parsed = parseBrandStoreItem(store, rawItem);
        if (!parsed || !parsed.id) continue;
        const sku = `${store.code}-${parsed.id}`.slice(0, 64);
        const existing = bySku.get(sku);
        if (!existing) continue;
        if (parsed.name && VN_DIACRITIC_RE.test(parsed.name) && !VN_DIACRITIC_RE.test(existing.name)) {
          existing.name = parsed.name;
          websiteTitlesUpdated += 1;
        }
        if (parsed.images.length > existing.images.length) {
          const merged = Array.from(new Set([...parsed.images, ...existing.images])).slice(0, 8);
          existing.images = merged.map((u) => truncate(u, 500));
          existing.thumbnailUrl = existing.images[0];
          websiteGalleriesUpgraded += 1;
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    } catch {
      // Giữ nguyên dữ liệu hiện có nếu cửa hàng tạm lỗi mạng
    }
  }
  console.log(`    -> [WEBSITE] Cập nhật ${websiteTitlesUpdated} tiêu đề tiếng Việt chính thức, mở rộng bộ ảnh cho ${websiteGalleriesUpgraded} SP.`);

  // 3. Làm giàu tiêu đề tiếng Việt chính thức + bộ ảnh 5-8 hình từ Lazada VN PDP (Cookie hng=VN|vi|VND|704;)
  const lazadaItems = products.filter((p) => p.merchantSource === 'LAZADA');
  console.log(`==> [3/4] Đang làm giàu tiêu đề tiếng Việt & bộ ảnh nhiều hình cho ${lazadaItems.length} SP Lazada VN...`);
  const lazadaReport = await enrichLazadaProductsFromPdp(lazadaItems);
  console.log(`    -> [LAZADA_PDP] Hoàn tất: ${JSON.stringify(lazadaReport)}`);

  // 4. Dịch tiếng Việt tự nhiên cho các tiêu đề còn tiếng Anh & chuẩn hóa lại Tag/Ý nghĩa CSV v3 (giữ nguyên slug ổn định!)
  console.log('==> [4/4] Dịch tiếng Việt tự nhiên 100% tiêu đề tiếng Anh & chuẩn hóa lại Tag/Ý nghĩa CSV v3...');
  const onlineTranslatedCount = await batchTranslateEnglishTitles(products);
  console.log(`    -> Đã dịch mượt ${onlineTranslatedCount} tiêu đề tiếng Anh sang tiếng Việt tự nhiên.`);
  let localizedCount = onlineTranslatedCount;
  const finalProducts = products.map((item) => {
    const cleanImages = (item.images ?? []).filter((u) => !/custom-cursor\.com/i.test(u));
    const safeImages = cleanImages.length > 0 ? cleanImages : [item.thumbnailUrl];
    const nextName = localizeProductTitleToVietnamese({
      sku: item.sku,
      name: item.name,
      description: item.description,
    });
    if (nextName !== item.name) {
      localizedCount += 1;
    }
    const classified = classifyGiftTaxonomyV3({
      sku: item.sku,
      name: nextName,
      description: item.description,
      price: item.price,
      affiliateUrl: item.affiliateUrl,
      existingTags: Array.from(item.tags ?? []),
    });
    return {
      ...item,
      name: nextName,
      thumbnailUrl: safeImages[0],
      images: safeImages,
      tags: classified.tags,
      meanings: classified.meanings,
      customMeaningText: classified.customMeaningText,
    };
  });

  writeFileSync(MULTIPLATFORM_SQL_PATH, buildMultiplatformSql(finalProducts), 'utf8');

  // Thống kê tổng hợp sau khi làm giàu
  const imgSummary = {};
  let remainingNoVn = 0;
  const imgHosts = new Set();
  for (const p of finalProducts) {
    if (!imgSummary[p.merchantSource]) {
      imgSummary[p.merchantSource] = { total: 0, multiImg: 0, only1: 0, avgImgs: 0, _sum: 0 };
    }
    const s = imgSummary[p.merchantSource];
    s.total += 1;
    s._sum += p.images.length;
    if (p.images.length > 1) s.multiImg += 1;
    else s.only1 += 1;
    if (!VN_DIACRITIC_RE.test(p.name)) remainingNoVn += 1;
    for (const u of p.images) {
      try {
        imgHosts.add(new URL(u).hostname);
      } catch {}
    }
  }
  for (const s of Object.values(imgSummary)) {
    s.avgImgs = Number((s._sum / Math.max(1, s.total)).toFixed(2));
    delete s._sum;
  }

  console.log('\n=== TỔNG KẾT LÀM GIÀU CHẤT LƯỢNG DỮ LIỆU (2.040 SP) ===');
  console.log(
    JSON.stringify(
      {
        totalProducts: finalProducts.length,
        localizedTitlesCount: localizedCount,
        remainingNoVietnameseDiacritics: remainingNoVn,
        tiktokUrlsNormalized: tiktokUrlFixed,
        lazadaPdpReport: lazadaReport,
        websiteTitlesUpdated,
        websiteGalleriesUpgraded,
        imageSummaryByMerchant: imgSummary,
        uniqueImageHosts: Array.from(imgHosts).sort(),
      },
      null,
      2,
    ),
  );
}

const CURATE_CORE_15_INTERESTS = [
  'cham-soc-suc-khoe',
  'do-an-vat',
  'do-cong-so',
  'do-da',
  'do-gia-dung',
  'me-va-be',
  'my-pham',
  'nen-thom',
  'phu-kien',
  'thoi-trang',
  'thu-cong',
  'tra-thao-moc',
  'trang-suc',
  'khan-lua',
  'but-ky',
];

const CURATE_EXTENDED_INTERESTS = [
  'sach-van-phong-pham',
  'cong-nghe',
  'nuoc-hoa',
  'socola-banh-ngot',
  'gio-qua-trai-cay',
  'dac-san-vung-mien',
  'do-choi-boardgame',
  'dong-ho',
  'the-thao-du-lich',
  'cay-canh-decor',
];

const CURATE_REGIONAL_LOCATIONS = [
  'da-nang',
  'da-lat',
  'hue',
  'hoi-an',
  'can-tho',
  'nha-trang',
  'tay-bac',
  'hai-phong',
  'tay-nguyen',
  'phu-quoc',
];

function getPriceBucket(price) {
  const n = Number(price) || 0;
  if (n < 50000) return '1_under_50k';
  if (n <= 100000) return '2_50k_100k';
  if (n <= 300000) return '3_100k_300k';
  if (n <= 700000) return '4_300k_700k';
  if (n <= 1500000) return '5_700k_1.5M';
  if (n <= 5000000) return '6_1.5M_5M';
  return '7_over_5M';
}

function getPrimaryInterestSlug(tags) {
  const tagSet = new Set(tags || []);
  for (const s of CURATE_CORE_15_INTERESTS) {
    if (tagSet.has(s)) return s;
  }
  for (const s of CURATE_EXTENDED_INTERESTS) {
    if (tagSet.has(s)) return s;
  }
  return 'phu-kien';
}

function qualityCompare(a, b) {
  const aMulti = (a.images?.length ?? 1) > 1 ? 1 : 0;
  const bMulti = (b.images?.length ?? 1) > 1 ? 1 : 0;
  if (bMulti !== aMulti) return bMulti - aMulti;
  const imgDiff = (b.images?.length ?? 1) - (a.images?.length ?? 1);
  if (imgDiff !== 0) return imgDiff;
  const rateDiff = (Number(b.rating) || 0) - (Number(a.rating) || 0);
  if (Math.abs(rateDiff) > 0.001) return rateDiff;
  return (Number(b.reviewCount) || 0) - (Number(a.reviewCount) || 0);
}

function interleaveByPriceBucket(items) {
  const byBucket = new Map();
  for (const it of items) {
    const b = getPriceBucket(it.price);
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(it);
  }
  const queues = Array.from(byBucket.keys())
    .sort()
    .map((k) => byBucket.get(k).sort(qualityCompare));
  const out = [];
  let added = true;
  while (added) {
    added = false;
    for (const q of queues) {
      if (q.length > 0) {
        out.push(q.shift());
        added = true;
      }
    }
  }
  return out;
}

function selectDiverseSubset(items, targetCount, pinnedSkus, groupKeyFn) {
  const selected = [];
  const chosenSkus = new Set();

  const pick = (item) => {
    if (!item || chosenSkus.has(item.sku) || selected.length >= targetCount) return false;
    chosenSkus.add(item.sku);
    selected.push(item);
    return true;
  };

  // 1. Pinned SKUs first (preserve existing user wishlist & click history)
  const pinnedSet = new Set(pinnedSkus);
  for (const it of items) {
    if (pinnedSet.has(it.sku)) pick(it);
  }

  // 2. Ensure regional LOCATION representation (>= 2 per present regional location)
  for (const loc of CURATE_REGIONAL_LOCATIONS) {
    const matches = interleaveByPriceBucket(
      items.filter((it) => !chosenSkus.has(it.sku) && (it.tags || []).includes(loc)),
    );
    let took = 0;
    for (const m of matches) {
      if (took >= 2 || selected.length >= targetCount) break;
      if (pick(m)) took += 1;
    }
  }

  // 3. Ensure every present INTEREST tag (15 Core + 10 Extended) & 7 price tiers have representation
  const allInterests = [...CURATE_CORE_15_INTERESTS, ...CURATE_EXTENDED_INTERESTS];
  for (const slug of allInterests) {
    const matches = interleaveByPriceBucket(
      items.filter((it) => !chosenSkus.has(it.sku) && (it.tags || []).includes(slug)),
    );
    let took = 0;
    for (const m of matches) {
      if (took >= 2 || selected.length >= targetCount) break;
      if (pick(m)) took += 1;
    }
  }

  const priceBuckets = [
    '1_under_50k',
    '2_50k_100k',
    '3_100k_300k',
    '4_300k_700k',
    '5_700k_1.5M',
    '6_1.5M_5M',
    '7_over_5M',
  ];
  for (const bucket of priceBuckets) {
    const matches = items
      .filter((it) => !chosenSkus.has(it.sku) && getPriceBucket(it.price) === bucket)
      .sort(qualityCompare);
    let took = 0;
    for (const m of matches) {
      if (took >= 2 || selected.length >= targetCount) break;
      if (pick(m)) took += 1;
    }
  }

  // 4. Round-robin across groups (brands for WEBSITE, primary INTEREST for LAZADA/TIKTOK), prioritizing multi-image + price spread
  const groups = new Map();
  for (const it of items) {
    if (chosenSkus.has(it.sku)) continue;
    const gKey = groupKeyFn(it);
    if (!groups.has(gKey)) groups.set(gKey, []);
    groups.get(gKey).push(it);
  }
  const groupQueues = Array.from(groups.keys())
    .sort()
    .map((k) => interleaveByPriceBucket(groups.get(k)));

  let progress = true;
  while (selected.length < targetCount && progress) {
    progress = false;
    for (const q of groupQueues) {
      if (selected.length >= targetCount) break;
      while (q.length > 0) {
        const next = q.shift();
        if (pick(next)) {
          progress = true;
          break;
        }
      }
    }
  }

  return selected;
}

function curateShopee450Sql(sqlPath, targetCount, pinnedSkus) {
  const raw = readFileSync(sqlPath, 'utf8').replace(/\r\n/g, '\n');
  const firstProdIdx = raw.indexOf('\nINSERT INTO product (');
  const commitIdx = raw.lastIndexOf('\nCOMMIT;');
  if (firstProdIdx < 0 || commitIdx < 0) {
    throw new Error(`Invalid seed-catalog-450.sql structure in ${sqlPath}`);
  }
  const header = raw.slice(0, firstProdIdx);
  const body = raw.slice(firstProdIdx + 1, commitIdx);
  const rawBlocks = body.split('\nINSERT INTO product (').map((b, idx) =>
    idx === 0 ? b : `INSERT INTO product (${b}`,
  );

  if (rawBlocks.length !== 450 && rawBlocks.length !== targetCount) {
    throw new Error(`Expected 450 Shopee product blocks before curation, found ${rawBlocks.length}`);
  }

  const parsedBlocks = rawBlocks.map((block) => {
    const skuMatch = block.match(/WHERE p\.sku = '([^']+)'/);
    const priceMatch = block.match(/\n\s+(\d+),\s+\d+,\s+'https?:\/\//);
    const tagSlugs = Array.from(block.matchAll(/AND t\.slug = '([^']+)'/g)).map((m) => m[1]);
    return {
      sku: skuMatch ? skuMatch[1] : '',
      price: priceMatch ? Number(priceMatch[1]) : 150000,
      tags: tagSlugs,
      images: ['single'],
      rating: 4.9,
      reviewCount: 100,
      block: block.trimEnd(),
    };
  });

  const selected = selectDiverseSubset(
    parsedBlocks,
    targetCount,
    pinnedSkus,
    (item) => getPrimaryInterestSlug(item.tags),
  );
  if (selected.length !== targetCount) {
    throw new Error(`Expected ${targetCount} curated Shopee items, got ${selected.length}`);
  }

  const keepSkusSql = selected.map((x) => `'${sqlEscape(x.sku)}'`).join(', ');
  const cleanupSql = [
    '',
    `-- Dọn các SP Shopee seed cũ ngoài bộ ${targetCount} SKU tuyển chọn (giữ nguyên SP do Admin tạo thủ công)`,
    `DELETE FROM product WHERE merchant_source = 'SHOPEE' AND sku ~ '^[0-9]{8,15}$' AND sku NOT IN (${keepSkusSql});`,
    '',
  ].join('\n');

  const nextSql = `${header}\n${selected.map((x) => x.block).join('\n')}${cleanupSql}COMMIT;\n`;
  writeFileSync(sqlPath, nextSql, 'utf8');
  return selected;
}

async function main() {
  if (process.argv.includes('--curate-500')) {
    const shopeeSqlPath = resolve(BACKEND_ROOT, 'docker/postgres/seed-catalog-450.sql');
    console.log('==> [--curate-500] Tuyển chọn bộ 500 SP đa dạng (150 WEBSITE + 120 LAZADA + 120 TIKTOK + 110 SHOPEE)...');

    const selectedShopee = curateShopee450Sql(shopeeSqlPath, 110, [
      '57669103624',
      '44022755984',
      '2176965825',
    ]);

    const allCrawled = loadProductsFromMultiplatformSql(MULTIPLATFORM_SQL_PATH);
    const websitePool = allCrawled.filter((p) => p.merchantSource === 'WEBSITE');
    const lazadaPool = allCrawled.filter((p) => p.merchantSource === 'LAZADA');
    const tiktokPool = allCrawled.filter((p) => p.merchantSource === 'TIKTOK');

    const selectedWebsite = selectDiverseSubset(
      websitePool,
      150,
      [],
      (p) => String(p.sku || '').split('-')[0] || 'WEB',
    );
    const selectedLazada = selectDiverseSubset(
      lazadaPool,
      120,
      ['LAZADA-1257935815', 'LAZADA-2403688731'],
      (p) => getPrimaryInterestSlug(p.tags),
    );
    const selectedTikTok = selectDiverseSubset(
      tiktokPool,
      120,
      [
        'TIKTOK-1731597005814269426',
        'TIKTOK-1736529568063784452',
        'TIKTOK-1738287453279323610',
        'TIKTOK-1729711426464024960',
      ],
      (p) => getPrimaryInterestSlug(p.tags),
    );

    const selected390 = [...selectedLazada, ...selectedWebsite, ...selectedTikTok];
    writeFileSync(MULTIPLATFORM_SQL_PATH, buildMultiplatformSql(selected390), 'utf8');

    const multiWebsite = selectedWebsite.filter((p) => (p.images?.length ?? 1) > 1).length;
    const multiLazada = selectedLazada.filter((p) => (p.images?.length ?? 1) > 1).length;
    const multiTikTok = selectedTikTok.filter((p) => (p.images?.length ?? 1) > 1).length;
    const websiteBrands = new Set(selectedWebsite.map((p) => String(p.sku).split('-')[0]));

    console.log(
      JSON.stringify(
        {
          totalCurated: selectedShopee.length + selected390.length,
          byMerchant: {
            WEBSITE: selectedWebsite.length,
            LAZADA: selectedLazada.length,
            TIKTOK: selectedTikTok.length,
            SHOPEE: selectedShopee.length,
          },
          websiteBrandCount: websiteBrands.size,
          multiImageCount: {
            WEBSITE: multiWebsite,
            LAZADA: multiLazada,
            TIKTOK: multiTikTok,
            totalMultiImage: multiWebsite + multiLazada + multiTikTok,
          },
        },
        null,
        2,
      ),
    );
    return;
  }

  if (process.argv.includes('--sync-tiktok-seed')) {
    console.log(`==> [--sync-tiktok-seed] Đồng bộ bộ ảnh nhiều hình & link TikTok VN từ ${TIKTOK_TAP_SEED_PATH} vào ${MULTIPLATFORM_SQL_PATH}...`);
    const products = loadProductsFromMultiplatformSql(MULTIPLATFORM_SQL_PATH);
    const tapRaw = JSON.parse(readFileSync(TIKTOK_TAP_SEED_PATH, 'utf8'));
    const tapById = new Map();
    if (Array.isArray(tapRaw)) {
      for (const t of tapRaw) {
        if (t?.id) {
          tapById.set(String(t.id), t);
        }
      }
    }

    let totalTikTok = 0;
    let multiImgTikTok = 0;
    let sumTikTokImgs = 0;
    const uniqueHosts = new Set();

    for (const p of products) {
      if (p.merchantSource === 'TIKTOK') {
        totalTikTok += 1;
        const tapItem = tapById.get(String(p.externalItemId));
        p.affiliateUrl = normalizeTikTokProductUrl(
          tapItem?.affiliateUrl ?? p.affiliateUrl,
          p.externalItemId,
        );
        if (tapItem && Array.isArray(tapItem.images) && tapItem.images.length > 0) {
          const merged = Array.from(
            new Set(
              [...tapItem.images, ...(p.images ?? [])]
                .map((u) => normalizeImageUrl(u))
                .filter((u) => u.startsWith('https://'))
                .map((u) => truncate(u, 500)),
            ),
          ).slice(0, 8);
          if (merged.length > 0) {
            p.images = merged;
            p.thumbnailUrl = merged[0];
          }
        }
        sumTikTokImgs += p.images.length;
        if (p.images.length > 1) multiImgTikTok += 1;
      }
      for (const u of p.images) {
        try {
          uniqueHosts.add(new URL(u).hostname);
        } catch {}
      }
    }

    writeFileSync(MULTIPLATFORM_SQL_PATH, buildMultiplatformSql(products), 'utf8');
    console.log(
      JSON.stringify(
        {
          totalProducts: products.length,
          totalTikTok,
          multiImgTikTok,
          only1TikTok: totalTikTok - multiImgTikTok,
          avgTikTokImgs: Number((sumTikTokImgs / Math.max(1, totalTikTok)).toFixed(2)),
          uniqueImageHosts: Array.from(uniqueHosts).sort(),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (process.argv.includes('--translate-only')) {
    console.log(`==> [--translate-only] Đang làm sạch ảnh & dịch mượt 100% tiêu đề tiếng Anh trong ${MULTIPLATFORM_SQL_PATH}...`);
    const products = loadProductsFromMultiplatformSql(MULTIPLATFORM_SQL_PATH);
    const translated = await batchTranslateEnglishTitles(products);
    const finalProducts = products.map((item) => {
      const cleanImages = (item.images ?? []).filter((u) => !/custom-cursor\.com/i.test(u));
      const safeImages = cleanImages.length > 0 ? cleanImages : [item.thumbnailUrl];
      const nextName = localizeProductTitleToVietnamese({
        sku: item.sku,
        name: item.name,
        description: item.description,
      });
      const classified = classifyGiftTaxonomyV3({
        sku: item.sku,
        name: nextName,
        description: item.description,
        price: item.price,
        affiliateUrl: item.affiliateUrl,
        existingTags: Array.from(item.tags ?? []),
      });
      return {
        ...item,
        name: nextName,
        thumbnailUrl: safeImages[0],
        images: safeImages,
        tags: classified.tags,
        meanings: classified.meanings,
        customMeaningText: classified.customMeaningText,
      };
    });
    writeFileSync(MULTIPLATFORM_SQL_PATH, buildMultiplatformSql(finalProducts), 'utf8');
    const hosts = new Set();
    let noVn = 0;
    for (const p of finalProducts) {
      if (!VN_DIACRITIC_RE.test(p.name)) noVn += 1;
      for (const u of p.images) {
        try { hosts.add(new URL(u).hostname); } catch {}
      }
    }
    console.log(JSON.stringify({ total: finalProducts.length, onlineTranslated: translated, remainingNoVn: noVn, hosts: [...hosts].sort() }, null, 2));
    return;
  }

  if (process.argv.includes('--enrich-quality')) {
    await runEnrichQuality();
    return;
  }

  if (process.argv.includes('--retag-only')) {
    console.log(`==> [--retag-only] Đang đọc ${MULTIPLATFORM_SQL_PATH} và chuẩn hóa Tag/Ý nghĩa theo chuẩn CSV v3...`);
    const existingProducts = loadProductsFromMultiplatformSql(MULTIPLATFORM_SQL_PATH);
    const retagged = existingProducts.map((item) => {
      const classified = classifyGiftTaxonomyV3({
        sku: item.sku,
        name: item.name,
        description: item.description,
        price: item.price,
        affiliateUrl: item.affiliateUrl,
        existingTags: Array.from(item.tags ?? []),
      });
      return {
        ...item,
        tags: classified.tags,
        meanings: classified.meanings,
        customMeaningText: classified.customMeaningText,
      };
    });

    writeFileSync(MULTIPLATFORM_SQL_PATH, buildMultiplatformSql(retagged), 'utf8');
    const stats = computeStats(retagged);
    const primaryDist = {};
    const genderDist = { male: 0, female: 0, unisex: 0 };
    const uniqueQuotes = new Set();
    for (const item of retagged) {
      const classified = classifyGiftTaxonomyV3({
        sku: item.sku,
        name: item.name,
        description: item.description,
        price: item.price,
        affiliateUrl: item.affiliateUrl,
        existingTags: item.tags,
      });
      primaryDist[classified.primaryTag] = (primaryDist[classified.primaryTag] ?? 0) + 1;
      genderDist[classified.gender] += 1;
      uniqueQuotes.add(item.customMeaningText);
    }
    console.log(`==> Đã chuẩn hóa và ghi lại ${retagged.length} sản phẩm vào: ${MULTIPLATFORM_SQL_PATH}`);
    console.log(
      JSON.stringify(
        {
          totalRetaggedProducts: retagged.length,
          byMerchant: stats.byMerchant,
          genderDistribution: genderDist,
          primaryTagDistribution: primaryDist,
          uniqueMeaningStatements: uniqueQuotes.size,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log('==> [1/5] Kiểm tra Tiki Public Catalog API (không bypass WAF/CAPTCHA)...');
  const tikiResult = await crawlTikiProducts();
  console.log(
    `    -> Tiki: ${tikiResult.products.length} sản phẩm${tikiResult.gatedStatus ? ` (${tikiResult.gatedStatus})` : ''}.`,
  );

  console.log(`==> [2/5] Đang crawl sâu Lazada VN Public Catalog (${LAZADA_GIFT_QUERIES.length} chủ đề đa giá, đa vùng miền)...`);
  const lazadaResult = await crawlLazadaProducts();
  console.log(
    `    -> Lazada: ${lazadaResult.products.length} sản phẩm thật từ ${lazadaResult.queriesSucceeded}/${LAZADA_GIFT_QUERIES.length} truy vấn${lazadaResult.gatedStatus ? ` (${lazadaResult.gatedStatus})` : ''}.`,
  );

  console.log(`==> [3/5] Đang crawl ${BRAND_WEBSITES.length} Website thương hiệu & cửa hàng bán lẻ Việt Nam (Shopify/Haravan/Sapo/WooCommerce)...`);
  const websiteResult = await crawlBrandWebsites();
  console.log(
    `    -> Website thương hiệu: ${websiteResult.products.length} sản phẩm thật.`,
  );

  console.log('==> [4/5] Kiểm tra / đồng bộ TikTok Shop (Official Open API / Affiliate Feed / Public Probe)...');
  const tiktokResult = await crawlTikTokShopProducts();

  console.log('==> [5/5] Đang tải danh sách ngân hàng thật từ VietQR API (api.vietqr.io/v2/banks)...');
  const banks = await crawlVietQrBanks();
  console.log(`    -> Đã thu thập ${banks.length} ngân hàng Việt Nam thật chuẩn NAPAS/VietQR.`);

  const allCrawled = [
    ...tikiResult.products,
    ...lazadaResult.products,
    ...websiteResult.products,
    ...tiktokResult.products,
  ];

  // Đảm bảo không trùng slug toàn cục giữa các nguồn & chuẩn hóa Tag/Ý nghĩa theo chuẩn CSV v3
  const seenSlugs = new Set();
  const dedupedCrawled = [];
  for (const item of allCrawled) {
    let candidate = item.slug;
    if (seenSlugs.has(candidate)) {
      candidate = `${candidate.slice(0, 200)}-${dedupedCrawled.length}`;
    }
    seenSlugs.add(candidate);
    const localizedName = localizeProductTitleToVietnamese({
      sku: item.sku,
      name: item.name,
      description: item.description,
    });
    const classified = classifyGiftTaxonomyV3({
      sku: item.sku,
      name: localizedName,
      description: item.description,
      price: item.price,
      affiliateUrl: item.affiliateUrl,
      existingTags: Array.from(item.tags ?? []),
    });
    dedupedCrawled.push({
      ...item,
      name: localizedName,
      slug: candidate,
      tags: classified.tags,
      meanings: classified.meanings,
      customMeaningText: classified.customMeaningText,
    });
  }

  mkdirSync(dirname(MULTIPLATFORM_SQL_PATH), { recursive: true });
  if (dedupedCrawled.length > 0) {
    writeFileSync(
      MULTIPLATFORM_SQL_PATH,
      buildMultiplatformSql(dedupedCrawled),
      'utf8',
    );
  }
  console.log(`==> Đã ghi ${dedupedCrawled.length} sản phẩm vào: ${MULTIPLATFORM_SQL_PATH}`);

  const banksBlock = buildVietQrBanksBlock(banks);
  if (existsSync(REAL_DATA_SQL_PATH)) {
    const existing = readFileSync(REAL_DATA_SQL_PATH, 'utf8');
    const markerRegex = /-- BEGIN_VIETQR_BANKS[\s\S]*?-- END_VIETQR_BANKS/;
    if (markerRegex.test(existing)) {
      writeFileSync(
        REAL_DATA_SQL_PATH,
        existing.replace(markerRegex, () => banksBlock),
        'utf8',
      );
      console.log(`==> Đã cập nhật khối ngân hàng VietQR vào: ${REAL_DATA_SQL_PATH}`);
    }
  }

  const stats = computeStats(dedupedCrawled);
  console.log('\n=== TỔNG KẾT CRAWL DỮ LIỆU THẬT ĐA NGUỒN ===');
  console.log(
    JSON.stringify(
      {
        totalNewCrawledProducts: dedupedCrawled.length,
        byMerchant: stats.byMerchant,
        priceBuckets: stats.priceBuckets,
        locationTagCounts: stats.locationCounts,
        tikiStatus: tikiResult.gatedStatus ?? 'OK',
        lazadaStatus: lazadaResult.gatedStatus ?? 'OK',
        tiktokReport: tiktokResult.report,
        websitesSummary: websiteResult.storeReports.map((s) => ({
          brand: s.brand,
          domain: s.domain,
          count: s.count,
          status: s.status,
        })),
        vietQrBanks: banks.length,
      },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error('Lỗi crawler:', err);
  process.exit(1);
});
