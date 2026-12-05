import { ProductStatus } from '../entities/product.entity';

export interface SeedTagDefinition {
  id: number;
  name: string;
  slug: string;
  category: 'INTEREST' | 'OCCASION' | 'RELATIONSHIP' | 'AGE_GROUP';
}

export interface SeedMeaningDefinition {
  id: number;
  name: string;
  slug: string;
  description: string;
  defaultQuote: string;
}

export interface SeedProductDefinition {
  id: number;
  sku: string;
  name: string;
  slug: string;
  description: string;
  price: number;
  originalPrice: number;
  thumbnailUrl: string;
  images: string[];
  affiliateUrl: string;
  merchantSource: 'SHOPEE' | 'TIKTOK' | 'LAZADA';
  customMeaningText: string;
  rating: number;
  reviewCount: number;
  clickCount: number;
  status: ProductStatus;
  tagSlugs: string[];
  meaningSlugs: string[];
}

export interface SeedDiscoveryCollectionDefinition {
  sectionType: string;
  title: string;
  subtitle: string;
  meaningSlug: string | null;
  maxPriceFilter: number | null;
  sortOrder: number;
  productSkus: string[];
}

export const SEED_TAGS: readonly SeedTagDefinition[] = [
  { id: 1, name: 'Trà thảo mộc', slug: 'tra-thao-moc', category: 'INTEREST' },
  {
    id: 2,
    name: 'Chăm sóc sức khỏe',
    slug: 'cham-soc-suc-khoe',
    category: 'INTEREST',
  },
  { id: 3, name: 'Khăn lụa', slug: 'khan-lua', category: 'INTEREST' },
  { id: 4, name: 'Nến thơm', slug: 'nen-thom', category: 'INTEREST' },
  { id: 5, name: 'Mỹ phẩm', slug: 'my-pham', category: 'INTEREST' },
  { id: 6, name: 'Sinh nhật', slug: 'sinh-nhat', category: 'OCCASION' },
  { id: 7, name: 'Thời trang', slug: 'thoi-trang', category: 'INTEREST' },
  { id: 8, name: 'Bút ký', slug: 'but-ky', category: 'INTEREST' },
  { id: 9, name: 'Đồ công sở', slug: 'do-cong-so', category: 'INTEREST' },
  { id: 10, name: 'Mẹ', slug: 'mother', category: 'RELATIONSHIP' },
  { id: 11, name: 'Bố', slug: 'father', category: 'RELATIONSHIP' },
  {
    id: 12,
    name: 'Người yêu / Vợ chồng',
    slug: 'partner',
    category: 'RELATIONSHIP',
  },
  { id: 13, name: 'Bạn bè', slug: 'friend', category: 'RELATIONSHIP' },
  { id: 14, name: 'Sếp / Cấp trên', slug: 'boss', category: 'RELATIONSHIP' },
  { id: 15, name: 'Đồng nghiệp', slug: 'colleague', category: 'RELATIONSHIP' },
  { id: 16, name: 'Thầy cô', slug: 'teacher', category: 'RELATIONSHIP' },
  { id: 17, name: '18-25 tuổi', slug: '18_25', category: 'AGE_GROUP' },
  { id: 18, name: '26-35 tuổi', slug: '26_35', category: 'AGE_GROUP' },
  { id: 19, name: '36-45 tuổi', slug: '36_45', category: 'AGE_GROUP' },
  { id: 20, name: '46-60 tuổi', slug: '46_60', category: 'AGE_GROUP' },
];

export const SEED_MEANINGS: readonly SeedMeaningDefinition[] = [
  {
    id: 1,
    name: 'Sức khỏe & Bình an',
    slug: 'suc-khoe',
    description: 'Chúc người nhận luôn dồi dào sức khỏe và an yên mỗi ngày.',
    defaultQuote: 'Món quà gửi gắm lời chúc sức khỏe bền lâu.',
  },
  {
    id: 2,
    name: 'Biết ơn & Trân quý',
    slug: 'biet-on',
    description: 'Thể hiện tấm lòng hiếu thảo và biết ơn sâu sắc.',
    defaultQuote: 'Cảm ơn vì đã luôn đồng hành và yêu thương.',
  },
  {
    id: 3,
    name: 'Yêu thương & Lãng mạn',
    slug: 'yeu-thuong',
    description: 'Dành tặng nửa kia sự ấm áp và ngọt ngào.',
    defaultQuote: 'Mỗi khoảnh khắc bên nhau đều đáng trân trọng.',
  },
  {
    id: 4,
    name: 'Bình an & Thư thái',
    slug: 'binh-an',
    description: 'Mang đến sự tĩnh tại, nhẹ nhàng và cân bằng cảm xúc.',
    defaultQuote: 'Chúc bạn luôn giữ được sự bình yên trong tâm hồn.',
  },
  {
    id: 5,
    name: 'Thăng tiến & Thành công',
    slug: 'thang-tien',
    description:
      'Lời chúc công việc thuận lợi, sự nghiệp vững vàng phát triển.',
    defaultQuote: 'Chúc mỗi bước tiến sắp tới đều rực rỡ thành công.',
  },
];

