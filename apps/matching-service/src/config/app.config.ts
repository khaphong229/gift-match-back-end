import { registerAs } from '@nestjs/config';
import { AppConfig } from './app-config.type';

export function buildAppConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    serviceName: 'matching-service',
    port: env.MATCHING_SERVICE_PORT
      ? parseInt(env.MATCHING_SERVICE_PORT, 10)
      : 3003,
    userServiceUrl: env.USER_SERVICE_URL ?? 'http://localhost:3001',
    catalogServiceUrl: env.CATALOG_SERVICE_URL ?? 'http://localhost:3002',
    billingServiceUrl: env.BILLING_SERVICE_URL ?? 'http://localhost:3005',
    billingInternalServiceToken:
      env.BILLING_INTERNAL_SERVICE_TOKEN?.trim() ||
      env.INTERNAL_SERVICE_TOKEN?.trim() ||
      undefined,
    httpTimeoutMs: env.HTTP_TIMEOUT_MS
      ? parseInt(env.HTTP_TIMEOUT_MS, 10)
      : 2000,
    httpMaxRetries: env.HTTP_MAX_RETRIES
      ? parseInt(env.HTTP_MAX_RETRIES, 10)
      : 2,
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL ?? 'gemini-flash-lite-latest',
    groqApiKey: env.GROQ_API_KEY,
    groqModel: env.GROQ_MODEL ?? 'qwen/qwen3.8-27b',
    aiPrimaryProvider:
      env.AI_PRIMARY_PROVIDER?.toLowerCase() === 'gemini' ? 'gemini' : 'groq',
  };
}

export default registerAs<AppConfig>('app', () => buildAppConfig(process.env));
