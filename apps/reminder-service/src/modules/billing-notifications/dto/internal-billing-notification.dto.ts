import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Min } from 'class-validator';

export class InternalBillingNotificationDto {
  @ApiProperty({ example: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId!: number;

  @ApiPropertyOptional({ example: 'VIP_ACTIVATED' })
  @IsOptional()
  @IsString()
  notificationType?: string;

  @ApiProperty({ example: 'Nâng cấp gói PLUS thành công' })
  @IsString()
  title!: string;

  @ApiProperty({ example: 'Bạn đã mở khóa tối đa 50 hồ sơ người nhận quà.' })
  @IsString()
  body!: string;

  @ApiPropertyOptional({ example: '/billing' })
  @IsOptional()
  @IsString()
  actionUrl?: string;

  @ApiPropertyOptional({ example: 'Xem gói thành viên' })
  @IsOptional()
  @IsString()
  actionLabel?: string;
}
