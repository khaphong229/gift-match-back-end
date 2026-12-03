import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  markPassthroughHttpException,
  throwBusinessRuleError,
} from '@app/common';
import { OAuth2Client } from 'google-auth-library';
import { AllConfigType } from '../../config/config.type';
import { AuthGoogleLoginDto } from './dto/auth-google-login.dto';
import { SocialPayload } from './auth.service';

const NETWORK_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
]);

interface GoogleErrorMeta {
  status?: number;
  code?: string;
  oauthError?: string;
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractGoogleErrorMeta(error: unknown): GoogleErrorMeta {
  if (!isRecord(error)) {
    return { message: String(error) };
  }

  const message =
    typeof error.message === 'string' ? error.message : 'Google OAuth error';
  const code = typeof error.code === 'string' ? error.code : undefined;
  let status = typeof error.status === 'number' ? error.status : undefined;
  let oauthError: string | undefined;

  if (isRecord(error.response)) {
    if (status === undefined && typeof error.response.status === 'number') {
      status = error.response.status;
    }
    if (isRecord(error.response.data)) {
      if (typeof error.response.data.error === 'string') {
        oauthError = error.response.data.error;
      }
    }
  }

  return { status, code, oauthError, message };
}

@Injectable()
export class AuthGoogleService {
  private readonly logger = new Logger(AuthGoogleService.name);
  private readonly google: OAuth2Client;

  constructor(private readonly configService: ConfigService<AllConfigType>) {
    this.google = new OAuth2Client(
      configService.get('google.clientId', { infer: true }),
      configService.get('google.clientSecret', { infer: true }),
    );
  }

