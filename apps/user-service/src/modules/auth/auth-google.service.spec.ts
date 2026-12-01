import {
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isPassthroughHttpException } from '@app/common';
import { AllConfigType } from '../../config/config.type';
import { AuthGoogleService } from './auth-google.service';

type GoogleConfigMap = {
  'google.clientId': string | undefined;
  'google.clientSecret': string | undefined;
  'google.allowedRedirectUris': string[];
};

interface MockableOAuthClient {
  verifyIdToken(options: {
    idToken: string;
    audience?: string | string[];
  }): Promise<{
    getPayload():
      | {
          sub?: string;
          email?: string;
          email_verified?: boolean;
          given_name?: string;
          family_name?: string;
          name?: string;
        }
      | undefined;
  }>;
  getToken(options: {
    code: string;
    redirect_uri?: string;
    codeVerifier?: string;
  }): Promise<{ tokens: { id_token?: string } }>;
}

function createConfigService(overrides: Partial<GoogleConfigMap> = {}) {
  const values: GoogleConfigMap = {
    'google.clientId': 'test-google-client-id.apps.googleusercontent.com',
    'google.clientSecret': 'test-google-client-secret',
    'google.allowedRedirectUris': ['postmessage', 'http://localhost:3000'],
    ...overrides,
  };

  return {
    get: jest.fn(<K extends keyof GoogleConfigMap>(key: K) => values[key]),
  } as unknown as ConfigService<AllConfigType>;
}

function getOAuthClient(service: AuthGoogleService): MockableOAuthClient {
  return (service as unknown as { google: MockableOAuthClient }).google;
}

describe('AuthGoogleService', () => {
  it('should verify Google idToken and extract social profile', async () => {
    const service = new AuthGoogleService(createConfigService());
    const verifySpy = jest
      .spyOn(getOAuthClient(service), 'verifyIdToken')
      .mockResolvedValue({
        getPayload: () => ({
          sub: 'google-sub-123',
          email: 'user@gmail.com',
          email_verified: true,
          given_name: 'Tu',
          family_name: 'Duong',
          name: 'Duong Tu',
        }),
      });

    const profile = await service.getProfileByToken({
      idToken: 'valid-id-token',
    });

    expect(verifySpy).toHaveBeenCalledWith({
      idToken: 'valid-id-token',
      audience: ['test-google-client-id.apps.googleusercontent.com'],
    });
    expect(profile).toEqual({
      id: 'google-sub-123',
      email: 'user@gmail.com',
      emailVerified: true,
      firstName: 'Tu',
      lastName: 'Duong',
      fullName: 'Duong Tu',
    });
  });

  it('should exchange Google authorization code with default postmessage redirectUri and verify idToken', async () => {
    const service = new AuthGoogleService(createConfigService());
    const client = getOAuthClient(service);

    const getTokenSpy = jest.spyOn(client, 'getToken').mockResolvedValue({
      tokens: { id_token: 'exchanged-id-token' },
    });

    const verifySpy = jest.spyOn(client, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({
        sub: 'google-sub-456',
        email: 'popup@gmail.com',
        email_verified: true,
        given_name: 'Minh',
        family_name: 'Nguyen',
        name: 'Nguyen Minh',
      }),
    });

    const profile = await service.getProfileByToken({
      code: '4/0AcvDMr-auth-code',
      codeVerifier: 'pkce-verifier-123',
    });

    expect(getTokenSpy).toHaveBeenCalledWith({
      code: '4/0AcvDMr-auth-code',
      redirect_uri: 'postmessage',
      codeVerifier: 'pkce-verifier-123',
    });
    expect(verifySpy).toHaveBeenCalledWith({
      idToken: 'exchanged-id-token',
      audience: ['test-google-client-id.apps.googleusercontent.com'],
    });
    expect(profile.email).toBe('popup@gmail.com');
  });

  it('should reject request when both idToken and code are missing', async () => {
    const service = new AuthGoogleService(createConfigService());

    await expect(service.getProfileByToken({})).rejects.toMatchObject({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
    });
  });

  it('should throw passthrough 503 when GOOGLE_CLIENT_ID is not configured', async () => {
    const service = new AuthGoogleService(
      createConfigService({ 'google.clientId': undefined }),
    );

    let caught: unknown;
    try {
      await service.getProfileByToken({ idToken: 'any-token' });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    expect(isPassthroughHttpException(caught)).toBe(true);
  });

  it('should throw passthrough 503 when GOOGLE_CLIENT_SECRET is missing for code flow', async () => {
    const service = new AuthGoogleService(
      createConfigService({ 'google.clientSecret': undefined }),
    );

    let caught: unknown;
    try {
      await service.getProfileByToken({ code: '4/0AcvDMr-auth-code' });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    expect(isPassthroughHttpException(caught)).toBe(true);
  });

  it('should reject disallowed redirectUri in code flow', async () => {
    const service = new AuthGoogleService(createConfigService());

    let caught: unknown;
    try {
      await service.getProfileByToken({
        code: '4/0AcvDMr-auth-code',
        redirectUri: 'https://evil.example.com/callback',
      });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(HttpException);
    expect((caught as HttpException).getStatus()).toBe(
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  });

  it('should allow redirectUri sharing origin with configured frontend domain', async () => {
    const service = new AuthGoogleService(createConfigService());
    const client = getOAuthClient(service);

    const getTokenSpy = jest.spyOn(client, 'getToken').mockResolvedValue({
      tokens: { id_token: 'exchanged-id-token' },
    });

    jest.spyOn(client, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({
        sub: 'google-sub-789',
        email: 'origin@gmail.com',
        email_verified: true,
      }),
    });

    await service.getProfileByToken({
      code: '4/0AcvDMr-auth-code',
      redirectUri: 'http://localhost:3000/auth/google/callback',
    });

    expect(getTokenSpy).toHaveBeenCalledWith({
      code: '4/0AcvDMr-auth-code',
      redirect_uri: 'http://localhost:3000/auth/google/callback',
    });
  });

  it('should throw 401 INVALID_GOOGLE_TOKEN when Google rejects authorization code', async () => {
    const service = new AuthGoogleService(createConfigService());
    jest.spyOn(getOAuthClient(service), 'getToken').mockRejectedValue({
      status: 400,
      response: { status: 400, data: { error: 'invalid_grant' } },
      message: 'invalid_grant',
    });

    await expect(
      service.getProfileByToken({ code: 'expired-code' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('should throw passthrough 503 when Google endpoint fails with network error', async () => {
    const service = new AuthGoogleService(createConfigService());
    jest.spyOn(getOAuthClient(service), 'verifyIdToken').mockRejectedValue({
      code: 'ETIMEDOUT',
      message: 'Request timed out',
    });

    let caught: unknown;
    try {
      await service.getProfileByToken({ idToken: 'some-id-token' });
    } catch (error: unknown) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    expect(isPassthroughHttpException(caught)).toBe(true);
  });
});
