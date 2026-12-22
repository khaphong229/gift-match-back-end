import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Request,
  Post,
  UseGuards,
  Patch,
  Delete,
  SerializeOptions,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiUnprocessableEntityResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { ResponseMessage } from '@app/common';

import { AuthService } from './auth.service';
import { AuthEmailLoginDto } from './dto/auth-email-login.dto';
import {
  AuthForgotPasswordDto,
  PasswordResetGrantDto,
  VerifyPasswordResetOtpDto,
} from './dto/auth-forgot-password.dto';
import { AuthConfirmEmailDto } from './dto/auth-confirm-email.dto';
import { AuthResetPasswordDto } from './dto/auth-reset-password.dto';
import { AuthUpdateDto } from './dto/auth-update.dto';
import { AuthRegisterLoginDto } from './dto/auth-register-login.dto';
import { AuthVerifyOtpDto, AuthResendOtpDto } from './dto/auth-verify-otp.dto';
import { LoginResponseDto } from './dto/login-response.dto';
import { RefreshResponseDto } from './dto/refresh-response.dto';
import { NullableType } from '../../utils/types/nullable.type';
import { UserEntity } from '../users/entities/user.entity';
import type { RequestWithUser } from '../../utils/types/request-with-user.type';
import type { JwtPayloadType } from './strategies/types/jwt-payload.type';
import type { JwtRefreshPayloadType } from './strategies/types/jwt-refresh-payload.type';

/**
 * Auth Controller — Phân hệ M01: Auth & Quản lý Tài khoản (GiftMatch)
 * Tiền tố URL: /api/v1/auth
 */
@ApiTags('Auth')
@Controller({
  path: 'auth',
  version: '1',
})
export class AuthController {
  constructor(private readonly service: AuthService) {}

  // 1. Đăng nhập & Đăng ký cơ bản

