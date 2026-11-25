import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class UpdateNotificationSettingDto {
  @ApiPropertyOptional({
    description: 'Bật/tắt thông báo bảo mật (Bắt buộc, không thể tắt)',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  accountSecurity?: boolean;

  @ApiPropertyOptional({
    description:
      'Bật/tắt thông báo giao dịch trọng yếu (Bắt buộc, không thể tắt)',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  criticalTransactions?: boolean;

  @ApiPropertyOptional({
    description: 'Nhắc sự kiện trước 7 ngày',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  remindEvent7Days?: boolean;

  @ApiPropertyOptional({
    description: 'Nhắc sự kiện trước 3 ngày',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  remindEvent3Days?: boolean;

  @ApiPropertyOptional({
    description: 'Nhắc sự kiện trước 1 ngày',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  remindEvent1Day?: boolean;

  @ApiPropertyOptional({
    description: 'Nhắc sự kiện đúng ngày',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  remindEventSameDay?: boolean;

  @ApiPropertyOptional({
    description: 'Gợi ý quà tặng thông minh',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  giftRecommendations?: boolean;

  @ApiPropertyOptional({
    description: 'Thông báo giảm giá quà đã lưu',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  priceDropAlerts?: boolean;

  @ApiPropertyOptional({
    description: 'Thông báo khuyến mãi và mã giảm giá',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  promotionsAndVouchers?: boolean;

  @ApiPropertyOptional({
    description: 'Nhắc điểm danh nhận Gift Coin hàng ngày',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  dailyCheckinReminder?: boolean;

  @ApiPropertyOptional({
    description: 'Nhắc quà quay may mắn Lucky Spin',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  luckySpinReminder?: boolean;

  @ApiPropertyOptional({
    description: 'Kênh thông báo Web Push',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  channelWebPush?: boolean;

  @ApiPropertyOptional({
    description: 'Kênh thông báo Email',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  channelEmail?: boolean;

  @ApiPropertyOptional({
    description: 'Kênh thông báo In-app',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  channelInApp?: boolean;
}
