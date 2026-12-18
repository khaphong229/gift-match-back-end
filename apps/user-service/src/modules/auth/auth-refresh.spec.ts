import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AllConfigType } from '../../config/config.type';
import { AuthRateLimitService } from '../auth-rate-limit/auth-rate-limit.service';
import { MailService } from '../mail/mail.service';
import { RoleEntity } from '../roles/entities/role.entity';
import { RoleEnum } from '../roles/roles.enum';
import { SessionService } from '../session/session.service';
import { StatusEntity } from '../statuses/entities/status.entity';
import { StatusEnum } from '../statuses/statuses.enum';
import { UserEntity } from '../users/entities/user.entity';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';

describe('AuthService.refreshToken', () => {
  function createHarness(statusId: StatusEnum) {
    const user = {
      id: 7,
      role: { id: RoleEnum.user } as RoleEntity,
      status: { id: statusId } as StatusEntity,
    } as UserEntity;

    const jwtService = {
      signAsync: jest.fn().mockResolvedValue('signed-jwt-token'),
    } as unknown as JwtService;

    const usersService = {
      findById: jest.fn().mockResolvedValue(user),
    } as unknown as UsersService;

    const sessionService = {
      updateByHash: jest
        .fn()
        .mockResolvedValue({ id: 99, hash: 'new-hash', user: { id: 7 } }),
    } as unknown as SessionService;

    const configService = {
      getOrThrow: jest.fn((key: string) => {
        switch (key) {
          case 'auth.expires':
            return '1h';
          case 'auth.refreshExpires':
            return '30d';
          default:
            return 'test-secret';
        }
      }),
    } as unknown as ConfigService<AllConfigType>;

    const authService = new AuthService(
      jwtService,
      usersService,
      sessionService,
      {} as MailService,
      configService,
      {} as AuthRateLimitService,
    );

    return { authService };
  }

  it('should issue new tokens for an active user', async () => {
    const { authService } = createHarness(StatusEnum.active);

    const result = await authService.refreshToken({
      sessionId: 99,
      hash: 'old-hash',
    });

    expect(result.token).toBe('signed-jwt-token');
    expect(result.refreshToken).toBe('signed-jwt-token');
  });

  it('should reject refresh when the user is locked', async () => {
    const { authService } = createHarness(StatusEnum.inactive);

    await expect(
      authService.refreshToken({ sessionId: 99, hash: 'old-hash' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
