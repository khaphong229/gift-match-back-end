import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class CreateMatchingSessionDto {
  @ApiProperty({ example: 1, description: 'ID người dùng tạo phiên gợi ý' })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({
    example: 1,
    required: false,
    description: 'ID hồ sơ người nhận quà trong CRM',
  })
  @IsOptional()
  @IsInt()
  recipientId?: number;

  @ApiProperty({
    example: 'Người yêu',
    required: false,
    description: 'Tên người nhận quà',
  })
  @IsOptional()
  @IsString()
  recipientName?: string;

  @ApiProperty({ example: 'MOTHER', description: 'Mối quan hệ với người nhận' })
  @IsString()
  @IsNotEmpty()
  relationship: string;

  @ApiProperty({
    example: 'sinh-nhat',
    required: false,
    description: 'Slug dịp tặng quà',
  })
  @IsOptional()
  @IsString()
  occasionSlug?: string;

  @ApiProperty({
    example: ['suc-khoe', 'biet-on'],
    required: false,
    description: 'Danh sách slug thông điệp ý nghĩa muốn truyền tải',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  meaningSlugs?: string[];

  @ApiProperty({
    example: ['cham-soc-suc-khoe', 'tra-thao-moc'],
    required: false,
    description: 'Danh sách slug sở thích/thói quen của người nhận',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  interestSlugs?: string[];

  @ApiProperty({ example: 200000, description: 'Ngân sách tối thiểu (VND)' })
  @IsNumber()
  @Min(0)
  budgetMin: number;

  @ApiProperty({
    example: 1200000,
    description: 'Ngân sách tối đa (VND, tối thiểu 50.000đ)',
  })
  @IsNumber()
  budgetMax: number;

  @ApiProperty({
    example: true,
    required: false,
    description:
      'Bật luồng nhiều bước (Saga): Trừ 10 Coin tại SVC-5 trước khi gọi SVC-1 và SVC-2; tự động hoàn Coin nếu SVC-2 lỗi',
  })
  @IsOptional()
  @IsBoolean()
  useCoinBoost?: boolean;

  @ApiProperty({
    example: false,
    required: false,
    description:
      'Cờ kiểm thử lỗi (Chaos Testing): giả lập SVC-2 bị sập để kiểm chứng Saga hoàn tác Coin tự động',
  })
  @IsOptional()
  @IsBoolean()
  simulateCatalogFailure?: boolean;

  @ApiProperty({
    example: 0,
    required: false,
    description:
      'Cờ kiểm thử lỗi (Chaos Testing): giả lập SVC-2 phản hồi chậm (ms) để kiểm chứng Timeout & Retry',
  })
  @IsOptional()
  @IsNumber()
  simulateCatalogDelayMs?: number;

  @ApiProperty({
    example: 'formal',
    required: false,
    description:
      'Tone cảm xúc: romantic | formal | casual | nurturing | celebratory | healing',
  })
  @IsOptional()
  @IsString()
  tone?: string;

  @ApiProperty({
    example: 'FEMALE',
    required: false,
    description: 'Giới tính người nhận (FEMALE | MALE | UNKNOWN)',
  })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiProperty({
    example: 'NEW_DATING',
    required: false,
    description:
      'Giai đoạn mối quan hệ (NEW_DATING | DATING | COMMITTED | MARRIED)',
  })
  @IsOptional()
  @IsString()
  relationshipStage?: string;

  @ApiProperty({
    example: false,
    required: false,
    description:
      'Nếu chưa truyền recipientId, cho phép tự đối chiếu CRM / tạo hồ sơ người nhận mới tại SVC-1',
  })
  @IsOptional()
  @IsBoolean()
  autoCreateRecipient?: boolean;

  @ApiProperty({
    example: ['nuoc-hoa', 'do-ngot'],
    required: false,
    description: 'Danh sách slug cần tránh (dị ứng / kiêng kỵ)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  avoidSlugs?: string[];

  @ApiProperty({
    example: 'Dị ứng mùi nồng, không thích đồ ngọt',
    required: false,
    description: 'Ghi chú điều cần tránh của người nhận',
  })
  @IsOptional()
  @IsString()
  avoidNotes?: string;

  @ApiProperty({
    example: 'Thích màu xanh ngọc, hay uống trà buổi chiều',
    required: false,
    description: 'Ghi chú tự do trong hồ sơ người nhận',
  })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({
    example: '26_40',
    required: false,
    description: 'Nhóm tuổi (under_18 | 18_25 | 26_40 | 41_60 | over_60)',
  })
  @IsOptional()
  @IsString()
  ageGroup?: string;

  @ApiProperty({
    example: 28,
    required: false,
    description: 'Độ tuổi ước lượng của người nhận',
  })
  @IsOptional()
  @IsNumber()
  estimatedAge?: number;

  @ApiProperty({
    example: 'close',
    required: false,
    description: 'Mức độ thân thiết (formal | casual | close)',
  })
  @IsOptional()
  @IsString()
  closeness?: string;

  @ApiProperty({
    example: 'practical',
    required: false,
    description:
      'Phong cách quà (practical | sentimental | self_care | luxury)',
  })
  @IsOptional()
  @IsString()
  giftStyle?: string;

  @ApiProperty({
    example: 'Tìm quà sinh nhật nhẹ nhàng, ưu tiên thiết thực dùng hằng ngày',
    required: false,
    description: 'Tóm tắt ngữ cảnh cuộc trò chuyện tư vấn từ GiGi AI',
  })
  @IsOptional()
  @IsString()
  conversationSummary?: string;

  @ApiProperty({
    example: 2,
    required: false,
    description: 'Số ngày còn lại đến sự kiện tặng quà',
  })
  @IsOptional()
  @IsNumber()
  daysUntilEvent?: number;
}
