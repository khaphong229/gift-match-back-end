import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  SerializeOptions,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { AuthService } from './auth.service';
import { AuthGoogleService } from './auth-google.service';
import { AuthGoogleLoginDto } from './dto/auth-google-login.dto';
import { LoginResponseDto } from './dto/login-response.dto';
import { AuthProvidersEnum } from './auth-providers.enum';

@ApiTags('Auth')
@Controller({
  path: 'auth/google',
  version: '1',
})
export class AuthGoogleController {
  constructor(
    private readonly authService: AuthService,
    private readonly authGoogleService: AuthGoogleService,
  ) {}

  @ApiOperation({
    summary:
      'Đăng nhập / Đăng ký bằng Google OAuth 2.0 (hỗ trợ Authorization Code Popup và Google ID Token) (M01)',
  })
  @ApiOkResponse({
    type: LoginResponseDto,
  })
  @ResponseMessage('Đăng nhập Google thành công')
  @SerializeOptions({
    groups: ['me'],
  })
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() loginDto: AuthGoogleLoginDto): Promise<LoginResponseDto> {
    const socialData = await this.authGoogleService.getProfileByToken(loginDto);

    return this.authService.validateSocialLogin(
      AuthProvidersEnum.google,
      socialData,
      loginDto.referralCode,
    );
  }
}