  /**
   * POST /api/v1/auth/email/login
   * Đăng nhập bằng Email & Mật khẩu
   */
  @SerializeOptions({
    groups: ['me'],
  })
  @Post('email/login')
  @ResponseMessage('Đăng nhập thành công')
  @ApiOperation({ summary: 'Đăng nhập bằng Email & Mật khẩu (M01)' })
  @ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description:
      'EMAIL_NOT_VERIFIED: tài khoản chưa xác thực OTP (kèm details.email để chuyển sang màn OTP), hoặc ACCOUNT_INACTIVE: tài khoản bị vô hiệu hóa',
  })
  @ApiOkResponse({
    type: LoginResponseDto,
  })
  @HttpCode(HttpStatus.OK)
  public login(@Body() loginDto: AuthEmailLoginDto): Promise<LoginResponseDto> {
    return this.service.validateLogin(loginDto);
  }

  /**
   * POST /api/v1/auth/email/register
   * Đăng ký tài khoản mới bằng Email
   */
  @Post('/email/register')
  @ResponseMessage(
    'Đăng ký thành công. Vui lòng kiểm tra email để nhập mã OTP xác thực.',
  )
  @ApiOperation({
    summary: 'Đăng ký tài khoản mới bằng email & mật khẩu',
  })
  @ApiOkResponse({
    description: 'Đăng ký thành công, đã gửi mã OTP kích hoạt qua email',
  })
  @HttpCode(HttpStatus.OK)
  async register(@Body() createUserDto: AuthRegisterLoginDto) {
    await this.service.register(createUserDto);
    return {
      email: createUserDto.email,
    };
  }

  /**
   * POST /api/v1/auth/email/verify-otp
   * Xác thực mã OTP 6 số để kích hoạt tài khoản
   */
  @Post('email/verify-otp')
  @ApiOperation({
    summary:
      'Xác thực mã OTP 6 số để kích hoạt tài khoản (sai quá 5 lần bị khóa 15 phút)',
  })
  @ApiUnprocessableEntityResponse({
    description: 'INVALID_OTP (kèm details.remainingAttempts) hoặc OTP hết hạn',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description:
      'OTP_TOO_MANY_ATTEMPTS: sai OTP quá 5 lần, kèm details.retryAfterSeconds',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async verifyOtp(@Body() verifyOtpDto: AuthVerifyOtpDto): Promise<void> {
    return this.service.verifyOtp(verifyOtpDto);
  }

  /**
   * POST /api/v1/auth/email/resend-otp
   * Gửi lại mã OTP mới qua Email
   */
  @Post('email/resend-otp')
  @ApiOperation({
    summary:
      'Gửi lại mã OTP mới qua Email (cách nhau tối thiểu 60 giây, tối đa 5 lần/15 phút)',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description:
      'OTP_RESEND_TOO_MANY_REQUESTS: gửi lại quá nhanh hoặc quá 5 lần/15 phút, kèm details.retryAfterSeconds',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  async resendOtp(@Body() resendOtpDto: AuthResendOtpDto): Promise<void> {
    return this.service.resendOtp(resendOtpDto);
  }

  /**
   * POST /api/v1/auth/email/confirm/new
   * Xác nhận đổi sang địa chỉ email mới
   */
  @Post('email/confirm/new')
  @ApiOperation({ summary: 'Xác nhận đổi sang địa chỉ email mới' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async confirmNewEmail(
    @Body() confirmEmailDto: AuthConfirmEmailDto,
  ): Promise<void> {
    return this.service.confirmNewEmail(confirmEmailDto.hash);
  }

  // 2. Khôi phục mật khẩu

  /**
   * POST /api/v1/auth/forgot/password
   * Mặc định gửi liên kết để tương thích với các client cũ.
   */
  @Post('forgot/password')
  @ResponseMessage(
    'Yêu cầu đặt lại mật khẩu đã được gửi đến email của bạn. Vui lòng kiểm tra hộp thư.',
  )
  @ApiOperation({
    summary: 'Gửi liên kết (mặc định) hoặc OTP đặt lại mật khẩu qua email',
    description:
      'Chọn method = otp để nhận mã 6 chữ số có hiệu lực 5 phút. Gửi lại bằng cùng API này.',
  })
  @ApiOkResponse({
    description: 'Đã tiếp nhận yêu cầu khôi phục mật khẩu',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Email không tồn tại, hoặc SOCIAL_ACCOUNT_NO_PASSWORD: tài khoản đăng nhập bằng Google không có mật khẩu để đặt lại',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description:
      'PASSWORD_RESET_TOO_MANY_REQUESTS: gửi lại trong vòng 60 giây hoặc quá 5 lần/15 phút, kèm details.retryAfterSeconds',
  })
  @HttpCode(HttpStatus.OK)
  async forgotPassword(
    @Body() forgotPasswordDto: AuthForgotPasswordDto,
  ): Promise<void> {
    return this.service.forgotPassword(
      forgotPasswordDto.email,
      forgotPasswordDto.method,
    );
  }

  @Post('forgot/password/verify-otp')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Xác thực mã đặt lại mật khẩu thành công.')
  @ApiOperation({ summary: 'Đổi OTP quên mật khẩu lấy hash dùng một lần' })
  @ApiOkResponse({
    type: PasswordResetGrantDto,
    description: 'Lấy data.hash để đặt lại mật khẩu trong 5 phút.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'INVALID_PASSWORD_RESET_OTP: mã sai, hết hạn hoặc đã sử dụng',
  })
  @ApiResponse({
    status: HttpStatus.TOO_MANY_REQUESTS,
    description:
      'PASSWORD_RESET_OTP_TOO_MANY_REQUESTS: vượt giới hạn xác minh OTP',
  })
  verifyPasswordResetOtp(
    @Body() dto: VerifyPasswordResetOtpDto,
  ): Promise<PasswordResetGrantDto> {
    return this.service.verifyPasswordResetOtp(dto);
  }

  /**
   * POST /api/v1/auth/reset/password
   * Đặt lại mật khẩu mới bằng mã hash
   */
  @Post('reset/password')
  @ResponseMessage(
    'Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại bằng mật khẩu mới.',
  )
  @ApiOperation({ summary: 'Đặt lại mật khẩu mới bằng mã hash khôi phục' })
  @ApiOkResponse({
    description: 'Đặt lại mật khẩu thành công',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Liên kết không hợp lệ/hết hạn, hoặc SOCIAL_ACCOUNT_NO_PASSWORD với tài khoản Google',
  })
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() resetPasswordDto: AuthResetPasswordDto): Promise<void> {
    return this.service.resetPassword(
      resetPasswordDto.hash,
      resetPasswordDto.password,
    );
  }

  // 3. Quản lý phiên (Session & Token)

  /**
   * POST /api/v1/auth/refresh
   * Cấp lại Access Token mới bằng Refresh Token
   */
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Làm mới Access Token bằng Refresh Token' })
  @ApiOkResponse({
    type: RefreshResponseDto,
  })
  @SerializeOptions({
    groups: ['me'],
  })
  @Post('refresh')
  @UseGuards(AuthGuard('jwt-refresh'))
  @HttpCode(HttpStatus.OK)
  public refresh(
    @Request() request: RequestWithUser<JwtRefreshPayloadType>,
  ): Promise<RefreshResponseDto> {
    return this.service.refreshToken({
      sessionId: request.user.sessionId,
      hash: request.user.hash,
    });
  }

  /**
   * POST /api/v1/auth/logout
   * Đăng xuất phiên làm việc hiện tại
   */
  @ApiBearerAuth()
  @Post('logout')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Đăng xuất phiên làm việc hiện tại' })
  @HttpCode(HttpStatus.NO_CONTENT)
  public async logout(
    @Request() request: RequestWithUser<JwtPayloadType>,
  ): Promise<void> {
    await this.service.logout({
      sessionId: request.user.sessionId,
    });
  }

  // 4. Hồ sơ người dùng hiện tại (Yêu cầu đăng nhập)

  /**
   * GET /api/v1/auth/me
   * Lấy thông tin cá nhân của tài khoản đang đăng nhập
   */
  @ApiBearerAuth()
  @SerializeOptions({
    groups: ['me'],
  })
  @Get('me')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Lấy thông tin tài khoản hiện tại đang đăng nhập' })
  @ApiOkResponse({
    type: UserEntity,
  })
  @HttpCode(HttpStatus.OK)
  public me(
    @Request() request: RequestWithUser<JwtPayloadType>,
  ): Promise<NullableType<UserEntity>> {
    return this.service.me(request.user);
  }

  /**
   * PATCH /api/v1/auth/me
   * Cập nhật thông tin cá nhân hoặc Đổi mật khẩu
   */
  @ApiBearerAuth()
  @SerializeOptions({
    groups: ['me'],
  })
  @Patch('me')
  @UseGuards(AuthGuard('jwt'))
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cập nhật hồ sơ cá nhân hoặc đổi mật khẩu' })
  @ApiOkResponse({
    type: UserEntity,
  })
  public update(
    @Request() request: RequestWithUser<JwtPayloadType>,
    @Body() userDto: AuthUpdateDto,
  ): Promise<NullableType<UserEntity>> {
    return this.service.update(request.user, userDto);
  }

  /**
   * DELETE /api/v1/auth/me
   * Xóa mềm (Soft Delete) tài khoản cá nhân
   */
  @ApiBearerAuth()
  @Delete('me')
  @UseGuards(AuthGuard('jwt'))
  @ApiOperation({ summary: 'Xóa mềm (Soft Delete) tài khoản cá nhân' })
  @HttpCode(HttpStatus.NO_CONTENT)
  public async delete(
    @Request() request: RequestWithUser<JwtPayloadType>,
  ): Promise<void> {
    return this.service.softDelete(request.user);
  }
}
