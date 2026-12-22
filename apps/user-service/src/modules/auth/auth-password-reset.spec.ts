import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { validate } from 'class-validator';
import { AllConfigType } from '../../config/config.type';
import {
  AuthRateLimitAction,
  AuthRateLimitService,
} from '../auth-rate-limit/auth-rate-limit.service';
import { MailService } from '../mail/mail.service';
import { SessionService } from '../session/session.service';
import { UsersService } from '../users/users.service';
import { AuthProvidersEnum } from './auth-providers.enum';
import { AuthService } from './auth.service';
import {
  AuthForgotPasswordDto,
  VerifyPasswordResetOtpDto,
} from './dto/auth-forgot-password.dto';

const email = 'recipient@example.com';

function setup() {
  const user = {
    id: 21,
    email,
    password: 'current-hash',
    provider: AuthProvidersEnum.email,
    otpCode: '000001',
  };
  const users = {
    findByEmail: jest.fn().mockResolvedValue(user),
    findById: jest.fn().mockResolvedValue(user),
    savePasswordResetOtp: jest.fn(),
    consumePasswordResetOtp: jest.fn(),
    replaceForgottenPassword: jest.fn().mockResolvedValue(true),
  };
  const mail = {
    forgotPassword: jest.fn().mockResolvedValue(undefined),
    sendPasswordResetOtp: jest.fn().mockResolvedValue(undefined),
  };
  const rate = {
    consumeWindow: jest.fn().mockResolvedValue({ allowed: true }),
    reset: jest.fn(),
  };
  const config = new ConfigService<AllConfigType>({
    auth: {
      forgotSecret: 'test-secret',
      forgotExpires: '30m',
      uniformErrors: true,
    },
  });
  const jwt = new JwtService();
  const service = new AuthService(
    jwt,
    users as unknown as UsersService,
    {} as SessionService,
    mail as unknown as MailService,
    config,
    rate as unknown as AuthRateLimitService,
  );
  return { service, users, user, mail, rate, jwt };
}

describe('Password recovery', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('should keep the email link as the default and accept its hash', async () => {
    const { service, users, mail } = setup();
    await service.forgotPassword(email);
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
    const [message] = mail.forgotPassword.mock.calls[0] as [
      { data: { hash: string } },
    ];
    await service.resetPassword(message.data.hash, 'new-password');
    expect(users.replaceForgottenPassword).toHaveBeenCalledTimes(1);
  });

  it('should send a separate six-digit OTP and issue a five-minute reset grant', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    const { service, user, users, mail, rate } = setup();
    await service.forgotPassword(email, 'otp');
    expect(mail.forgotPassword).not.toHaveBeenCalled();
    expect(mail.sendPasswordResetOtp).toHaveBeenCalledWith({
      to: email,
      data: { otp: expect.stringMatching(/^[0-9]{6}$/), minutes: 5 },
    });
    const [message] = mail.sendPasswordResetOtp.mock.calls[0] as [
      { data: { otp: string } },
    ];
    const otp = message.data.otp;
    const [, digest] = users.savePasswordResetOtp.mock.calls[0] as [
      number,
      string,
    ];
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(users.savePasswordResetOtp).toHaveBeenCalledWith(
      user.id,
      digest,
      new Date(Date.now() + 300000),
    );
    expect(user.otpCode).toBe('000001');
    users.consumePasswordResetOtp.mockImplementationOnce(
      (_id: number, candidate: string) => Promise.resolve(candidate === digest),
    );
    const { hash } = await service.verifyPasswordResetOtp({ email, otp });
    expect(rate.reset).toHaveBeenCalledWith(
      AuthRateLimitAction.PASSWORD_RESET_OTP_VERIFY,
      'user:21',
    );
    expect(users.replaceForgottenPassword).not.toHaveBeenCalled();
    await service.resetPassword(hash, 'new-password');
    expect(users.replaceForgottenPassword).toHaveBeenCalledWith(
      user,
      'new-password',
    );
    jest.advanceTimersByTime(301000);
    await expect(
      service.resetPassword(hash, 'new-password'),
    ).rejects.toMatchObject({ status: 422 });
    expect(users.replaceForgottenPassword).toHaveBeenCalledTimes(1);
  });

  it('should reject an incorrect, expired or consumed OTP without signing a grant', async () => {
    const { service, users, jwt, rate } = setup();
    users.consumePasswordResetOtp.mockResolvedValue(false);
    const sign = jest.spyOn(jwt, 'signAsync');
    await expect(
      service.verifyPasswordResetOtp({ email, otp: '000001' }),
    ).rejects.toMatchObject({
      status: 422,
      response: { errorCode: 'INVALID_PASSWORD_RESET_OTP' },
    });
    expect(rate.reset).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  it('should throttle sending and checking independently before storing or consuming a code', async () => {
    const { service, users, rate, mail } = setup();
    rate.consumeWindow.mockResolvedValue({
      allowed: false,
      retryAfterSeconds: 45,
    });
    await expect(service.forgotPassword(email, 'otp')).rejects.toMatchObject({
      status: 429,
    });
    await expect(
      service.verifyPasswordResetOtp({ email, otp: '123456' }),
    ).rejects.toMatchObject({ status: 429 });
    expect(rate.consumeWindow).toHaveBeenCalledWith(
      AuthRateLimitAction.PASSWORD_RESET,
      'user:21',
      { cooldownSeconds: 60, maxRequests: 5, windowSeconds: 900 },
    );
    expect(rate.consumeWindow).toHaveBeenCalledWith(
      AuthRateLimitAction.PASSWORD_RESET_OTP_VERIFY,
      'user:21',
      { cooldownSeconds: 1, maxRequests: 5, windowSeconds: 900 },
    );
    expect(users.savePasswordResetOtp).not.toHaveBeenCalled();
    expect(users.consumePasswordResetOtp).not.toHaveBeenCalled();
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('should never send reset codes for unknown or social accounts', async () => {
    const { service, user, users, mail } = setup();
    users.findByEmail.mockResolvedValueOnce(null);
    await service.forgotPassword(email, 'otp');
    user.provider = AuthProvidersEnum.google;
    await service.forgotPassword(email, 'otp');
    await expect(
      service.verifyPasswordResetOtp({ email, otp: '123456' }),
    ).rejects.toMatchObject({ status: 422 });
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
    expect(users.consumePasswordResetOtp).not.toHaveBeenCalled();
  });

  it('should reject unknown delivery methods and malformed codes', async () => {
    const request = Object.assign(new AuthForgotPasswordDto(), {
      email,
      method: 'sms',
    });
    expect(await validate(request)).toHaveLength(1);
    for (const otp of ['12345', '1234567', '12345a', 123456]) {
      const dto = Object.assign(new VerifyPasswordResetOtpDto(), {
        email,
        otp,
      });
      expect(await validate(dto)).toHaveLength(1);
    }
  });
});
