/**
 * Tiện ích lọc & che dữ liệu nhạy cảm trên toàn bộ response Admin Reporting / Audit / Detail (Prompt 37).
 * Tuyệt đối không để lộ:
 * - `tokenRef`, `encrypted_token_ref`, `encrypted_phone`, `authorization_url`
 * - Số tài khoản ngân hàng đầy đủ (`accountNumber`, `account_number_encrypted`, `account_number_hash`)
 * - Mã voucher thô / bản mã (`code_encrypted`, `code_fingerprint`)
 * - Secret / API key / Checksum / Signature / Bearer token / JWT / chuỗi `enc:v1:...`
 */

const SAFE_PASSTHROUGH_KEYS = new Set([
  'id',
  'userid',
  'user_id',
  'referreruserid',
  'referrer_user_id',
  'referreduserid',
  'referred_user_id',
  'subscriptionid',
  'subscription_id',
  'planid',
  'plan_id',
  'paymentid',
  'payment_id',
  'withdrawalid',
  'withdrawal_id',
  'voucherid',
  'voucher_id',
  'bankaccountid',
  'bank_account_id',
  'mandateid',
  'mandate_id',
  'reservationid',
  'reservation_id',
  'quoteid',
  'quote_id',
  'ordercode',
  'order_code',
  'providertxid',
  'provider_tx_id',
  'providerrequestid',
  'provider_request_id',
  'banktransferreference',
  'bank_transfer_reference',
  'maskedaccount',
  'masked_account',
  'maskedphone',
  'masked_phone',
  'maskedcode',
  'masked_code',
  'accountlast4',
  'account_last4',
  'codelast4',
  'code_last4',
  'last4',
  'accountname',
  'account_name',
  'accountholdername',
  'account_holder_name',
  'bankbin',
  'bank_bin',
  'bankcode',
  'bank_code',
  'bankname',
  'bank_name',
  'requestid',
  'request_id',
  'idempotencykey',
  'idempotency_key',
  'requestfingerprint',
  'request_fingerprint',
  'sourceoftruth',
  'source_of_truth',
  'billimageurl',
  'bill_image_url',
  'receiptimageurl',
  'receipt_image_url',
  'billpublicid',
  'bill_public_id',
]);

const CONTAINER_OBJECT_KEYS = new Set([
  'bankaccountsnapshot',
  'bank_account_snapshot',
  'beneficiarysnapshot',
  'beneficiary_snapshot',
  'mandatesummary',
  'mandate_summary',
  'payoutevidence',
  'payout_evidence',
  'plansnapshot',
  'plan_snapshot',
  'rewardsnapshot',
  'reward_snapshot',
  'auditmetadata',
  'audit_metadata',
  'beforedata',
  'before_data',
  'afterdata',
  'after_data',
  'metadata',
]);

const FORBIDDEN_OMIT_KEY_PATTERN =
  /^(token[-_]?ref|encrypted[-_]?token([-_]?ref)?|encrypted[-_]?phone|account[-_]?number[-_]?encrypted|account[-_]?number[-_]?hash|code[-_]?encrypted|code[-_]?fingerprint|raw[-_]?webhook[-_]?payload|authorization[-_]?url)$/i;

const STRICT_SECRET_KEY_PATTERN =
  /(token[-_]?ref|encrypted[-_]?token|encrypted[-_]?phone|account[-_]?number[-_]?encrypted|account[-_]?number[-_]?hash|code[-_]?encrypted|code[-_]?fingerprint|raw[-_]?webhook[-_]?payload|authorization[-_]?url|authorization|secret|password|passwd|api[-_]?key|checksum|signature|private[-_]?key|cookie|access[-_]?token|refresh[-_]?token|webhook[-_]?token)/i;

const RAW_BANK_OR_CARD_KEY_PATTERN =
  /^(account[-_]?(number|no)|debit[-_]?account[-_]?(number|no)?|full[-_]?account[-_]?number|bank[-_]?account[-_]?(number|no)|bank[-_]?account|sub[-_]?account|virtual[-_]?account|card[-_]?number)$/i;

const RAW_PHONE_KEY_PATTERN =
  /^(phone|phone[-_]?number|raw[-_]?phone|mobile)$/i;

const RAW_VOUCHER_CODE_KEY_PATTERN =
  /^(raw[-_]?code|voucher[-_]?code|plain[-_]?code)$/i;

