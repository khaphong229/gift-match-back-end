import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class AuthGoogleLoginDto {
  @ApiPropertyOptional({
    example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6...',
    description:
      'Google ID Token nhận từ Google Identity Services / One Tap / Mobile SDK',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'idToken không được để trống' })
  idToken?: string;

  @ApiPropertyOptional({
    example: '4/0AcvDMr...',
    description:
      'Authorization Code nhận từ Google OAuth 2.0 Popup / Redirect flow',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'code không được để trống' })
  code?: string;

  @ApiPropertyOptional({
    example: 'postmessage',
    description:
      "Redirect URI dùng khi đổi authorization code (mặc định 'postmessage' cho Google OAuth Popup)",
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'redirectUri không được để trống' })
  redirectUri?: string;

  @ApiPropertyOptional({
    example: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
    description:
      'PKCE code_verifier (nếu Frontend dùng OAuth 2.0 Authorization Code + PKCE)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'codeVerifier không được để trống' })
  codeVerifier?: string;

  @ApiPropertyOptional({
    example: 'GM0000045D7E5E',
    description:
      'Mã giới thiệu từ bạn bè hoặc đường link ?ref= (chỉ áp dụng khi tạo tài khoản mới)',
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
