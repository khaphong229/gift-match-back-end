import {
  AffiliateMerchantSource,
  AffiliatePartnerItemDto,
} from './dto/products.dto';

export const AFFILIATE_PROVIDER_META: Record<
  AffiliateMerchantSource,
  { displayName: string; envKey: string }
> = {
  SHOPEE: {
    displayName: 'Shopee Affiliate Open API',
    envKey: 'SHOPEE_AFFILIATE_FEED_URL',
  },
  TIKTOK: {
    displayName: 'TikTok Shop Affiliate API',
    envKey: 'TIKTOK_AFFILIATE_FEED_URL',
  },
  LAZADA: {
    displayName: 'Lazada Affiliate Partner API',
    envKey: 'LAZADA_AFFILIATE_FEED_URL',
  },
  TIKI: {
    displayName: 'Tiki Affiliate Open API',
    envKey: 'TIKI_AFFILIATE_FEED_URL',
  },
};

export const BUILTIN_AFFILIATE_PARTNER_FEEDS: Record<
  AffiliateMerchantSource,
  AffiliatePartnerItemDto[]
> = {
  SHOPEE: [
    {
      externalItemId: '41900708696',
      sku: '41900708696',
      name: 'Set dầu gió ông già Sianpure Thái lan làm quà tặng',
      price: 99_000,
      originalPrice: 99_000,
      affiliateUrl: 'https://shopee.vn/product/13560045/41900708696',
      thumbnailUrl:
        'https://cf.shopee.vn/file/vn-11134207-7ra0g-m9phquc8xli2a7',
      customMeaningText:
        'Món quà thay lời quan tâm chân thành, chúc người thân yêu luôn dồi dào sức khỏe và thư thái.',
      tagSlugs: ['cham-soc-suc-khoe'],
      meaningSlugs: ['suc-khoe', 'biet-on'],
    },
    {
      externalItemId: '29002244380',
      sku: '29002244380',
      name: 'Mô hình Godzilla 2024 vua của các loại quái vật có đèn led điều khiển 2 màu gần 50cm trong phim Godzilla',
      price: 1_999_000,
      originalPrice: 1_999_000,
      affiliateUrl: 'https://shopee.vn/product/89965307/29002244380',
      thumbnailUrl:
        'https://cf.shopee.vn/file/vn-11134207-7r98o-lwbfpkkr80yj85',
      customMeaningText:
        'Món quà vui nhộn mang theo tiếng cười giòn tan, khơi dậy trí tưởng tượng bay bổng cho bé yêu.',
      tagSlugs: ['tre-em'],
      meaningSlugs: ['chuc-mung', 'yeu-thuong'],
    },
  ],
  TIKTOK: [
    {
      externalItemId: '1731597005814269426',
      sku: 'TIKTOK-1731597005814269426',
      name: '[MÃ HỘP QUÀ TẶNG TẾT] 1 Hộp 1,5kg Bánh LSS Biếu Tặng Bánh Ăn Vặt Nội Địa Trung',
      price: 400_000,
      originalPrice: 450_000,
      affiliateUrl:
        'https://shop.tiktok.com/view/product/1731597005814269426?region=VN&locale=vi-VN',
      thumbnailUrl: 'https://images.unsplash.com/photo-1549465220-1a8b9238cd48',
      customMeaningText:
        'Hương vị thơm ngon ngọt ngào mang lại niềm vui giản dị, chúc bạn những phút giây thưởng thức thật trọn vẹn.',
      tagSlugs: ['tet'],
      meaningSlugs: ['chuc-mung', 'yeu-thuong'],
    },
    {
      externalItemId: '1730698859830412495',
      sku: 'TIKTOK-1730698859830412495',
      name: 'Bộ Kit DIY In Dấu Tay Và Dấu Chân Lưu Niệm Cho Bé Kèm Khung Ảnh Gỗ',
      price: 89_000,
      originalPrice: 120_000,
      affiliateUrl:
        'https://shop.tiktok.com/view/product/1730698859830412495?region=VN&locale=vi-VN',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1513885535751-8b9238bd345a',
      customMeaningText:
        'Lưu giữ trọn vẹn khoảnh khắc tuổi thơ quý giá, món quà kỷ niệm ấm áp dành tặng gia đình nhỏ.',
      tagSlugs: ['tre-em'],
      meaningSlugs: ['yeu-thuong', 'chuc-mung'],
    },
  ],
  LAZADA: [
    {
      externalItemId: '3247668356',
      sku: 'LAZADA-3247668356',
      name: 'Hộp Quà Trà Hoa Thảo Mộc Cao Cấp Cột Nơ 4 Vị Trà Thanh Mát, Thư Giãn – Lục Lam – Ống Thủy Tinh 20g',
      price: 396_000,
      originalPrice: 396_000,
      affiliateUrl: 'https://www.lazada.vn/products/pdp-i3247668356.html',
      thumbnailUrl:
        'https://sg-test-11.slatic.net/p/902817b541913aac17b837bddcc6c28d.jpg',
      customMeaningText:
        'Món quà trà thảo mộc thanh nhã, gửi gắm lời chúc sức khỏe bền lâu và an yên mỗi ngày.',
      tagSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe'],
      meaningSlugs: ['suc-khoe', 'biet-on'],
    },
    {
      externalItemId: '3315902823',
      sku: 'LAZADA-3315902823',
      name: 'Thien Ma Thinh Vuong Tet Gift Box, Includes 5 Types of Premium Tea, Herbal Tea, Good for Health, and Has Great Significance.',
      price: 330_000,
      originalPrice: 330_000,
      affiliateUrl: 'https://www.lazada.vn/products/pdp-i3315902823.html',
      thumbnailUrl:
        'https://vn-live-01.slatic.net/p/36bdee8c272154a7d67c71b78050b600.png',
      customMeaningText:
        'Món quà trà thảo mộc thanh nhã, gửi gắm lời chúc sức khỏe bền lâu và an yên mỗi ngày.',
      tagSlugs: ['tra-thao-moc', 'tet'],
      meaningSlugs: ['suc-khoe', 'biet-on'],
    },
  ],
  TIKI: [
    {
      externalItemId: '274819201',
      sku: 'TIKI-274819201',
      name: 'Hộp Quà Nến Thơm Tinh Dầu Thiên Nhiên Hương Hoa Nhài & Gỗ Tuyết Tùng (Tiki Trading)',
      price: 285_000,
      originalPrice: 340_000,
      affiliateUrl:
        'https://tiki.vn/hop-qua-nen-thom-tinh-dau-thien-nhien-p274819201.html',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1602607616141-294c8a6672b6',
      customMeaningText:
        'Hương thơm dịu nhẹ giúp thư giãn tinh thần sau ngày dài, thay lời chúc an nhiên gửi người thương.',
      tagSlugs: ['nen-thom'],
      meaningSlugs: ['suc-khoe', 'yeu-thuong'],
    },
    {
      externalItemId: '274819202',
      sku: 'TIKI-274819202',
      name: 'Bộ Sổ Tay Bìa Da Cao Cấp Kèm Bút Ký Kim Loại Hộp Quà Doanh Nhân (Tiki Trading)',
      price: 360_000,
      originalPrice: 420_000,
      affiliateUrl:
        'https://tiki.vn/bo-so-tay-bia-da-cao-cap-kem-but-ky-p274819202.html',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1583485088034-697b5bc54ccd',
      customMeaningText:
        'Đồng hành cùng những ý tưởng lớn và thành công rực rỡ trên chặng đường sự nghiệp phía trước.',
      tagSlugs: ['cong-so'],
      meaningSlugs: ['chuc-mung', 'biet-on'],
    },
  ],
};
