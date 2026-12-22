import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  Matches,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { lowerCaseTransformer } from '../../../utils/transformers/lower-case.transformer';

export class AuthForgotPasswordDto {
  @ApiProperty({ example: 'test1@example.com', type: String })
  @Transform(lowerCaseTransformer)
  @IsEmail({}, { message: 'Địa chỉ email không đúng định dạng' })
  @IsNotEmpty({ message: 'Vui lòng nhập địa chỉ email' })
  email: string;

  @ApiPropertyOptional({ enum: ['link', 'otp'], default: 'link' })
  @IsOptional()
  @IsIn(['link', 'otp'])
  method?: 'link' | 'otp';
}

export class VerifyPasswordResetOtpDto {
  @ApiProperty({ example: 'test1@example.com' })
  @Transform(lowerCaseTransformer)
  @IsEmail()
  email: string;

  @ApiProperty({ example: '123456', pattern: '^[0-9]{6}$' })
  @Matches(/^[0-9]{6}$/, { message: 'Mã OTP phải gồm 6 chữ số' })
  otp: string;
}

export class PasswordResetGrantDto {
  @ApiProperty({
    description:
      'Gửi hash này cùng mật khẩu mới đến POST /api/v1/auth/reset/password trong 5 phút.',
  })
  hash: string;
}