export const SEED_PRODUCTS: readonly SeedProductDefinition[] = [
  {
    id: 101,
    sku: 'GM-TEA-101',
    name: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
    slug: 'bo-qua-tra-thao-moc-101',
    description:
      'Hộp quà trà thảo mộc cao cấp kết hợp đông trùng hạ thảo sấy thăng hoa và kỷ tử đỏ, phù hợp biếu tặng cha mẹ và người lớn tuổi.',
    price: 650000,
    originalPrice: 820000,
    thumbnailUrl: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
    images: ['https://images.unsplash.com/photo-1544787219-7f47ccb76574'],
    affiliateUrl: 'https://shopee.vn/giftmatch-tea-101',
    merchantSource: 'SHOPEE',
    customMeaningText:
      'Gửi gắm lời chúc sức khỏe bền lâu và sự thư thái mỗi ngày cho người thân yêu.',
    rating: 4.9,
    reviewCount: 128,
    clickCount: 142,
    status: 'ACTIVE',
    tagSlugs: [
      'tra-thao-moc',
      'cham-soc-suc-khoe',
      'mother',
      'father',
      '46_60',
      'sinh-nhat',
    ],
    meaningSlugs: ['suc-khoe', 'biet-on', 'binh-an'],
  },
  {
    id: 102,
    sku: 'GM-SILK-102',
    name: 'Khăn Lụa Tơ Tằm Bảo Lộc Thêu Tay Hoa Sen',
    slug: 'khan-lua-to-tam-102',
    description:
      'Khăn lụa tơ tằm Bảo Lộc mềm mịn thêu tay họa tiết hoa sen thanh nhã, đựng trong hộp quà mỹ nghệ sang trọng.',
    price: 890000,
    originalPrice: 990000,
    thumbnailUrl:
      'https://images.unsplash.com/photo-1584917865442-de89df76afd3',
    images: ['https://images.unsplash.com/photo-1584917865442-de89df76afd3'],
    affiliateUrl: 'https://shopee.vn/giftmatch-silk-102',
    merchantSource: 'SHOPEE',
    customMeaningText:
      'Biểu tượng của sự trân quý, thanh lịch và lòng biết ơn sâu sắc.',
    rating: 4.85,
    reviewCount: 94,
    clickCount: 98,
    status: 'ACTIVE',
    tagSlugs: ['khan-lua', 'thoi-trang', 'mother', 'teacher', '46_60'],
    meaningSlugs: ['biet-on', 'yeu-thuong'],
  },
  {
    id: 103,
    sku: 'GM-CANDLE-103',
    name: 'Set Nến Thơm Tinh Dầu Thiên Nhiên & Hoa Khô Thư Giãn',
    slug: 'set-nen-thom-103',
    description:
      'Sáp đậu nành thiên nhiên pha tinh dầu oải hương và gỗ tuyết tùng kèm bó hoa khô trang trí, giúp thư giãn sâu.',
    price: 450000,
    originalPrice: 550000,
    thumbnailUrl:
      'https://images.unsplash.com/photo-1603006905003-be475563bc59',
    images: ['https://images.unsplash.com/photo-1603006905003-be475563bc59'],
    affiliateUrl: 'https://tiktok.com/@giftmatch/candle-103',
    merchantSource: 'TIKTOK',
    customMeaningText:
      'Thắp lên không gian ấm áp, lãng mạn và xua tan mệt mỏi sau giờ làm việc.',
    rating: 4.95,
    reviewCount: 210,
    clickCount: 215,
    status: 'ACTIVE',
    tagSlugs: ['nen-thom', 'my-pham', 'partner', 'friend', '18_25', '26_35'],
    meaningSlugs: ['yeu-thuong', 'binh-an'],
  },
  {
    id: 104,
    sku: 'GM-PEN-104',
    name: 'Bút Ký Kim Loại Khắc Tên Kèm Hộp Gỗ Sang Trọng',
    slug: 'but-ky-kim-loai-104',
    description:
      'Bút ký doanh nhân thân kim loại phủ sơn tĩnh điện kèm hộp gỗ tự nhiên, thích hợp tặng sếp, đồng nghiệp hoặc đối tác.',
    price: 750000,
    originalPrice: 750000,
    thumbnailUrl:
      'https://images.unsplash.com/photo-1585336261026-6a966a2626b5',
    images: ['https://images.unsplash.com/photo-1585336261026-6a966a2626b5'],
    affiliateUrl: 'https://lazada.vn/giftmatch-pen-104',
    merchantSource: 'LAZADA',
    customMeaningText:
      'Chúc sự nghiệp hanh thông, thăng tiến và ghi dấu những quyết định thành công.',
    rating: 4.8,
    reviewCount: 65,
    clickCount: 76,
    status: 'ACTIVE',
    tagSlugs: ['but-ky', 'do-cong-so', 'boss', 'colleague', '26_35', '36_45'],
    meaningSlugs: ['thang-tien', 'biet-on'],
  },
  {
    id: 105,
    sku: 'GM-SACHET-105',
    name: 'Túi Thơm Thảo Mộc Oải Hương Tinh Tế',
    slug: 'tui-thom-thao-moc-105',
    description:
      'Túi thơm vải lanh tự nhiên chứa hoa oải hương và vỏ quế khô dịu nhẹ, món quà nhỏ tinh tế dưới 100k.',
    price: 89000,
    originalPrice: 120000,
    thumbnailUrl: 'https://images.unsplash.com/photo-1549465220-1a8b9238cd48',
    images: ['https://images.unsplash.com/photo-1549465220-1a8b9238cd48'],
    affiliateUrl: 'https://shopee.vn/giftmatch-sachet-105',
    merchantSource: 'SHOPEE',
    customMeaningText:
      'Món quà nhỏ mang hương thơm dịu nhẹ và cảm giác bình an mỗi ngày.',
    rating: 4.75,
    reviewCount: 52,
    clickCount: 64,
    status: 'ACTIVE',
    tagSlugs: [
      'tra-thao-moc',
      'nen-thom',
      'friend',
      'colleague',
      '18_25',
      '26_35',
    ],
    meaningSlugs: ['binh-an', 'yeu-thuong'],
  },
];

