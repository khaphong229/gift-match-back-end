import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import ms from 'ms';
import crypto from 'crypto';
import { randomStringGenerator } from '@nestjs/common/utils/random-string-generator.util';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService, throwBusinessRuleError } from '@app/common';

import { AuthEmailLoginDto } from './dto/auth-email-login.dto';
import { AuthUpdateDto } from './dto/auth-update.dto';
import { AuthProvidersEnum } from './auth-providers.enum';
import { AuthRegisterLoginDto } from './dto/auth-register-login.dto';
import { AuthVerifyOtpDto, AuthResendOtpDto } from './dto/auth-verify-otp.dto';
import { VerifyPasswordResetOtpDto } from './dto/auth-forgot-password.dto';
import { NullableType } from '../../utils/types/nullable.type';
import { LoginResponseDto } from './dto/login-response.dto';
import { JwtRefreshPayloadType } from './strategies/types/jwt-refresh-payload.type';
import { JwtPayloadType } from './strategies/types/jwt-payload.type';
import { UsersService } from '../users/users.service';
import { UpdateUserDto } from '../users/dto/update-user.dto';
import { AllConfigType } from '../../config/config.type';
import { MailService } from '../mail/mail.service';
import { RoleEnum } from '../roles/roles.enum';
import { SessionEntity } from '../session/entities/session.entity';
import { SessionService } from '../session/session.service';
import { StatusEnum } from '../statuses/statuses.enum';
import { UserEntity } from '../users/entities/user.entity';
import { RoleEntity } from '../roles/entities/role.entity';
import { StatusEntity } from '../statuses/entities/status.entity';
import {
  AuthRateLimitAction,
  AuthRateLimitService,
} from '../auth-rate-limit/auth-rate-limit.service';
import { resolveBillingInternalServiceToken } from '../../utils/billing-internal-token.util';

/** Sai OTP quá số lần này sẽ bị khóa xác thực OTP trong `OTP_LOCK_MINUTES` phút. */
const OTP_MAX_FAILED_ATTEMPTS = 5;
const OTP_LOCK_MINUTES = 15;

/** Chống spam mail đặt lại mật khẩu: cách nhau tối thiểu 60 giây, tối đa 5 lần mỗi 15 phút. */
const PASSWORD_RESET_COOLDOWN_SECONDS = 60;
const PASSWORD_RESET_MAX_REQUESTS = 5;
const PASSWORD_RESET_WINDOW_MINUTES = 15;
const PASSWORD_RESET_OTP_MINUTES = 5;

/** Chống spam mail gửi lại OTP: cách nhau tối thiểu 60 giây, tối đa 5 lần mỗi 15 phút. */
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_RESEND_MAX_REQUESTS = 5;
const OTP_RESEND_WINDOW_MINUTES = 15;

export interface SocialPayload {
  id: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  email?: string;
  emailVerified?: boolean;
  picture?: string;
}

