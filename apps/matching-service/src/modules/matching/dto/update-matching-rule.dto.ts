import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, ValidateIf } from 'class-validator';

export class UpdateMatchingRuleDto {
  @ApiPropertyOptional({
    example: 1.5,
    description: 'Điểm cộng/trừ hoặc hệ số Lambda (0.1 - 1.0 cho MMR)',
  })
  @IsOptional()
  @IsNumber()
  scoreDelta?: number;

  @ApiPropertyOptional({
    example: 3.0,
    nullable: true,
    description: 'Giới hạn trần của quy tắc (null nếu không giới hạn)',
  })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  maxCap?: number | null;

  @ApiPropertyOptional({
    example: true,
    description: 'Trạng thái bật/tắt quy tắc',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
