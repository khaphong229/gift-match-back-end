import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { ResilientHttpService } from '@app/common';
import { AllConfigType } from '../../config/config.type';
import { resolveBillingInternalServiceToken } from '../../utils/billing-internal-token.util';
import { MailService } from '../mail/mail.service';
import { RoleEnum } from '../roles/roles.enum';
import { SessionService } from '../session/session.service';
import { StatusEnum } from '../statuses/statuses.enum';
import { UserEntity } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { AuthProvidersEnum } from './auth-providers.enum';
import { AuthService } from './auth.service';
import { AuthRateLimitService } from '../auth-rate-limit/auth-rate-limit.service';

describe('AuthService Referral Login Sync & Token Resolution', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  function createAuthServiceHarness() {
    const jwtService = {
      signAsync: jest.fn().mockResolvedValue('signed-jwt-token'),
    } as unknown as JwtService;

    const usersService = {
      findByEmail: jest.fn(),
      findBySocialIdAndProvider: jest.fn(),
      findById: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      setReferredByCodeIfEmpty: jest.fn().mockResolvedValue(true),
    } as unknown as UsersService;

    const sessionService = {
      create: jest.fn().mockResolvedValue({ id: 99, hash: 'session-hash' }),
    } as unknown as SessionService;

    const mailService = {} as unknown as MailService;

    const configService = {
      getOrThrow: jest.fn((key: string) => {
        switch (key) {
          case 'auth.expires':
            return '1h';
          case 'auth.secret':
            return 'test-secret';
          case 'auth.refreshSecret':
            return 'test-refresh-secret';
          case 'auth.refreshExpires':
            return '30d';
          case 'auth.uniformErrors':
            return false;
          default:
            return '';
        }
      }),
    } as unknown as ConfigService<AllConfigType>;

    const resilientHttp = {
      request: jest.fn().mockResolvedValue({
        data: { status: 'REWARDED' },
        telemetry: {
          serviceName: 'billing-service',
          attempts: 1,
          durationMs: 5,
          circuitState: 'CLOSED',
        },
      }),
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

    return { authService, usersService, resilientHttp };
  }

  it('should resolve internal service token from singular or plural env vars', () => {
    expect(
      resolveBillingInternalServiceToken({
        BILLING_INTERNAL_SERVICE_TOKEN: 'direct-token-123',
        BILLING_INTERNAL_SERVICE_TOKENS: 'user-service:other-token',
      }),
    ).toBe('direct-token-123');

    expect(
      resolveBillingInternalServiceToken({
        BILLING_INTERNAL_SERVICE_TOKENS:
          'matching-service:match-tok,user-service:user-tok-999',
      }),
    ).toBe('user-tok-999');

    expect(
      resolveBillingInternalServiceToken({
        BILLING_INTERNAL_SERVICE_TOKENS: 'shared-local-hex-token-64chars',
      }),
    ).toBe('shared-local-hex-token-64chars');

    expect(resolveBillingInternalServiceToken({})).toBeUndefined();
  });

  it('should send REGISTERED referral event on email login with saved or newly passed referralCode', async () => {
    delete process.env.BILLING_INTERNAL_SERVICE_TOKEN;
    process.env.BILLING_INTERNAL_SERVICE_TOKENS = 'shared-internal-token-xyz';
    process.env.BILLING_SERVICE_URL = 'http://billing-service:3005';

    const { authService, usersService, resilientHttp } =
      createAuthServiceHarness();
    const passwordHash = await bcrypt.hash('Password123', 4);
    const mockUser = {
      id: 3,
      email: 'friend@giftmatch.vn',
      password: passwordHash,
      provider: AuthProvidersEnum.email,
      role: { id: RoleEnum.user },
      status: { id: StatusEnum.active },
      referredByCode: null,
    } as unknown as UserEntity;

    jest.spyOn(usersService, 'findByEmail').mockResolvedValue(mockUser);

    await authService.validateLogin({
      email: 'friend@giftmatch.vn',
      password: 'Password123',
      referralCode: 'GM0000045D7E5E',
    });

    expect(usersService.setReferredByCodeIfEmpty).toHaveBeenCalledWith(
      3,
      'GM0000045D7E5E',
    );
    expect(resilientHttp.request).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'billing-service',
        url: 'http://billing-service:3005/api/v1/internal/referrals/eligible-event',
        method: 'POST',
        headers: {
          'x-internal-service-name': 'user-service',
          'x-internal-service-token': 'shared-internal-token-xyz',
        },
        body: expect.objectContaining({
          eventId: 'user-registered:3',
          referredUserId: 3,
          referralCode: 'GM0000045D7E5E',
          stage: 'REGISTERED',
        }),
      }),
    );
  });

  it('should settle pending attribution on email login without referralCode and ignore 404 cleanly', async () => {
    delete process.env.BILLING_INTERNAL_SERVICE_TOKEN;
    process.env.BILLING_INTERNAL_SERVICE_TOKENS =
      'user-service:user-svc-secret';

    const { authService, usersService, resilientHttp } =
      createAuthServiceHarness();
    const passwordHash = await bcrypt.hash('Password123', 4);
    const mockUser = {
      id: 12,
      email: 'existing@giftmatch.vn',
      password: passwordHash,
      provider: AuthProvidersEnum.email,
      role: { id: RoleEnum.user },
      status: { id: StatusEnum.active },
      referredByCode: null,
    } as unknown as UserEntity;

    jest.spyOn(usersService, 'findByEmail').mockResolvedValue(mockUser);
    jest
      .spyOn(resilientHttp, 'request')
      .mockRejectedValueOnce(
        new HttpException(
          { errorCode: 'REFERRAL_ATTRIBUTION_NOT_FOUND' },
          HttpStatus.NOT_FOUND,
        ),
      );

    const loginRes = await authService.validateLogin({
      email: 'existing@giftmatch.vn',
      password: 'Password123',
    });

    expect(loginRes.token).toBe('signed-jwt-token');
    expect(resilientHttp.request).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: {
          'x-internal-service-name': 'user-service',
          'x-internal-service-token': 'user-svc-secret',
        },
        body: expect.objectContaining({
          eventId: 'user-registered:12',
          referredUserId: 12,
          stage: 'REGISTERED',
        }),
      }),
    );
  });

  it('should save referralCode and send REGISTERED referral event on Google social login', async () => {
    delete process.env.BILLING_INTERNAL_SERVICE_TOKEN;
    process.env.BILLING_INTERNAL_SERVICE_TOKENS = 'google-sync-token';

    const { authService, usersService, resilientHttp } =
      createAuthServiceHarness();
    const createdUser = {
      id: 21,
      email: 'googlefriend@gmail.com',
      provider: AuthProvidersEnum.google,
      socialId: 'google-sub-21',
      role: { id: RoleEnum.user },
      status: { id: StatusEnum.active },
      referredByCode: 'GM0000045D7E5E',
    } as unknown as UserEntity;

    jest.spyOn(usersService, 'findByEmail').mockResolvedValue(null);
    jest
      .spyOn(usersService, 'findBySocialIdAndProvider')
      .mockResolvedValue(null);
    jest.spyOn(usersService, 'create').mockResolvedValue(createdUser);
    jest.spyOn(usersService, 'findById').mockResolvedValue(createdUser);

    await authService.validateSocialLogin(
      AuthProvidersEnum.google,
      {
        id: 'google-sub-21',
        email: 'googlefriend@gmail.com',
        emailVerified: true,
        firstName: 'Lan',
        lastName: 'Nguyen',
      },
      'gm0000045d7e5e',
    );

    expect(usersService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'googlefriend@gmail.com',
        referredByCode: 'GM0000045D7E5E',
      }),
    );
    expect(resilientHttp.request).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          eventId: 'user-registered:21',
          referredUserId: 21,
          referralCode: 'GM0000045D7E5E',
          stage: 'REGISTERED',
        }),
      }),
    );
  });
});
