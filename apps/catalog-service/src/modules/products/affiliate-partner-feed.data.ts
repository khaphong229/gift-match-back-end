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
  TIKTOK: [],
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
  TIKI: [],
};
