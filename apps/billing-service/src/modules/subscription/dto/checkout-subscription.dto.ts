import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CheckoutSubscriptionDto {
  @ApiPropertyOptional({
    example: 1,
    description:
      'Chỉ để tương thích ngược: nếu gửi thì PHẢI trùng userId trong JWT (403 nếu khác).',
  })
  @IsOptional()
  @IsInt()
  userId?: number;

  @ApiProperty({
    example: 'PLUS_MONTHLY',
    description: 'PLUS_MONTHLY | PRO_YEARLY',
  })
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @ApiProperty({ example: 'SEPAY', description: 'SEPAY | PAYOS' })
  @IsString()
  @IsNotEmpty()
  provider: string;
}
