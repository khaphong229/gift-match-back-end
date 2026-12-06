import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ResilientHttpService } from '@app/common';
import { AllConfigType } from '../../config/config.type';
import { MailService } from '../mail/mail.service';
import { RoleEnum } from '../roles/roles.enum';
import { SessionService } from '../session/session.service';
import { StatusEnum } from '../statuses/statuses.enum';
import { UserEntity } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { AuthProvidersEnum } from './auth-providers.enum';
import { AuthService } from './auth.service';
import { AuthRateLimitService } from '../auth-rate-limit/auth-rate-limit.service';

function createAuthServiceMocks() {
  const jwtService = {
    signAsync: jest
      .fn()
      .mockResolvedValueOnce('access-jwt-token')
      .mockResolvedValueOnce('refresh-jwt-token'),
  } as unknown as JwtService;

  const usersService = {
    findByEmail: jest.fn(),
    findBySocialIdAndProvider: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  } as unknown as UsersService;

  const sessionService = {
    create: jest.fn().mockResolvedValue({ id: 99, hash: 'session-hash' }),
  } as unknown as SessionService;

  const mailService = {} as unknown as MailService;

  const configMap: Record<string, string | boolean> = {
    'auth.expires': '1h',
    'auth.secret': 'test-jwt-secret',
    'auth.refreshSecret': 'test-refresh-secret',
    'auth.refreshExpires': '30d',
  };
  const configService = {
    getOrThrow: jest.fn((key: string) => configMap[key]),
    get: jest.fn((key: string) => configMap[key]),
  } as unknown as ConfigService<AllConfigType>;

  const resilientHttp = {
    request: jest.fn().mockResolvedValue({ data: { ok: true } }),
  } as unknown as ResilientHttpService;

  const authService = new AuthService(
    jwtService,
    usersService,
    sessionService,
    mailService,
    configService,
    {} as unknown as AuthRateLimitService,
    resilientHttp,
  );

  return {
    authService,
    usersService,
    sessionService,
    resilientHttp,
  };
}