export const SEED_DISCOVERY_COLLECTIONS: readonly SeedDiscoveryCollectionDefinition[] =
  [
    {
      sectionType: 'TODAYS_MEANING',
      title: 'Ý nghĩa hôm nay: Biết ơn & Trân quý',
      subtitle: 'Những món quà gửi gắm tấm lòng hiếu thảo và trân trọng.',
      meaningSlug: 'biet-on',
      maxPriceFilter: null,
      sortOrder: 1,
      productSkus: ['GM-TEA-101', 'GM-SILK-102', 'GM-PEN-104'],
    },
    {
      sectionType: 'FEATURED_DEALS',
      title: 'Ưu đãi nổi bật hôm nay',
      subtitle: 'Tổng hợp các set quà có mức giá ưu đãi tốt nhất.',
      meaningSlug: null,
      maxPriceFilter: null,
      sortOrder: 2,
      productSkus: [
        'GM-TEA-101',
        'GM-SILK-102',
        'GM-CANDLE-103',
        'GM-SACHET-105',
      ],
    },
    {
      sectionType: 'UNDER_100K',
      title: 'Dưới 100k tinh tế',
      subtitle: 'Quà tặng nhẹ nhàng, ý nghĩa mà tối ưu ngân sách.',
      meaningSlug: null,
      maxPriceFilter: 100000,
      sortOrder: 3,
      productSkus: ['GM-SACHET-105'],
    },
    {
      sectionType: 'UNDER_500K',
      title: 'Gợi ý dưới 500k',
      subtitle: 'Cân bằng hoàn hảo giữa thẩm mỹ và chi phí.',
      meaningSlug: null,
      maxPriceFilter: 500000,
      sortOrder: 4,
      productSkus: ['GM-CANDLE-103', 'GM-SACHET-105'],
    },
    {
      sectionType: 'TRENDING',
      title: 'Xu hướng quà tặng được quan tâm',
      subtitle: 'Xếp hạng theo lượt quan tâm thực tế từ cộng đồng.',
      meaningSlug: null,
      maxPriceFilter: null,
      sortOrder: 5,
      productSkus: ['GM-CANDLE-103', 'GM-TEA-101', 'GM-SILK-102', 'GM-PEN-104'],
    },
  ];
