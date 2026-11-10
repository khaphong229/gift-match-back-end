import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export const MANDATE_CIPHER_PREFIX = 'enc:v1:';
const MANDATE_CIPHER_PATTERN =
  /^enc:v1:([0-9a-f]{24}):([0-9a-f]{32}):([0-9a-f]+)$/i;

function deriveKey32Bytes(keyMaterial: string): Buffer {
  const normalized = keyMaterial.trim();
  if (normalized.length < 8) {
    throw new Error('MANDATE_CRYPTO_KEY_TOO_SHORT');
  }
  return createHash('sha256')
    .update(`billing-mandate-aes256gcm:v1:${normalized}`, 'utf8')
    .digest();
}

/**
 * Mã hoá `tokenRef` hoặc metadata nhạy cảm của mandate ở trạng thái lưu trữ (at-rest)
 * bằng `AES-256-GCM` với IV ngẫu nhiên 12-byte và AuthTag 16-byte.
 * Định dạng lưu trữ: `enc:v1:<ivHex(24)>:<authTagHex(32)>:<cipherHex>`.
 */
export function encryptMandateSecret(
  plaintext: string,
  keyMaterial: string,
): string {
  const trimmed = plaintext.trim();
  if (!trimmed) {
    throw new Error('MANDATE_SECRET_EMPTY');
  }
  if (isEncryptedMandateSecret(trimmed)) {
    return trimmed;
  }
  const key = deriveKey32Bytes(keyMaterial);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(trimmed, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${MANDATE_CIPHER_PREFIX}${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Giải mã dữ liệu mandate đã mã hoá `enc:v1:...` trong bộ nhớ khi cần gọi provider nội bộ.
 * Tuyệt đối KHÔNG trả giá trị giải mã ra DTO/API hay ghi vào log.
 */
export function decryptMandateSecret(
  ciphertext: string,
  keyMaterial: string,
): string {
  const match = MANDATE_CIPHER_PATTERN.exec(ciphertext.trim());
  if (!match) {
    throw new Error('INVALID_MANDATE_CIPHERTEXT_FORMAT');
  }
  const [, ivHex, authTagHex, payloadHex] = match;
  const key = deriveKey32Bytes(keyMaterial);
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(authTagHex, 'hex');
  const encryptedPayload = Buffer.from(payloadHex, 'hex');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(encryptedPayload),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function isEncryptedMandateSecret(value: unknown): value is string {
  return typeof value === 'string' && MANDATE_CIPHER_PATTERN.test(value.trim());
}

/**
 * Chuẩn hoá số điện thoại Việt Nam dùng cho đăng ký Direct Debit (`0xxxxxxxxx`, 10 chữ số).
 */
export function normalizeVietnamPhoneNumber(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const compact = raw.trim().replace(/[\s.-]/g, '');
  const normalized = compact.startsWith('+84')
    ? `0${compact.slice(3)}`
    : compact.startsWith('84') && compact.length === 11
      ? `0${compact.slice(2)}`
      : compact;
  if (!/^0[35789][0-9]{8}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

/**
 * Che số điện thoại khi trả về cho FE/log (chỉ hiển thị 4 số cuối, ví dụ `******5678`).
 */
export function maskPhoneNumber(phone: string | null | undefined): string {
  if (!phone || typeof phone !== 'string') {
    return '******';
  }
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) {
    return '******';
  }
  return `******${digits.slice(-4)}`;
}

/**
 * Che số tài khoản/thẻ chỉ giữ tối đa 4 ký tự cuối (`****1234`).
 */
export function maskBankAccount(
  accountNumber: string | null | undefined,
): string | null {
  if (!accountNumber || typeof accountNumber !== 'string') {
    return null;
  }
  const trimmed = accountNumber.trim();
  if (!trimmed) {
    return null;
  }
  if (/^\*+[0-9A-Za-z]{2,4}$/.test(trimmed)) {
    return `****${trimmed.replace(/^\*+/, '').slice(-4)}`;
  }
  const cleaned = trimmed.replace(/\s+/g, '');
  if (cleaned.length <= 4) {
    return '****';
  }
  return `****${cleaned.slice(-4)}`;
}