describe('AuthService.validateSocialLogin', () => {
  const originalBillingToken = process.env.BILLING_INTERNAL_SERVICE_TOKEN;

  beforeEach(() => {
    process.env.BILLING_INTERNAL_SERVICE_TOKEN = 'test-internal-billing-token';
  });

  afterAll(() => {
    if (originalBillingToken === undefined) {
      delete process.env.BILLING_INTERNAL_SERVICE_TOKEN;
    } else {
      process.env.BILLING_INTERNAL_SERVICE_TOKEN = originalBillingToken;
    }
  });

  it('should create a new active Google user with fullName and notify referral when referralCode is provided', async () => {
    const { authService, usersService, resilientHttp } =
      createAuthServiceMocks();
    const createdUser = {
      id: 42,
      email: 'newuser@gmail.com',
      firstName: 'An',
      lastName: 'Nguyen',
      fullName: 'Nguyen An',
      provider: AuthProvidersEnum.google,
      socialId: 'sub-new',
      role: { id: RoleEnum.user },
      status: { id: StatusEnum.active },
      referredByCode: 'GMREF01',
    } as unknown as UserEntity;

    jest.spyOn(usersService, 'findByEmail').mockResolvedValue(null);
    jest
      .spyOn(usersService, 'findBySocialIdAndProvider')
      .mockResolvedValue(null);
    const createSpy = jest
      .spyOn(usersService, 'create')
      .mockResolvedValue(createdUser);
    jest.spyOn(usersService, 'findById').mockResolvedValue(createdUser);

    const result = await authService.validateSocialLogin(
      AuthProvidersEnum.google,
      {
        id: 'sub-new',
        email: 'NewUser@gmail.com',
        emailVerified: true,
        firstName: 'An',
        lastName: 'Nguyen',
        fullName: 'Nguyen An',
      },
      'GMREF01',
    );

    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'newuser@gmail.com',
        fullName: 'Nguyen An',
        socialId: 'sub-new',
        provider: AuthProvidersEnum.google,
        referredByCode: 'GMREF01',
      }),
    );
    expect(resilientHttp.request).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'billing-service',
        method: 'POST',
      }),
    );
    expect(result.token).toBe('access-jwt-token');
    expect(result.refreshToken).toBe('refresh-jwt-token');
    expect(result.user.id).toBe(42);
  });

  it('should activate an inactive email user, clear OTP, and link Google socialId', async () => {
    const { authService, usersService, resilientHttp } =
      createAuthServiceMocks();
    const inactiveEmailUser = {
      id: 15,
      email: 'pending@gmail.com',
      provider: AuthProvidersEnum.email,
      status: { id: StatusEnum.inactive },
      role: { id: RoleEnum.user },
      otpCode: '123456',
      referredByCode: 'GMREF02',
    } as unknown as UserEntity;
    const activatedUser = {
      ...inactiveEmailUser,
      provider: AuthProvidersEnum.google,
      socialId: 'sub-activate',
      status: { id: StatusEnum.active },
      otpCode: null,
      otpExpiresAt: null,
    } as unknown as UserEntity;

    jest
      .spyOn(usersService, 'findByEmail')
      .mockResolvedValue(inactiveEmailUser);
    jest
      .spyOn(usersService, 'findBySocialIdAndProvider')
      .mockResolvedValue(null);
    const updateSpy = jest
      .spyOn(usersService, 'update')
      .mockResolvedValue(activatedUser);

    const result = await authService.validateSocialLogin(
      AuthProvidersEnum.google,
      {
        id: 'sub-activate',
        email: 'pending@gmail.com',
        emailVerified: true,
        fullName: 'Pending User',
      },
    );

    expect(updateSpy).toHaveBeenCalledWith(
      15,
      expect.objectContaining({
        provider: AuthProvidersEnum.google,
        socialId: 'sub-activate',
        status: { id: StatusEnum.active },
        otpCode: null,
        otpExpiresAt: null,
      }),
    );
    expect(resilientHttp.request).toHaveBeenCalled();
    expect(result.user.id).toBe(15);
  });

  it('should allow active email user to log in with Google while keeping email provider', async () => {
    const { authService, usersService } = createAuthServiceMocks();
    const activeEmailUser = {
      id: 21,
      email: 'existing@gmail.com',
      provider: AuthProvidersEnum.email,
      status: { id: StatusEnum.active },
      role: { id: RoleEnum.user },
    } as unknown as UserEntity;

    jest.spyOn(usersService, 'findByEmail').mockResolvedValue(activeEmailUser);
    jest
      .spyOn(usersService, 'findBySocialIdAndProvider')
      .mockResolvedValue(null);
    const updateSpy = jest.spyOn(usersService, 'update');

    const result = await authService.validateSocialLogin(
      AuthProvidersEnum.google,
      {
        id: 'sub-existing',
        email: 'existing@gmail.com',
        emailVerified: true,
      },
    );

    expect(updateSpy).not.toHaveBeenCalled();
    expect(result.user.provider).toBe(AuthProvidersEnum.email);
  });

  it('should reject Google user whose account is inactive with 403', async () => {
    const { authService, usersService } = createAuthServiceMocks();
    const disabledGoogleUser = {
      id: 30,
      email: 'banned@gmail.com',
      provider: AuthProvidersEnum.google,
      socialId: 'sub-banned',
      status: { id: StatusEnum.inactive },
      role: { id: RoleEnum.user },
    } as unknown as UserEntity;

    jest
      .spyOn(usersService, 'findByEmail')
      .mockResolvedValue(disabledGoogleUser);
    jest
      .spyOn(usersService, 'findBySocialIdAndProvider')
      .mockResolvedValue(disabledGoogleUser);

    let caught: unknown;
    try {
      await authService.validateSocialLogin(AuthProvidersEnum.google, {
        id: 'sub-banned',
        email: 'banned@gmail.com',
        emailVerified: true,
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(HttpStatus.FORBIDDEN);
  });

  it('should reject Google profile when emailVerified is false', async () => {
    const { authService } = createAuthServiceMocks();

    let caught: unknown;
    try {
      await authService.validateSocialLogin(AuthProvidersEnum.google, {
        id: 'sub-unverified',
        email: 'unverified@gmail.com',
        emailVerified: false,
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  });
});