const ENCRYPTED_CIPHERTEXT_PATTERN = /\benc:v\d+:[^\s"',;]+/gi;
const JWT_TOKEN_PATTERN =
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*\b/g;
const AUTH_SCHEME_TOKEN_PATTERN = /\b(Bearer|Apikey|Basic)\s+[^\s"',;]+/gi;
const UNMASKED_ACCOUNT_DIGITS_PATTERN = /\b\d{9,19}\b/g;

export function maskAccountDigits(raw: string | null | undefined): string {
  if (!raw) {
    return '[REDACTED]';
  }
  const compact = String(raw).replace(/\s+/g, '');
  if (/^\*{4,16}\d{4}$/.test(compact)) {
    return compact;
  }
  const digitsOnly = compact.replace(/\D+/g, '');
  if (digitsOnly.length < 4) {
    return '[REDACTED]';
  }
  return `****${digitsOnly.slice(-4)}`;
}

export function maskPhoneDigits(raw: string | null | undefined): string {
  if (!raw) {
    return '[REDACTED]';
  }
  const compact = String(raw).trim();
  if (compact.includes('*')) {
    return compact;
  }
  const digits = compact.replace(/\D+/g, '');
  if (digits.length < 4) {
    return '[REDACTED]';
  }
  return `******${digits.slice(-3)}`;
}

/**
 * Làm sạch chuỗi văn bản tự do (description, note, failureMessage, reason...) không để lọt
 * ciphertext `enc:v1:...`, JWT, `Bearer/Apikey`, hoặc số tài khoản/thẻ dài chưa che.
 */
export function redactAdminText(text: string): string {
  if (!text) {
    return text;
  }
  return text
    .replace(ENCRYPTED_CIPHERTEXT_PATTERN, '[REDACTED_CIPHERTEXT]')
    .replace(
      AUTH_SCHEME_TOKEN_PATTERN,
      (_full, scheme: string) => `${scheme} [REDACTED]`,
    )
    .replace(JWT_TOKEN_PATTERN, '[REDACTED_TOKEN]')
    .replace(UNMASKED_ACCOUNT_DIGITS_PATTERN, (digits) =>
      maskAccountDigits(digits),
    );
}

/**
 * Đệ quy lọc bỏ/che dữ liệu nhạy cảm trong JSON object/array trước khi trả cho Admin.
 * Không làm biến đổi object đầu vào.
 */
export function redactAdminSensitiveData<T = unknown>(value: T, depth = 0): T {
  if (depth > 10) {
    return '[MAX_DEPTH]' as unknown as T;
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactAdminText(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      redactAdminSensitiveData(item, depth + 1),
    ) as unknown as T;
  }
  if (typeof value === 'object') {
    if (value instanceof Date) {
      return value.toISOString() as unknown as T;
    }
    const output: Record<string, unknown> = {};
    for (const [key, entryVal] of Object.entries(
      value as Record<string, unknown>,
    )) {
      const lowerKey = key.toLowerCase();

      if (CONTAINER_OBJECT_KEYS.has(lowerKey)) {
        output[key] = redactAdminSensitiveData(entryVal, depth + 1);
        continue;
      }

      if (SAFE_PASSTHROUGH_KEYS.has(lowerKey)) {
        if (typeof entryVal === 'string') {
          output[key] = entryVal
            .replace(ENCRYPTED_CIPHERTEXT_PATTERN, '[REDACTED_CIPHERTEXT]')
            .replace(
              AUTH_SCHEME_TOKEN_PATTERN,
              (_full, scheme: string) => `${scheme} [REDACTED]`,
            )
            .replace(JWT_TOKEN_PATTERN, '[REDACTED_TOKEN]');
        } else {
          output[key] = entryVal;
        }
        continue;
      }

      if (FORBIDDEN_OMIT_KEY_PATTERN.test(key)) {
        continue;
      }

      if (STRICT_SECRET_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
        continue;
      }

      if (RAW_BANK_OR_CARD_KEY_PATTERN.test(key)) {
        output[key] =
          entryVal === null || entryVal === undefined
            ? null
            : maskAccountDigits(String(entryVal));
        continue;
      }

      if (RAW_PHONE_KEY_PATTERN.test(key)) {
        output[key] =
          entryVal === null || entryVal === undefined
            ? null
            : maskPhoneDigits(String(entryVal));
        continue;
      }

      if (RAW_VOUCHER_CODE_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
        continue;
      }

      output[key] = redactAdminSensitiveData(entryVal, depth + 1);
    }
    return output as unknown as T;
  }
  return value;
}
