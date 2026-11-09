import { plainToInstance } from 'class-transformer';
import type { ClassConstructor } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';

/**
 * Nguồn biến môi trường (process.env hoặc object giả lập trong test).
 */
export type EnvSource = Readonly<Record<string, string | undefined>>;

export type NodeEnvironment = 'development' | 'test' | 'production';

const NODE_ENVIRONMENTS: readonly NodeEnvironment[] = [
  'development',
  'test',
  'production',
];

const TRUE_VALUES = new Set(['true', '1', 'yes']);
const FALSE_VALUES = new Set(['false', '0', 'no']);
const INTEGER_PATTERN = /^-?\d+$/;

/**
 * Lỗi cấu hình Billing. Thông điệp CHỈ chứa tên biến và quy tắc vi phạm,
 * tuyệt đối không chứa giá trị (tránh lộ mật khẩu / secret trong log).
 */
export class BillingConfigValidationError extends Error {
  constructor(
    public readonly namespace: string,
    public readonly issues: readonly string[],
  ) {
    super(
      `[billing-service] Cấu hình "${namespace}" không hợp lệ: ${issues.join('; ')}`,
    );
    this.name = 'BillingConfigValidationError';
  }
}

/**
 * Đọc chuỗi đã trim; chuỗi rỗng coi như không khai báo.
 */
export function readEnvString(env: EnvSource, key: string): string | undefined {
  const raw = env[key];
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * Đọc secret nguyên bản (không trim để không làm sai mật khẩu); rỗng = không khai báo.
 */
export function readEnvSecret(env: EnvSource, key: string): string | undefined {
  const raw = env[key];
  return raw === undefined || raw === '' ? undefined : raw;
}

export function parseEnvInteger(
  env: EnvSource,
  key: string,
  issues: string[],
): number | undefined {
  const raw = readEnvString(env, key);
  if (raw === undefined) {
    return undefined;
  }
  if (!INTEGER_PATTERN.test(raw)) {
    issues.push(`${key} phải là số nguyên`);
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    issues.push(`${key} vượt quá phạm vi số nguyên an toàn`);
    return undefined;
  }
  return value;
}

export function parseEnvBoolean(
  env: EnvSource,
  key: string,
  issues: string[],
): boolean | undefined {
  const raw = readEnvString(env, key);
  if (raw === undefined) {
    return undefined;
  }
  const normalized = raw.toLowerCase();
  if (TRUE_VALUES.has(normalized)) {
    return true;
  }
  if (FALSE_VALUES.has(normalized)) {
    return false;
  }
  issues.push(`${key} phải là true/false`);
  return undefined;
}

/**
 * NODE_ENV mặc định `development` cho local; giá trị lạ (vd. `prod`) bị từ chối
 * để không vô tình chạy production với cấu hình nới lỏng.
 */
export function resolveNodeEnv(env: EnvSource): NodeEnvironment {
  const raw = readEnvString(env, 'NODE_ENV');
  if (raw === undefined) {
    return 'development';
  }
  const match = NODE_ENVIRONMENTS.find((candidate) => candidate === raw);
  if (!match) {
    throw new BillingConfigValidationError('app', [
      `NODE_ENV phải là một trong: ${NODE_ENVIRONMENTS.join(', ')}`,
    ]);
  }
  return match;
}

function flattenValidationErrors(
  errors: readonly ValidationError[],
  parentPath = '',
): string[] {
  const messages: string[] = [];
  for (const error of errors) {
    const path = parentPath
      ? `${parentPath}.${error.property}`
      : error.property;
    // Chỉ dùng tên constraint, không dùng message mặc định để tránh rò rỉ giá trị.
    const constraintNames = Object.keys(error.constraints ?? {});
    if (constraintNames.length > 0) {
      messages.push(`${path} vi phạm [${constraintNames.join(', ')}]`);
    }
    if (error.children && error.children.length > 0) {
      messages.push(...flattenValidationErrors(error.children, path));
    }
  }
  return messages;
}

/**
 * Validate object cấu hình đã parse bằng class-validator; trả danh sách lỗi (không ném).
 */
export function collectValidationIssues<T extends object>(
  validatorClass: ClassConstructor<T>,
  plain: Record<string, unknown>,
): string[] {
  const instance = plainToInstance(validatorClass, plain, {
    enableImplicitConversion: false,
  });
  return flattenValidationErrors(
    validateSync(instance, {
      skipMissingProperties: false,
      forbidUnknownValues: true,
    }),
  );
}
