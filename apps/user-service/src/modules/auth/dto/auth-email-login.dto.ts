import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { lowerCaseTransformer } from '../../../utils/transformers/lower-case.transformer';

export class AuthEmailLoginDto {
  @ApiProperty({ example: 'test1@example.com', type: String })
  @Transform(lowerCaseTransformer)
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @ApiProperty()
  @IsNotEmpty()
  password: string;

  @ApiPropertyOptional({
    example: 'GM0000045D7E5E',
    description: 'Mã giới thiệu từ bạn bè hoặc từ đường link ?ref= (tùy chọn)',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') {
      return undefined;
    }
    const cleaned = value.trim().toUpperCase();
    return cleaned.length > 0 ? cleaned : undefined;
  })
  @IsString()
  @Matches(/^[A-Z0-9_-]{4,32}$/, {
    message:
      'Mã giới thiệu phải gồm 4–32 ký tự chữ hoa, số, dấu gạch ngang hoặc gạch dưới',
  })
  referralCode?: string;
}