  async getProfileByToken(
    loginDto: AuthGoogleLoginDto,
  ): Promise<SocialPayload> {
    const clientId = this.configService.get('google.clientId', { infer: true });
    if (!clientId) {
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'GOOGLE_AUTH_NOT_CONFIGURED',
          message:
            'Đăng nhập Google chưa được cấu hình trên máy chủ (thiếu GOOGLE_CLIENT_ID).',
        }),
      );
    }

    const hasIdToken = Boolean(loginDto.idToken);
    const hasCode = Boolean(loginDto.code);

    if (!hasIdToken && !hasCode) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'MISSING_GOOGLE_CREDENTIAL',
        'Vui lòng cung cấp idToken hoặc authorization code của Google.',
      );
    }

    if (hasIdToken && hasCode) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'AMBIGUOUS_GOOGLE_CREDENTIAL',
        'Chỉ truyền một trong hai giá trị: idToken hoặc code.',
      );
    }

    const idToken = loginDto.code
      ? await this.exchangeCodeForIdToken(
          loginDto.code,
          loginDto.redirectUri,
          loginDto.codeVerifier,
        )
      : (loginDto.idToken as string);

    return this.verifyIdTokenAndExtractProfile(idToken, clientId);
  }

  private async exchangeCodeForIdToken(
    code: string,
    redirectUri?: string,
    codeVerifier?: string,
  ): Promise<string> {
    const clientSecret = this.configService.get('google.clientSecret', {
      infer: true,
    });
    if (!clientSecret) {
      throw markPassthroughHttpException(
        new ServiceUnavailableException({
          errorCode: 'GOOGLE_AUTH_NOT_CONFIGURED',
          message:
            'Đăng nhập Google bằng Authorization Code chưa được cấu hình (thiếu GOOGLE_CLIENT_SECRET).',
        }),
      );
    }

    const resolvedRedirectUri = redirectUri?.trim() || 'postmessage';
    if (!this.isAllowedRedirectUri(resolvedRedirectUri)) {
      throwBusinessRuleError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'INVALID_GOOGLE_REDIRECT_URI',
        'redirectUri không nằm trong danh sách cho phép.',
      );
    }

    try {
      const { tokens } = await this.google.getToken({
        code,
        redirect_uri: resolvedRedirectUri,
        ...(codeVerifier ? { codeVerifier } : {}),
      });

      if (!tokens.id_token) {
        throw new UnauthorizedException({
          errorCode: 'INVALID_GOOGLE_TOKEN',
          message:
            'Google không trả về id_token cho mã xác thực này. Hãy đảm bảo scope bao gồm openid email profile.',
        });
      }

      return tokens.id_token;
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      const meta = extractGoogleErrorMeta(error);
      this.logger.warn(
        `[Google OAuth getToken] Đổi code thất bại (status=${meta.status ?? 'n/a'}, oauthError=${meta.oauthError ?? 'n/a'}): ${meta.message}`,
      );

      if (
        meta.oauthError === 'invalid_client' ||
        meta.oauthError === 'unauthorized_client'
      ) {
        throw markPassthroughHttpException(
          new ServiceUnavailableException({
            errorCode: 'GOOGLE_AUTH_NOT_CONFIGURED',
            message:
              'Cấu hình Google OAuth Client ID/Secret không khớp trên máy chủ.',
          }),
        );
      }

      if (this.isGoogleInfraFailure(meta)) {
        throw markPassthroughHttpException(
          new ServiceUnavailableException({
            errorCode: 'GOOGLE_AUTH_UNAVAILABLE',
            message:
              'Không thể kết nối tới dịch vụ xác thực Google, vui lòng thử lại sau.',
          }),
        );
      }

      throw new UnauthorizedException({
        errorCode: 'INVALID_GOOGLE_TOKEN',
        message: 'Mã xác thực Google (code) không hợp lệ hoặc đã hết hạn.',
      });
    }
  }

  private async verifyIdTokenAndExtractProfile(
    idToken: string,
    clientId: string,
  ): Promise<SocialPayload> {
    try {
      const ticket = await this.google.verifyIdToken({
        idToken,
        audience: [clientId],
      });

      const data = ticket.getPayload();
      if (!data || !data.sub) {
        throw new UnauthorizedException({
          errorCode: 'INVALID_GOOGLE_TOKEN',
          message: 'Google ID Token không hợp lệ.',
        });
      }

      if (!data.email) {
        throwBusinessRuleError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'GOOGLE_EMAIL_MISSING',
          'Tài khoản Google không cung cấp địa chỉ email.',
        );
      }

      return {
        id: data.sub,
        email: data.email,
        emailVerified: Boolean(data.email_verified),
        firstName: data.given_name,
        lastName: data.family_name,
        fullName: data.name,
        picture: data.picture,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      const meta = extractGoogleErrorMeta(error);

      this.logger.warn(
        `[Google OAuth verifyIdToken] Xác thực idToken thất bại: ${meta.message}`,
      );

      if (this.isGoogleInfraFailure(meta)) {
        throw markPassthroughHttpException(
          new ServiceUnavailableException({
            errorCode: 'GOOGLE_AUTH_UNAVAILABLE',
            message:
              'Không thể kết nối tới dịch vụ xác thực Google, vui lòng thử lại sau.',
          }),
        );
      }

      throw new UnauthorizedException({
        errorCode: 'INVALID_GOOGLE_TOKEN',
        message: 'Google ID Token không hợp lệ hoặc đã hết hạn.',
      });
    }
  }

  private isAllowedRedirectUri(redirectUri: string): boolean {
    if (redirectUri === 'postmessage') {
      return true;
    }

    const allowedList =
      this.configService.get('google.allowedRedirectUris', { infer: true }) ??
      [];
    const normalized = redirectUri.replace(/\/+$/, '');
    if (allowedList.includes(normalized)) {
      return true;
    }

    try {
      const parsed = new URL(redirectUri);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false;
      }
      return allowedList.includes(parsed.origin);
    } catch {
      return false;
    }
  }

  private isGoogleInfraFailure(meta: GoogleErrorMeta): boolean {
    if (meta.code && NETWORK_ERROR_CODES.has(meta.code)) {
      return true;
    }
    if (meta.status !== undefined && meta.status >= 500) {
      return true;
    }
    return false;
  }
}
