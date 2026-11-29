import { calculateNextOccurrenceSolar } from './vietnamese-lunar.util';

/** Ngày lễ / sự kiện đặc biệt cả nước, lặp lại hằng năm */
export interface NationalHoliday {
  key: string;
  name: string;
  calendarType: 'SOLAR' | 'LUNAR';
  day: number;
  month: number;
  /** Người nhận quà thường gặp của dịp này (hiển thị trong thông báo / email) */
  recipientHint: string;
  /** Tag / ý nghĩa sản phẩm ở catalog-service dùng để lọc gợi ý quà theo dịp */
  giftTags: string[];
  /** Ý tưởng quà dạng chữ, luôn hiển thị kể cả khi catalog-service không phản hồi */
  giftIdeas: string;
  /** Câu tìm kiếm mở sẵn ở trang Gợi ý quà (/goi-y-qua?q=...) */
  searchQuery: string;
}

export const DEFAULT_HOLIDAY_REMIND_TIME = '08:00';
export const DEFAULT_HOLIDAY_DAYS_BEFORE = 3;

export const NATIONAL_HOLIDAYS: NationalHoliday[] = [
  {
    key: 'TET_DUONG_LICH',
    name: 'Tết Dương lịch (1/1)',
    calendarType: 'SOLAR',
    day: 1,
    month: 1,
    recipientHint: 'Gia đình & bạn bè',
    giftTags: ['tet', 'ban-be', 'chuc-mung'],
    giftIdeas: 'giỏ quà năm mới, lịch để bàn, nến thơm',
    searchQuery: 'Quà Tết Dương lịch cho gia đình và bạn bè',
  },
  {
    key: 'TET_NGUYEN_DAN',
    name: 'Tết Nguyên Đán (1/1 Âm lịch)',
    calendarType: 'LUNAR',
    day: 1,
    month: 1,
    recipientHint: 'Ông bà, bố mẹ & người thân',
    giftTags: ['tet'],
    giftIdeas: 'giỏ quà Tết, trà thảo mộc, đồ chăm sóc sức khỏe',
    searchQuery: 'Quà Tết Nguyên Đán biếu ông bà bố mẹ',
  },
  {
    key: 'VALENTINE',
    name: 'Lễ Tình nhân Valentine (14/2)',
    calendarType: 'SOLAR',
    day: 14,
    month: 2,
    recipientHint: 'Người yêu',
    giftTags: ['nguoi-yeu', 'trang-suc', 'yeu-thuong'],
    giftIdeas: 'socola, hoa, trang sức, nước hoa',
    searchQuery: 'Quà Valentine 14/2 cho người yêu',
  },
  {
    key: 'QUOC_TE_PHU_NU',
    name: 'Quốc tế Phụ nữ (8/3)',
    calendarType: 'SOLAR',
    day: 8,
    month: 3,
    recipientHint: 'Mẹ, vợ, người yêu & đồng nghiệp nữ',
    giftTags: ['8-3'],
    giftIdeas: 'hoa tươi, mỹ phẩm, khăn lụa, trang sức',
    searchQuery: 'Quà 8/3 cho mẹ, người yêu và đồng nghiệp nữ',
  },
  {
    key: 'QUOC_TE_THIEU_NHI',
    name: 'Quốc tế Thiếu nhi (1/6)',
    calendarType: 'SOLAR',
    day: 1,
    month: 6,
    recipientHint: 'Các bé',
    giftTags: ['tre-em', 'me-va-be'],
    giftIdeas: 'đồ chơi giáo dục, sách tranh, balo',
    searchQuery: 'Quà 1/6 Quốc tế Thiếu nhi cho bé',
  },
  {
    key: 'VU_LAN',
    name: 'Lễ Vu Lan báo hiếu (15/7 Âm lịch)',
    calendarType: 'LUNAR',
    day: 15,
    month: 7,
    recipientHint: 'Bố mẹ',
    giftTags: ['me', 'bo', 'cham-soc-suc-khoe'],
    giftIdeas: 'máy massage, trà thảo mộc, đồ chăm sóc sức khỏe',
    searchQuery: 'Quà Vu Lan báo hiếu cho bố mẹ',
  },
  {
    key: 'TRUNG_THU',
    name: 'Tết Trung thu (15/8 Âm lịch)',
    calendarType: 'LUNAR',
    day: 15,
    month: 8,
    recipientHint: 'Gia đình, các bé & đối tác',
    giftTags: ['tre-em', 'do-an-vat', 'doi-tac'],
    giftIdeas: 'hộp bánh trung thu, trà, lồng đèn cho bé',
    searchQuery: 'Quà Tết Trung thu cho gia đình và đối tác',
  },
  {
    key: 'PHU_NU_VIET_NAM',
    name: 'Ngày Phụ nữ Việt Nam (20/10)',
    calendarType: 'SOLAR',
    day: 20,
    month: 10,
    recipientHint: 'Mẹ, vợ, người yêu & đồng nghiệp nữ',
    giftTags: ['20-10'],
    giftIdeas: 'hoa tươi, khăn lụa, mỹ phẩm, trang sức',
    searchQuery: 'Quà 20/10 cho mẹ, người yêu và đồng nghiệp nữ',
  },
  {
    key: 'NHA_GIAO_VIET_NAM',
    name: 'Ngày Nhà giáo Việt Nam (20/11)',
    calendarType: 'SOLAR',
    day: 20,
    month: 11,
    recipientHint: 'Thầy cô',
    giftTags: ['tra-thao-moc', 'do-cong-so', 'cham-soc-suc-khoe', 'biet-on'],
    giftIdeas: 'hoa tươi, trà thảo mộc, bút ký cao cấp, sổ tay',
    searchQuery: 'Quà 20/11 tri ân thầy cô',
  },
  {
    key: 'GIANG_SINH',
    name: 'Lễ Giáng sinh (25/12)',
    calendarType: 'SOLAR',
    day: 25,
    month: 12,
    recipientHint: 'Gia đình, người yêu & bạn bè',
    giftTags: ['giang-sinh'],
    giftIdeas: 'nến thơm, khăn len, hộp quà Noel',
    searchQuery: 'Quà Giáng sinh Noel cho người thân và bạn bè',
  },
];

export function findNationalHoliday(key: string): NationalHoliday | undefined {
  return NATIONAL_HOLIDAYS.find((h) => h.key === key.toUpperCase());
}

/**
 * Ngày diễn ra tiếp theo (YYYY-MM-DD, Dương lịch) của ngày lễ, tính từ `today` (YYYY-MM-DD, giờ VN).
 * Nếu hôm nay đúng ngày lễ thì trả về hôm nay.
 */
export function getNextHolidayOccurrence(
  holiday: NationalHoliday,
  today: string,
): string {
  const [y, m, d] = today.split('-').map(Number);
  const referenceDate = new Date(Date.UTC(y, m - 1, d, 12));
  return calculateNextOccurrenceSolar(
    holiday.calendarType,
    holiday.day,
    holiday.month,
    undefined,
    false,
    true,
    referenceDate,
  );
}
