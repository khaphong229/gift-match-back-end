import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { MatchingSessionStatus } from '../entities/matching-session.entity';

export class AdminMatchingQueryDto {
  @ApiProperty({
    example: 1,
    required: false,
    description: 'Lọc theo ID người dùng',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId?: number;

  @ApiProperty({
    example: 'COMPLETED',
    required: false,
    enum: ['PENDING', 'COMPLETED', 'FAILED_COMPENSATED'],
    description: 'Lọc theo trạng thái phiên',
  })
  @IsOptional()
  @IsEnum(['PENDING', 'COMPLETED', 'FAILED_COMPENSATED'])
  status?: MatchingSessionStatus;

  @ApiProperty({
    example: '2026-11-01',
    required: false,
    description: 'Từ ngày (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiProperty({
    example: '2026-11-30',
    required: false,
    description: 'Đến ngày (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDateString()
  toDate?: string;

  @ApiProperty({ example: 1, required: false, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({ example: 20, required: false, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
