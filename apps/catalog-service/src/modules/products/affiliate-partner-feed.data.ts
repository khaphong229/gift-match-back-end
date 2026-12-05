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
};

export const BUILTIN_AFFILIATE_PARTNER_FEEDS: Record<
  AffiliateMerchantSource,
  AffiliatePartnerItemDto[]
> = {
  SHOPEE: [
    {
      externalItemId: 'SHOPEE-API-9001',
      sku: 'GM-API-SP-9001',
      name: 'Hộp Quà Trà Hoa Cúc & Mật Ong Rừng Cao Cấp (Shopee Mall)',
      price: 325_000,
      originalPrice: 420_000,
      affiliateUrl: 'https://shopee.vn/giftmatch-api-tra-hoa-cuc-9001',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1544787219-7f47ccb76574?auto=format&fit=crop&w=800&q=80',
      customMeaningText:
        'Chén trà thơm dịu thay lời chúc an lành và sức khỏe bền lâu mỗi ngày.',
      tagSlugs: ['tra-thao-moc'],
      meaningSlugs: ['suc-khoe', 'biet-on'],
    },
    {
      externalItemId: 'SHOPEE-API-9002',
      sku: 'GM-API-SP-9002',
      name: 'Set Tinh Dầu Thư Giãn & Đá Khuếch Tán Thiên Nhiên (Shopee Mall)',
      price: 265_000,
      originalPrice: 340_000,
      affiliateUrl: 'https://shopee.vn/giftmatch-api-tinh-dau-9002',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?auto=format&fit=crop&w=800&q=80',
      customMeaningText:
        'Lan tỏa hương thơm dịu nhẹ để từng tối trở về nhà đều thật êm ái.',
      tagSlugs: ['nen-thom'],
      meaningSlugs: ['yeu-thuong'],
    },
  ],
  TIKTOK: [
    {
      externalItemId: 'TIKTOK-API-9101',
      sku: 'GM-API-TT-9101',
      name: 'Bộ Nến Thơm Sáp Đậu Nành Hương Gỗ Tuyết Tùng (TikTok Shop)',
      price: 189_000,
      originalPrice: 250_000,
      affiliateUrl: 'https://www.tiktok.com/@giftmatch/product/9101',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1602607688652-41a647a91cc0?auto=format&fit=crop&w=800&q=80',
      customMeaningText:
        'Ánh nến ấm áp nâng niu những khoảnh khắc nghỉ ngơi trọn vẹn.',
      tagSlugs: ['nen-thom'],
      meaningSlugs: ['yeu-thuong'],
    },
    {
      externalItemId: 'TIKTOK-API-9102',
      sku: 'GM-API-TT-9102',
      name: 'Bình Giữ Nhiệt Khắc Tên Cá Nhân Hóa 500ml (TikTok Shop)',
      price: 229_000,
      originalPrice: 299_000,
      affiliateUrl: 'https://www.tiktok.com/@giftmatch/product/9102',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1602143407151-7111542de6e8?auto=format&fit=crop&w=800&q=80',
      customMeaningText:
        'Nhắc nhỏ người thương giữ ấm và chăm sóc bản thân trên mọi hành trình.',
      tagSlugs: ['tra-thao-moc'],
      meaningSlugs: ['suc-khoe'],
    },
  ],
  LAZADA: [
    {
      externalItemId: 'LAZADA-API-9201',
      sku: 'GM-API-LZ-9201',
      name: 'Hộp Bút Ký Kim Loại & Sổ Da Cao Cấp (LazMall)',
      price: 410_000,
      originalPrice: 520_000,
      affiliateUrl:
        'https://www.lazada.vn/products/giftmatch-api-pen-9201.html',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1583485088034-697b5bc54ccd?auto=format&fit=crop&w=800&q=80',
      customMeaningText:
        'Gửi gắm lời chúc vững bước thành công và ghi dấu những cột mốc rực rỡ.',
      tagSlugs: ['cong-so'],
      meaningSlugs: ['biet-on'],
    },
    {
      externalItemId: 'LAZADA-API-9202',
      sku: 'GM-API-LZ-9202',
      name: 'Bộ Chăm Sóc Tay Thảo Mộc Hoa Hồng & Bơ Hạt Mỡ (LazMall)',
      price: 195_000,
      originalPrice: 260_000,
      affiliateUrl:
        'https://www.lazada.vn/products/giftmatch-api-hand-9202.html',
      thumbnailUrl:
        'https://images.unsplash.com/photo-1556228578-8c89e6adf883?auto=format&fit=crop&w=800&q=80',
      customMeaningText:
        'Trân quý đôi bàn tay chăm chút gia đình bằng sự dịu dàng tinh tế nhất.',
      tagSlugs: ['cham-soc-suc-khoe'],
      meaningSlugs: ['yeu-thuong', 'biet-on'],
    },
  ],
};
