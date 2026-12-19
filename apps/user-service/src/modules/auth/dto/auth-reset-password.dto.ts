import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, MaxLength, MinLength } from 'class-validator';

export class AuthResetPasswordDto {
  @ApiProperty({ example: 'newPassword123' })
  @IsNotEmpty({ message: 'Vui lòng nhập mật khẩu mới' })
  @MinLength(6, { message: 'Mật khẩu mới phải có tối thiểu 6 ký tự' })
  @MaxLength(64, { message: 'Mật khẩu không được vượt quá 64 ký tự' })
  password: string;

  @ApiProperty()
  @IsNotEmpty({ message: 'Mã xác thực không hợp lệ' })
  hash: string;
}
