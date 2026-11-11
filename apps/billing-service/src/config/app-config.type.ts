import type { NodeEnvironment } from '../common/utils/env.util';

export interface AppConfig {
  nodeEnv: NodeEnvironment;
  isProduction: boolean;
  serviceName: 'billing-service';
  /** Múi giờ tính ngày nghiệp vụ (cố định theo thị trường VN). */
  calendarTimeZone: string;
  /** Timeout truy vấn kiểm tra DB trong GET /health (ms). */
  healthDbTimeoutMs: number;
}
