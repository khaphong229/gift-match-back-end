import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

export enum NotificationCategoryFilter {
  ALL = 'ALL',
  REMINDER = 'REMINDER',
  COIN = 'COIN',
  SYSTEM = 'SYSTEM',
}

export class QueryNotificationDto {
  @ApiPropertyOptional({
    description: 'ID người dùng cần lấy danh sách thông báo',
    example: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;

  @ApiPropertyOptional({
    description: 'Lọc theo danh mục thông báo',
    enum: NotificationCategoryFilter,
    default: NotificationCategoryFilter.ALL,
  })
  @IsOptional()
  @IsEnum(NotificationCategoryFilter)
  category?: NotificationCategoryFilter;

  @ApiPropertyOptional({
    description: 'Lọc theo trạng thái đã đọc hay chưa (true/false)',
    example: false,
  })
  @IsOptional()
  isRead?: boolean;

  @ApiPropertyOptional({
    description: 'Số trang (bắt đầu từ 1)',
    default: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Số lượng mục trên mỗi trang (tối đa 50)',
    default: 20,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;
}
