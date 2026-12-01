import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';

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
    description:
      'Giờ nhắc điểm danh nhận Xu GiGi hằng ngày, định dạng HH:mm giờ Việt Nam (mặc định 21:00)',
    default: '21:00',
    example: '21:00',
  })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'dailyCheckinRemindTime phải có định dạng HH:mm (00:00 - 23:59)',
  })
  dailyCheckinRemindTime?: string;

  @ApiPropertyOptional({
    description: 'Nhắc quà quay may mắn Lucky Spin',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  luckySpinReminder?: boolean;

  @ApiPropertyOptional({
    description:
      'Bật/tắt thông báo sự kiện đặc biệt & ngày lễ cả nước (như 20/11, 20/10, 8/3, Tết...)',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  remindSpecialHolidays?: boolean;

  @ApiPropertyOptional({
    description:
      'Khung giờ nhắc riêng cho sự kiện đặc biệt cả nước, định dạng HH:mm giờ Việt Nam (mặc định 08:00)',
    default: '08:00',
    example: '08:00',
  })
  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'specialHolidayRemindTime phải có định dạng HH:mm (00:00 - 23:59)',
  })
  specialHolidayRemindTime?: string;

  @ApiPropertyOptional({
    description:
      'Số ngày nhắc trước riêng cho sự kiện đặc biệt cả nước, 0 = đúng ngày (mặc định trước 3 ngày)',
    default: 3,
    example: 3,
    minimum: 0,
    maximum: 30,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  specialHolidayDaysBefore?: number;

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
