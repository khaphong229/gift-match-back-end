export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  serviceName: string;
  port: number;
  userServiceUrl: string;
  catalogServiceUrl: string;
  billingServiceUrl: string;
  billingInternalServiceToken?: string;
  httpTimeoutMs: number;
  httpMaxRetries: number;
  geminiApiKey?: string;
  geminiModel: string;
  groqApiKey?: string;
  groqModel: string;
  aiPrimaryProvider: 'groq' | 'gemini';
}
