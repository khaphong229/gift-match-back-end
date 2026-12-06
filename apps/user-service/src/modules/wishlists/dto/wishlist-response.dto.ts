import { ApiProperty } from '@nestjs/swagger';

/** Nguồn của giá hiện tại: lấy trực tiếp từ catalog hay dùng bản chụp lúc lưu (catalog tắt). */
export type WishlistPriceSource = 'LIVE_CATALOG' | 'SNAPSHOT_FALLBACK';

export class WishlistItemResponseDto {
  @ApiProperty({ example: 1 })
  id: number;

  @ApiProperty({ example: 101 })
  productId: number;

  @ApiProperty({ example: 'Tai nghe Sony WH-CH520' })
  productName: string;

  @ApiProperty({
    example: 'https://cf.shopee.vn/file/abc.jpg',
    nullable: true,
    type: String,
  })
  thumbnailUrl: string | null;

  @ApiProperty({
    example: 'https://s.shopee.vn/abc',
    nullable: true,
    type: String,
  })
  affiliateUrl: string | null;

  @ApiProperty({ example: 'SHOPEE', nullable: true, type: String })
  merchantSource: string | null;

  @ApiProperty({ example: 1200000, description: 'Giá lúc lưu vào wishlist' })
  savedPrice: number;

  @ApiProperty({
    example: 1090000,
    description: 'Giá hiện tại trên catalog (bằng savedPrice khi catalog tắt)',
  })
  currentPrice: number;

  @ApiProperty({
    example: 110000,
    description: 'Số tiền đã giảm so với lúc lưu (không âm)',
  })
  priceDrop: number;

  @ApiProperty({
    example: 'LIVE_CATALOG',
    enum: ['LIVE_CATALOG', 'SNAPSHOT_FALLBACK'],
  })
  priceSource: WishlistPriceSource;

  @ApiProperty({ example: '2026-12-06T08:00:00.000Z' })
  createdAt: string;
}

export class WishlistShareStatusDto {
  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty({
    example: 'q7Xn0cV2...',
    nullable: true,
    type: String,
    description: 'Chỉ có khi đang bật chia sẻ',
  })
  shareToken: string | null;

  @ApiProperty({
    example: 'https://giftmatch.vn/w/q7Xn0cV2...',
    nullable: true,
    type: String,
    description: 'Link công khai, chỉ có khi đang bật chia sẻ',
  })
  shareUrl: string | null;

  @ApiProperty({ example: 'Sinh nhật của Tú', nullable: true, type: String })
  publicTitle: string | null;

  @ApiProperty({ example: 12 })
  viewCount: number;
}

export class MyWishlistResponseDto {
  @ApiProperty({ type: [WishlistItemResponseDto] })
  items: WishlistItemResponseDto[];

  @ApiProperty({ type: WishlistShareStatusDto })
  share: WishlistShareStatusDto;
}

export class DeleteWishlistItemResponseDto {
  @ApiProperty({ example: true })
  deleted: boolean;

  @ApiProperty({ example: 101 })
  productId: number;
}

export class PublicWishlistItemDto {
  @ApiProperty({ example: 101 })
  productId: number;

  @ApiProperty({ example: 'Tai nghe Sony WH-CH520' })
  productName: string;

  @ApiProperty({
    example: 'https://cf.shopee.vn/file/abc.jpg',
    nullable: true,
    type: String,
  })
  thumbnailUrl: string | null;

  @ApiProperty({
    example: 'https://s.shopee.vn/abc',
    nullable: true,
    type: String,
  })
  affiliateUrl: string | null;

  @ApiProperty({ example: 'SHOPEE', nullable: true, type: String })
  merchantSource: string | null;

  @ApiProperty({ example: 1090000 })
  currentPrice: number;

  @ApiProperty({
    example: 'LIVE_CATALOG',
    enum: ['LIVE_CATALOG', 'SNAPSHOT_FALLBACK'],
  })
  priceSource: WishlistPriceSource;
}

export class PublicWishlistResponseDto {
  @ApiProperty({
    example: 'Dương Văn Tú',
    description: 'Tên hiển thị của chủ wishlist',
  })
  ownerName: string;

  @ApiProperty({ example: 'Sinh nhật của Tú', nullable: true, type: String })
  publicTitle: string | null;

  @ApiProperty({ type: [PublicWishlistItemDto] })
  items: PublicWishlistItemDto[];
}
