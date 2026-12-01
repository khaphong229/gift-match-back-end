import { registerAs } from '@nestjs/config';
import { IsOptional, IsString } from 'class-validator';
import validateConfig from '../../../utils/validate-config';
import { GoogleConfig } from './google-config.type';

class EnvironmentVariablesValidator {
  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_ID: string;

  @IsString()
  @IsOptional()
  GOOGLE_CLIENT_SECRET: string;

  @IsString()
  @IsOptional()
  GOOGLE_ALLOWED_REDIRECT_URIS: string;
}

function normalizeAllowedRedirectUris(): string[] {
  const candidates = [
    'postmessage',
    ...(process.env.GOOGLE_ALLOWED_REDIRECT_URIS ?? '').split(','),
    process.env.FRONTEND_DOMAIN ?? '',
    ...(process.env.APP_CORS_ORIGINS ?? '').split(','),
  ];

  const unique = new Set<string>();
  for (const item of candidates) {
    const cleaned = item.trim().replace(/\/+$/, '');
    if (cleaned.length > 0 && cleaned !== '*') {
      unique.add(cleaned);
    }
  }

  return Array.from(unique);
}

export default registerAs<GoogleConfig>('google', () => {
  validateConfig(process.env, EnvironmentVariablesValidator);

  return {
    clientId: process.env.GOOGLE_CLIENT_ID?.trim() || undefined,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined,
    allowedRedirectUris: normalizeAllowedRedirectUris(),
  };
});
