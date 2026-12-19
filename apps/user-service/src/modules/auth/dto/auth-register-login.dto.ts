import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { lowerCaseTransformer } from '../../../utils/transformers/lower-case.transformer';

export class AuthRegisterLoginDto {
  @ApiProperty({ example: 'test1@example.com', type: String })
  @Transform(lowerCaseTransformer)
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'Password123' })
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu' })
  @MinLength(8, { message: 'Mật khẩu phải có tối thiểu 8 ký tự' })
  @MaxLength(64, { message: 'Mật khẩu không được vượt quá 64 ký tự' })
  @Matches(/^(?=.*[A-Za-z])(?=.*\d).+$/, {
    message: 'Mật khẩu phải bao gồm cả chữ cái và chữ số',
  })
  password: string;

  @ApiProperty({ example: 'Dương Văn Tú' })
  @IsNotEmpty({ message: 'Vui lòng nhập họ và tên' })
  fullName: string;

  @ApiPropertyOptional({
    example: 'GM0000045D7E5E',
    description: 'Mã giới thiệu từ bạn bè hoặc từ đường link ?ref=',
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