/**
 * Auth Service — Phân hệ M01: Auth & Quản lý Tài khoản (GiftMatch)
 * Quản lý đăng nhập, đăng ký, xác thực token JWT, khôi phục mật khẩu và session.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    private readonly sessionService: SessionService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService<AllConfigType>,
    private readonly rateLimit: AuthRateLimitService,
    @Optional() private readonly resilientHttp?: ResilientHttpService,
  ) {}

  // 1. Nhóm Đăng nhập (Login)

  /**
   * Đăng nhập chuẩn bằng Email và Mật khẩu
   */
  async validateLogin(loginDto: AuthEmailLoginDto): Promise<LoginResponseDto> {
    const user = await this.usersService.findByEmail(loginDto.email);
    if (!user) {
      throw this.invalidLoginException({ email: 'Tài khoản không tồn tại' });
    }

    if (user.provider !== AuthProvidersEnum.email) {
      throw this.invalidLoginException({
        email: `Tài khoản này được đăng ký bằng ${user.provider}. Vui lòng đăng nhập bằng ${user.provider}.`,
      });
    }

    if (!user.password) {
      throw this.invalidLoginException({
        password: 'Mật khẩu không chính xác',
      });
    }

    const isPasswordValid = await bcrypt.compare(
      loginDto.password,
      user.password,
    );
    if (!isPasswordValid) {
      throw this.invalidLoginException({
        password: 'Mật khẩu không chính xác',
      });
    }

    // Kiểm tra trạng thái SAU khi đúng mật khẩu, để người lạ không dò được email nào chưa kích hoạt.
    if (user.status?.id?.toString() !== StatusEnum.active.toString()) {
      // Chưa xác thực email: còn mã OTP (mã chỉ bị xóa khi kích hoạt). Tài khoản bị
      // vô hiệu hóa là tài khoản đã kích hoạt trước đó nên không còn mã OTP.
      if (user.otpCode) {
        throwBusinessRuleError(
          HttpStatus.FORBIDDEN,
          'EMAIL_NOT_VERIFIED',
          'Tài khoản chưa xác thực email. Vui lòng nhập mã OTP đã gửi tới email hoặc yêu cầu gửi lại mã.',
          { email: user.email },
        );
      }
      throwBusinessRuleError(
        HttpStatus.FORBIDDEN,
        'ACCOUNT_INACTIVE',
        'Tài khoản đã bị vô hiệu hóa.',
      );
    }

    const normalizedLoginReferralCode = loginDto.referralCode
      ?.trim()
      .toUpperCase();
    if (normalizedLoginReferralCode && !user.referredByCode) {
      await this.usersService.setReferredByCodeIfEmpty(
        user.id,
        normalizedLoginReferralCode,
      );
      user.referredByCode = normalizedLoginReferralCode;
    }

    const sessionHash = this.generateSessionHash();
    const session = await this.sessionService.create({
      user,
      hash: sessionHash,
    });

    const tokens = await this.getTokensData({
      id: user.id,
      role: user.role,
      sessionId: session.id,
      hash: sessionHash,
    });

    if (Number(user.role?.id) !== Number(RoleEnum.admin)) {
      await this.notifyBillingReferralRegistered(user, {
        allowAttributionLookup: true,
      });
    }

    return {
      token: tokens.token,
      refreshToken: tokens.refreshToken,
      tokenExpires: tokens.tokenExpires,
      user,
    };
  }

  /**
   * Đăng nhập một chạm bằng mạng xã hội (Google OAuth 2.0)
   * Tự động đăng ký tài khoản mới nếu chưa tồn tại, hoặc liên kết / kích hoạt tài khoản có sẵn.
   */
  async validateSocialLogin(
    authProvider: string,
    socialData: SocialPayload,
    referralCode?: string,
  ): Promise<LoginResponseDto> {
    const normalizedReferralCode = referralCode?.trim().toUpperCase() || null;
    const socialId = socialData.id?.trim();
    if (!socialId) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_SOCIAL_PROFILE',
        'Không thể xác định danh tính tài khoản Google.',
      );
    }

    const socialEmail = socialData.email?.trim().toLowerCase();
    if (!socialEmail) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'GOOGLE_EMAIL_MISSING',
        'Tài khoản Google không cung cấp địa chỉ email.',
      );
    }

    if (!socialData.emailVerified) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'GOOGLE_EMAIL_NOT_VERIFIED',
        'Email Google chưa được xác minh.',
      );
    }

    const resolvedFullName =
      socialData.fullName?.trim() ||
      [socialData.firstName, socialData.lastName]
        .filter(Boolean)
        .join(' ')
        .trim() ||
      null;

    const socialAvatarUrl = socialData.picture?.trim() || null;

    const [userByEmail, userBySocial] = await Promise.all([
      this.usersService.findByEmail(socialEmail),
      this.usersService.findBySocialIdAndProvider({
        socialId,
        provider: authProvider,
      }),
    ]);

    let user: NullableType<UserEntity> = userBySocial;

    if (user) {
      if (user.status?.id?.toString() === StatusEnum.inactive.toString()) {
        throwBusinessRuleError(
          HttpStatus.FORBIDDEN,
          'ACCOUNT_INACTIVE',
          'Tài khoản đã bị vô hiệu hóa.',
        );
      }

      const patch: UpdateUserDto = {};
      if (!user.email && !userByEmail) {
        patch.email = socialEmail;
      }
      if (!user.firstName && socialData.firstName) {
        patch.firstName = socialData.firstName;
      }
      if (!user.lastName && socialData.lastName) {
        patch.lastName = socialData.lastName;
      }
      if (!user.fullName && resolvedFullName) {
        patch.fullName = resolvedFullName;
      }
      if (!user.avatarUrl && socialAvatarUrl) {
        patch.avatarUrl = socialAvatarUrl;
      }

      if (Object.keys(patch).length > 0) {
        user = (await this.usersService.update(user.id, patch)) ?? user;
      }
    } else if (userByEmail) {
      user = userByEmail;
      if (user.status?.id?.toString() === StatusEnum.inactive.toString()) {
        const activationPatch: UpdateUserDto = {
          provider: authProvider,
          socialId,
          status: { id: StatusEnum.active } as StatusEntity,
          otpCode: null,
          otpExpiresAt: null,
          ...(!user.firstName && socialData.firstName
            ? { firstName: socialData.firstName }
            : {}),
          ...(!user.lastName && socialData.lastName
            ? { lastName: socialData.lastName }
            : {}),
          ...(!user.fullName && resolvedFullName
            ? { fullName: resolvedFullName }
            : {}),
          ...(!user.avatarUrl && socialAvatarUrl
            ? { avatarUrl: socialAvatarUrl }
            : {}),
        };
        user =
          (await this.usersService.update(user.id, activationPatch)) ?? user;
        await this.notifyBillingReferralRegistered(user);
      } else if (!user.avatarUrl && socialAvatarUrl) {
        user =
          (await this.usersService.update(user.id, {
            avatarUrl: socialAvatarUrl,
          })) ?? user;
      }
    } else {
      const created = await this.usersService.create({
        email: socialEmail,
        firstName: socialData.firstName ?? null,
        lastName: socialData.lastName ?? null,
        fullName: resolvedFullName,
        avatarUrl: socialAvatarUrl,
        socialId,
        provider: authProvider,
        role: { id: RoleEnum.user },
        status: { id: StatusEnum.active },
        referredByCode: normalizedReferralCode,
      });
      user = await this.usersService.findById(created.id);
      if (user) {
        await this.notifyBillingReferralRegistered(user);
      }
    }

    if (!user) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'USER_NOT_FOUND',
        'Không tìm thấy hoặc không thể tạo tài khoản người dùng.',
      );
    }

    if (normalizedReferralCode && !user.referredByCode) {
      await this.usersService.setReferredByCodeIfEmpty(
        user.id,
        normalizedReferralCode,
      );
      user.referredByCode = normalizedReferralCode;
    }

    const sessionHash = this.generateSessionHash();
    const session = await this.sessionService.create({
      user,
      hash: sessionHash,
    });

    const tokens = await this.getTokensData({
      id: user.id,
      role: user.role,
      sessionId: session.id,
      hash: sessionHash,
    });

    if (Number(user.role?.id) !== Number(RoleEnum.admin)) {
      await this.notifyBillingReferralRegistered(user, {
        allowAttributionLookup: true,
      });
    }

    return {
      token: tokens.token,
      refreshToken: tokens.refreshToken,
      tokenExpires: tokens.tokenExpires,
      user,
    };
  }

  // 2. Nhóm Đăng ký & Xác thực Email

  /**
   * Đăng ký tài khoản mới bằng Email
   * Tạo tài khoản ở trạng thái 'Inactive' và gửi mã xác thực OTP 6 số qua Email.
   */
  async register(dto: AuthRegisterLoginDto): Promise<void> {
    const otp = crypto.randomInt(100000, 999999).toString();
    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000); // Có hiệu lực 5 phút

    let firstName: string | null = null;
    let lastName: string | null = null;
    if (dto.fullName) {
      const parts = dto.fullName.trim().split(/\s+/);
      if (parts.length === 1) {
        firstName = parts[0];
      } else if (parts.length > 1) {
        firstName = parts[parts.length - 1];
        lastName = parts.slice(0, -1).join(' ');
      }
    }

    const createdUser = await this.usersService.create({
      ...dto,
      fullName: dto.fullName,
      firstName,
      lastName,
      email: dto.email,
      role: { id: RoleEnum.user },
      status: { id: StatusEnum.inactive },
      otpCode: otp,
      otpExpiresAt,
      referredByCode: dto.referralCode ?? null,
    });

    // Mail OTP lúc đăng ký cũng bắt đầu tính cooldown cho nút "gửi lại mã".
    try {
      await this.rateLimit.markAttempt(
        AuthRateLimitAction.OTP_RESEND,
        AuthRateLimitService.userKey(createdUser.id),
      );
    } catch (error: unknown) {
      this.logger.warn(
        `Không ghi được mốc gửi OTP cho userId=${createdUser.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    // Gửi email OTP bất đồng bộ ở background, không chặn luồng phản hồi HTTP
    void this.mailService
      .sendSignUpOtp({
        to: dto.email,
        data: { otp, minutes: 5 },
      })
      .catch((error: unknown) => {
        const errorMsg = error instanceof Error ? error.stack : String(error);
        this.logger.error(
          `[Background Email Error] Không thể gửi OTP tới ${dto.email}: ${errorMsg}`,
        );
      });
  }

  /**
   * Xác thực mã OTP 6 số để kích hoạt tài khoản
   */
  async verifyOtp(dto: AuthVerifyOtpDto): Promise<void> {
    const user = await this.usersService.findByEmail(dto.email);

    if (!user) {
      throw new NotFoundException({
        status: HttpStatus.NOT_FOUND,
        error: 'Tài khoản không tồn tại',
        message: 'Tài khoản không tồn tại',
      });
    }

    if (user.status?.id?.toString() === StatusEnum.active.toString()) {
      return;
    }

    const otpSubject = AuthRateLimitService.userKey(user.id);
    const activeLock = await this.rateLimit.getActiveLock(
      AuthRateLimitAction.OTP_VERIFY,
      otpSubject,
    );
    if (activeLock) {
      this.throwOtpLocked(activeLock);
    }

    if (!user.otpCode || user.otpCode !== dto.otp) {
      const failure = await this.rateLimit.registerFailure(
        AuthRateLimitAction.OTP_VERIFY,
        otpSubject,
        OTP_MAX_FAILED_ATTEMPTS,
        OTP_LOCK_MINUTES * 60,
      );
      // `null`: một request song song vừa khóa tài khoản trước request này.
      if (!failure) {
        this.throwOtpLocked(null);
      }
      if (failure.lockedUntil && failure.lockedUntil > new Date()) {
        this.throwOtpLocked(failure.lockedUntil);
      }

      const remainingAttempts = Math.max(
        0,
        OTP_MAX_FAILED_ATTEMPTS - failure.failedAttempts,
      );
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errorCode: 'INVALID_OTP',
        errors: {
          otp: `Mã OTP không chính xác. Bạn còn ${remainingAttempts} lần thử.`,
        },
        details: { remainingAttempts },
      });
    }

    if (!user.otpExpiresAt || new Date() > new Date(user.otpExpiresAt)) {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: { otp: 'Mã OTP đã hết hạn, vui lòng yêu cầu gửi lại mã mới' },
      });
    }

    user.status = { id: StatusEnum.active } as StatusEntity;
    user.otpCode = null;
    user.otpExpiresAt = null;

    await this.usersService.update(user.id, user);
    await this.rateLimit.reset(AuthRateLimitAction.OTP_VERIFY, otpSubject);
    await this.notifyBillingReferralRegistered(user);
  }

  private throwSocialAccountNoPassword(provider: string): never {
    const providerName =
      provider === AuthProvidersEnum.google.toString() ? 'Google' : provider;
    const message = `Tài khoản này đăng nhập bằng ${providerName}, vui lòng dùng nút Đăng nhập với ${providerName}.`;
    throw new UnprocessableEntityException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      errorCode: 'SOCIAL_ACCOUNT_NO_PASSWORD',
      message,
      errors: { email: message },
      details: { provider },
    });
  }

  private throwMailRateLimited(
    errorCode: string,
    reason: string,
    retryAfterSeconds: number,
  ): never {
    const waitText =
      retryAfterSeconds < 60
        ? `${retryAfterSeconds} giây`
        : `${Math.ceil(retryAfterSeconds / 60)} phút`;
    return throwBusinessRuleError(
      HttpStatus.TOO_MANY_REQUESTS,
      errorCode,
      `${reason} Vui lòng thử lại sau ${waitText}.`,
      { retryAfterSeconds },
    );
  }

  private throwOtpLocked(lockedUntil: Date | null): never {
    const retryAfterSeconds = lockedUntil
      ? Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000))
      : OTP_LOCK_MINUTES * 60;
    const retryAfterMinutes = Math.ceil(retryAfterSeconds / 60);
    return throwBusinessRuleError(
      HttpStatus.TOO_MANY_REQUESTS,
      'OTP_TOO_MANY_ATTEMPTS',
      `Bạn đã nhập sai OTP quá ${OTP_MAX_FAILED_ATTEMPTS} lần. Vui lòng thử lại sau ${retryAfterMinutes} phút.`,
      {
        retryAfterSeconds,
        lockedUntil: lockedUntil ? lockedUntil.toISOString() : null,
      },
    );
  }

  /**
   * Gửi sự kiện xác thực đăng ký / đăng nhập (`REGISTERED`) sang SVC-5 (`billing-service`) để ghi nhận/cộng thưởng giới thiệu.
   */
  private async notifyBillingReferralRegistered(
    user: UserEntity,
    options?: { allowAttributionLookup?: boolean },
  ): Promise<void> {
    const referralCode = user.referredByCode?.trim().toUpperCase();
    const allowAttributionLookup = options?.allowAttributionLookup === true;
    if ((!referralCode && !allowAttributionLookup) || !this.resilientHttp) {
      return;
    }

    const serviceToken = resolveBillingInternalServiceToken();
    if (!serviceToken) {
      if (referralCode) {
        this.logger.warn(
          `[Referral Sync] Bỏ qua gửi sự kiện REGISTERED cho userId=${user.id} vì thiếu BILLING_INTERNAL_SERVICE_TOKEN/BILLING_INTERNAL_SERVICE_TOKENS.`,
        );
      }
      return;
    }

    const billingUrl = (
      process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005'
    ).replace(/\/+$/, '');

    try {
      await this.resilientHttp.request({
        serviceName: 'billing-service',
        url: `${billingUrl}/api/v1/internal/referrals/eligible-event`,
        method: 'POST',
        headers: {
          'x-internal-service-name': 'user-service',
          'x-internal-service-token': serviceToken,
        },
        body: {
          eventId: `user-registered:${user.id}`,
          referredUserId: user.id,
          ...(referralCode ? { referralCode } : {}),
          stage: 'REGISTERED',
          occurredAt: new Date().toISOString(),
        },
        timeoutMs: referralCode ? 2500 : 1500,
        maxRetries: referralCode ? 1 : 0,
      });
    } catch (error: unknown) {
      if (
        !referralCode &&
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.NOT_FOUND
      ) {
        return;
      }
      this.logger.warn(
        `[Referral Sync] Không thể đồng bộ sự kiện REGISTERED cho userId=${user.id}${referralCode ? ` (code=${referralCode})` : ''}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * Gửi lại mã OTP mới khi mã cũ hết hạn
   */
  async resendOtp(dto: AuthResendOtpDto): Promise<void> {
    const user = await this.usersService.findByEmail(dto.email);

    if (!user) {
      throw new NotFoundException({
        status: HttpStatus.NOT_FOUND,
        error: 'Tài khoản không tồn tại',
        message: 'Tài khoản không tồn tại',
      });
    }

    if (user.status?.id?.toString() === StatusEnum.active.toString()) {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: { email: 'Tài khoản này đã được kích hoạt từ trước' },
      });
    }

    const slot = await this.rateLimit.consumeWindow(
      AuthRateLimitAction.OTP_RESEND,
      AuthRateLimitService.userKey(user.id),
      {
        cooldownSeconds: OTP_RESEND_COOLDOWN_SECONDS,
        maxRequests: OTP_RESEND_MAX_REQUESTS,
        windowSeconds: OTP_RESEND_WINDOW_MINUTES * 60,
      },
    );
    if (!slot.allowed) {
      this.throwMailRateLimited(
        'OTP_RESEND_TOO_MANY_REQUESTS',
        'Bạn đã yêu cầu gửi lại mã OTP quá nhiều lần.',
        slot.retryAfterSeconds,
      );
    }

    const otp = crypto.randomInt(100000, 999999).toString();
    const otpExpiresAt = new Date(Date.now() + 5 * 60 * 1000);

    user.otpCode = otp;
    user.otpExpiresAt = otpExpiresAt;
    await this.usersService.update(user.id, user);

    // Gửi email OTP bất đồng bộ ở background, không chặn luồng phản hồi HTTP
    void this.mailService
      .sendSignUpOtp({
        to: dto.email,
        data: { otp, minutes: 5 },
      })
      .catch((error: unknown) => {
        const errorMsg = error instanceof Error ? error.stack : String(error);
        this.logger.error(
          `[Background Email Error] Không thể gửi OTP tới ${dto.email}: ${errorMsg}`,
        );
      });
  }

  /**
   * Xác nhận đổi sang địa chỉ Email mới
   */
  async confirmNewEmail(hash: string): Promise<void> {
    let userId: UserEntity['id'];
    let newEmail: UserEntity['email'];

    try {
      const jwtData = await this.jwtService.verifyAsync<{
        confirmEmailUserId: UserEntity['id'];
        newEmail: UserEntity['email'];
      }>(hash, {
        secret: this.configService.getOrThrow('auth.confirmEmailSecret', {
          infer: true,
        }),
        algorithms: ['HS256'],
      });
      userId = jwtData.confirmEmailUserId;
      newEmail = jwtData.newEmail;
    } catch {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: { hash: 'invalidHash' },
      });
    }

    const user = await this.usersService.findById(userId);
    if (!user) {
      throw new NotFoundException({
        status: HttpStatus.NOT_FOUND,
        error: 'notFound',
      });
    }

    user.email = newEmail;
    user.status = { id: StatusEnum.active } as StatusEntity;
    await this.usersService.update(user.id, user);
  }

  // 3. Nhóm Khôi phục mật khẩu (Forgot & Reset)

  /**
   * Yêu cầu khôi phục mật khẩu qua Email
   */
  async forgotPassword(
    email: string,
    method: 'link' | 'otp' = 'link',
  ): Promise<void> {
    const user = await this.usersService.findByEmail(email);

    if (!user) {
      const uniformErrors = this.configService.getOrThrow(
        'auth.uniformErrors',
        { infer: true },
      );
      if (uniformErrors) {
        return;
      }
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: { email: 'Email không tồn tại trong hệ thống' },
      });
    }

    // Tài khoản đăng nhập bằng mạng xã hội không dùng mật khẩu (validateLogin chỉ nhận
    // provider = email), nên không gửi liên kết đặt lại mật khẩu vô tác dụng.
    if (user.provider !== AuthProvidersEnum.email) {
      const uniformErrors = this.configService.getOrThrow(
        'auth.uniformErrors',
        { infer: true },
      );
      if (uniformErrors) {
        return;
      }
      this.throwSocialAccountNoPassword(user.provider);
    }

    const slot = await this.rateLimit.consumeWindow(
      AuthRateLimitAction.PASSWORD_RESET,
      AuthRateLimitService.userKey(user.id),
      {
        cooldownSeconds: PASSWORD_RESET_COOLDOWN_SECONDS,
        maxRequests: PASSWORD_RESET_MAX_REQUESTS,
        windowSeconds: PASSWORD_RESET_WINDOW_MINUTES * 60,
      },
    );
    if (!slot.allowed) {
      this.throwMailRateLimited(
        'PASSWORD_RESET_TOO_MANY_REQUESTS',
        'Bạn đã yêu cầu đặt lại mật khẩu quá nhiều lần.',
        slot.retryAfterSeconds,
      );
    }

    if (method === 'otp') {
      const otp = crypto.randomInt(100000, 1000000).toString();
      await this.usersService.savePasswordResetOtp(
        user.id,
        this.passwordResetDigest(user, otp),
        new Date(Date.now() + PASSWORD_RESET_OTP_MINUTES * 60_000),
      );
      void this.mailService
        .sendPasswordResetOtp({
          to: email,
          data: { otp, minutes: PASSWORD_RESET_OTP_MINUTES },
        })
        .catch(() => {
          this.logger.error(
            `Không gửi được OTP đặt lại mật khẩu cho userId=${user.id}`,
          );
        });
      return;
    }

    const tokenExpiresIn = this.configService.getOrThrow('auth.forgotExpires', {
      infer: true,
    });
    const tokenExpires = Date.now() + ms(tokenExpiresIn);

    const hash = await this.jwtService.signAsync(
      { forgotUserId: user.id },
      {
        secret: this.getForgotSecret(user),
        expiresIn: tokenExpiresIn,
      },
    );

    // Gửi email khôi phục mật khẩu bất đồng bộ (non-blocking)
    void this.mailService
      .forgotPassword({
        to: email,
        data: { hash, tokenExpires },
      })
      .catch((error: unknown) => {
        const errorMsg = error instanceof Error ? error.stack : String(error);
        this.logger.error(
          `[Background Email Error] Không thể gửi liên kết đặt lại mật khẩu tới ${email}: ${errorMsg}`,
        );
      });
  }

  private passwordResetDigest(user: UserEntity, otp: string): string {
    return crypto
      .createHmac('sha256', this.getForgotSecret(user))
      .update(JSON.stringify(['password-reset', user.id, user.email, otp]))
      .digest('hex');
  }

  async verifyPasswordResetOtp(
    dto: VerifyPasswordResetOtpDto,
  ): Promise<{ hash: string }> {
    const user = await this.usersService.findByEmail(dto.email);
    if (user?.provider !== AuthProvidersEnum.email) {
      return this.invalidPasswordResetOtp();
    }
    // Giữ lượt trước khi kiểm tra để các request đồng thời cũng chịu giới hạn.
    const action = AuthRateLimitAction.PASSWORD_RESET_OTP_VERIFY;
    const key = AuthRateLimitService.userKey(user.id);
    const slot = await this.rateLimit.consumeWindow(action, key, {
      cooldownSeconds: 1,
      maxRequests: OTP_MAX_FAILED_ATTEMPTS,
      windowSeconds: OTP_LOCK_MINUTES * 60,
    });
    if (!slot.allowed) {
      this.throwMailRateLimited(
        'PASSWORD_RESET_OTP_TOO_MANY_REQUESTS',
        'Bạn đã xác minh mã đặt lại mật khẩu quá nhiều lần.',
        slot.retryAfterSeconds,
      );
    }
    const consumed = await this.usersService.consumePasswordResetOtp(
      user.id,
      this.passwordResetDigest(user, dto.otp),
    );
    if (!consumed) return this.invalidPasswordResetOtp();
    await this.rateLimit.reset(action, key);
    return {
      hash: await this.jwtService.signAsync(
        { forgotUserId: user.id, forgotEmail: user.email },
        {
          secret: this.getForgotSecret(user),
          expiresIn: PASSWORD_RESET_OTP_MINUTES * 60,
        },
      ),
    };
  }

  private invalidPasswordResetOtp(): never {
    return throwBusinessRuleError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'INVALID_PASSWORD_RESET_OTP',
      'Mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.',
    );
  }

  /** Dùng chung cho liên kết qua email và hash nhận sau khi xác minh OTP. */
  async resetPassword(hash: string, password: string): Promise<void> {
    let userId: UserEntity['id'] | undefined;

    try {
      const jwtData = this.jwtService.decode<{
        forgotUserId?: UserEntity['id'];
      } | null>(hash);
      userId = jwtData?.forgotUserId;
    } catch {
      userId = undefined;
    }

    let user: NullableType<UserEntity> = null;
    if (userId !== undefined && userId !== null) {
      try {
        user = await this.usersService.findById(userId);
      } catch {
        user = null;
      }
    }

    if (!user) {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: {
          hash: 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn',
        },
      });
    }

    try {
      const grant = await this.jwtService.verifyAsync<{ forgotEmail?: string }>(
        hash,
        {
          secret: this.getForgotSecret(user),
          algorithms: ['HS256'],
        },
      );
      if (grant.forgotEmail !== undefined && grant.forgotEmail !== user.email) {
        throw new Error('Email đã thay đổi');
      }
    } catch {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: {
          hash: 'Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn',
        },
      });
    }

    // Chặn cả liên kết đã phát hành trước đó cho tài khoản mạng xã hội.
    if (user.provider !== AuthProvidersEnum.email) {
      this.throwSocialAccountNoPassword(user.provider);
    }

    if (!(await this.usersService.replaceForgottenPassword(user, password))) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_PASSWORD_RESET_HASH',
        'Mã đặt lại mật khẩu đã hết hạn hoặc đã được sử dụng.',
      );
    }
  }

  // 4. Nhóm Quản lý phiên (Refresh Token & Logout)

  /**
   * Cấp lại Access Token mới bằng Refresh Token (Token Rotation)
   */
  async refreshToken(
    data: Pick<JwtRefreshPayloadType, 'sessionId' | 'hash'>,
  ): Promise<Omit<LoginResponseDto, 'user'>> {
    const newSessionHash = this.generateSessionHash();

    const session = await this.sessionService.updateByHash(
      { id: data.sessionId, hash: data.hash },
      { hash: newSessionHash },
    );

    if (!session) {
      throw new UnauthorizedException();
    }

    const user = await this.usersService.findById(session.user.id);
    // Tài khoản bị khóa không được cấp token mới, để phiên đang mở tự hết hạn.
    if (
      !user?.role ||
      user.status?.id?.toString() !== StatusEnum.active.toString()
    ) {
      throw new UnauthorizedException();
    }

    const tokens = await this.getTokensData({
      id: session.user.id,
      role: { id: user.role.id } as RoleEntity,
      sessionId: session.id,
      hash: newSessionHash,
    });

    return {
      token: tokens.token,
      refreshToken: tokens.refreshToken,
      tokenExpires: tokens.tokenExpires,
    };
  }

  /**
   * Đăng xuất phiên làm việc hiện tại: Xóa Session khỏi Database
   */
  async logout(data: Pick<JwtPayloadType, 'sessionId'>): Promise<void> {
    await this.sessionService.deleteById(data.sessionId);
  }

  // 5. Nhóm Hồ sơ người dùng hiện tại (Me & Update)

  /**
   * Lấy thông tin cá nhân của User từ JWT payload
   */
  async me(userJwtPayload: JwtPayloadType): Promise<NullableType<UserEntity>> {
    return this.usersService.findById(userJwtPayload.id);
  }

  /**
   * Cập nhật thông tin cá nhân hoặc Đổi mật khẩu
   */
  async update(
    userJwtPayload: JwtPayloadType,
    userDto: AuthUpdateDto,
  ): Promise<NullableType<UserEntity>> {
    const currentUser = await this.usersService.findById(userJwtPayload.id);
    if (!currentUser) {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: { user: 'userNotFound' },
      });
    }

    // Đổi mật khẩu
    if (userDto.password) {
      if (!userDto.oldPassword) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: { oldPassword: 'missingOldPassword' },
        });
      }

      if (!currentUser.password) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: { oldPassword: 'incorrectOldPassword' },
        });
      }

      const isOldPasswordCorrect = await bcrypt.compare(
        userDto.oldPassword,
        currentUser.password,
      );
      if (!isOldPasswordCorrect) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: { oldPassword: 'incorrectOldPassword' },
        });
      }

      await this.sessionService.deleteByUserIdWithExclude({
        userId: currentUser.id,
        excludeSessionId: userJwtPayload.sessionId,
      });
    }

    // Đổi email
    if (userDto.email && userDto.email !== currentUser.email) {
      const userByEmail = await this.usersService.findByEmail(userDto.email);
      if (userByEmail && userByEmail.id !== currentUser.id) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: { email: 'emailExists' },
        });
      }

      const confirmHash = await this.jwtService.signAsync(
        {
          confirmEmailUserId: currentUser.id,
          newEmail: userDto.email,
        },
        {
          secret: this.configService.getOrThrow('auth.confirmEmailSecret', {
            infer: true,
          }),
          expiresIn: this.configService.getOrThrow('auth.confirmEmailExpires', {
            infer: true,
          }),
        },
      );

      await this.mailService.confirmNewEmail({
        to: userDto.email,
        data: { hash: confirmHash },
      });
    }

    delete userDto.email;
    delete userDto.oldPassword;

    await this.usersService.update(userJwtPayload.id, userDto);
    return this.usersService.findById(userJwtPayload.id);
  }

  /**
   * Xóa mềm (Soft Delete) tài khoản người dùng
   */
  async softDelete(userJwtPayload: JwtPayloadType): Promise<void> {
    await this.usersService.remove(userJwtPayload.id);
  }

  // 6. Các hàm tiện ích riêng (Private Helpers)

  /**
   * Sinh chuỗi SHA-256 ngẫu nhiên đại diện cho Session
   */
  private generateSessionHash(): string {
    return crypto
      .createHash('sha256')
      .update(randomStringGenerator())
      .digest('hex');
  }

  /**
   * Chuẩn hóa lỗi đăng nhập trả về mã 422 Unprocessable Entity
   */
  private invalidLoginException(
    errors: Record<string, string>,
  ): UnprocessableEntityException {
    const uniformErrors = this.configService.getOrThrow('auth.uniformErrors', {
      infer: true,
    });

    return new UnprocessableEntityException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      errors: uniformErrors
        ? {
            email: 'Email hoặc mật khẩu không chính xác',
            password: 'Email hoặc mật khẩu không chính xác',
          }
        : errors,
    });
  }

  /**
   * Tạo secret động cho luồng quên mật khẩu: kết hợp bí mật gốc + mật khẩu hiện tại
   */
  private getForgotSecret(user: UserEntity): string {
    const forgotSecret = this.configService.getOrThrow('auth.forgotSecret', {
      infer: true,
    });
    return `${forgotSecret}${user.password ?? ''}`;
  }

  /**
   * Ký đồng thời Access Token (1h) và Refresh Token (30d)
   */
  private async getTokensData(data: {
    id: UserEntity['id'];
    role: UserEntity['role'];
    sessionId: SessionEntity['id'];
    hash: SessionEntity['hash'];
  }): Promise<{ token: string; refreshToken: string; tokenExpires: number }> {
    const tokenExpiresIn = this.configService.getOrThrow('auth.expires', {
      infer: true,
    });
    const tokenExpires = Date.now() + ms(tokenExpiresIn);

    const [token, refreshToken] = await Promise.all([
      this.jwtService.signAsync(
        {
          id: data.id,
          role: data.role,
          sessionId: data.sessionId,
        },
        {
          secret: this.configService.getOrThrow('auth.secret', { infer: true }),
          expiresIn: tokenExpiresIn,
        },
      ),
      this.jwtService.signAsync(
        {
          sessionId: data.sessionId,
          hash: data.hash,
        },
        {
          secret: this.configService.getOrThrow('auth.refreshSecret', {
            infer: true,
          }),
          expiresIn: this.configService.getOrThrow('auth.refreshExpires', {
            infer: true,
          }),
        },
      ),
    ]);

    return {
      token,
      refreshToken,
      tokenExpires,
    };
  }
}
