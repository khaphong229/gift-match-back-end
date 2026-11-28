import type { BillingRequest } from '../guards/billing-request.type';

interface ExpressStackLayer {
  name?: string;
  route?: unknown;
  handle?: (req: BillingRequest, res: unknown, next: () => void) => void;
}

interface ExpressInstanceLike {
  _router?: {
    stack?: ExpressStackLayer[];
  };
  router?: {
    stack?: ExpressStackLayer[];
  };
}

/**
 * Cài đặt bộ thu thập `req.rawBody` (Buffer) trực tiếp từ luồng HTTP trước khi `jsonParser`
 * của Express phân tích cú pháp JSON. Đảm bảo việc xác minh chữ ký webhook HMAC-SHA256 của payOS
 * luôn thực hiện trên đúng dữ liệu nguyên bản được gửi qua mạng.
 */
export function enableExpressRawBodyCapture(httpAdapter: unknown): void {
  if (!httpAdapter || typeof httpAdapter !== 'object') {
    return;
  }
  const adapterRecord = httpAdapter as { getInstance?: () => unknown };
  if (typeof adapterRecord.getInstance !== 'function') {
    return;
  }
  const instance = adapterRecord.getInstance() as ExpressInstanceLike | null;
  const stack = instance?._router?.stack ?? instance?.router?.stack;
  if (!Array.isArray(stack)) {
    return;
  }
  if (stack.some((layer) => layer.name === 'billingRawBodySaver')) {
    return;
  }

  const jsonParserIdx = stack.findIndex((layer) => layer.name === 'jsonParser');
  if (jsonParserIdx < 0) {
    return;
  }

  const templateLayer = stack[jsonParserIdx];
  const rawBodyLayer: ExpressStackLayer = Object.assign(
    Object.create(Object.getPrototypeOf(templateLayer) as object),
    templateLayer,
    {
      name: 'billingRawBodySaver',
      handle: function billingRawBodySaver(
        req: BillingRequest,
        _res: unknown,
        next: () => void,
      ): void {
        const rawContentType = req.headers?.['content-type'];
        const contentType = Array.isArray(rawContentType)
          ? (rawContentType[0] ?? '').toLowerCase()
          : String(rawContentType ?? '').toLowerCase();
        if (contentType.startsWith('multipart/')) {
          next();
          return;
        }
        if (
          req.rawBody === undefined &&
          typeof req.on === 'function' &&
          !req.readableEnded
        ) {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer | string) => {
            chunks.push(
              Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'),
            );
          });
          req.on('end', () => {
            if (chunks.length > 0 && req.rawBody === undefined) {
              req.rawBody = Buffer.concat(chunks);
            }
          });
        }
        next();
      },
    },
  );

  stack.splice(jsonParserIdx, 0, rawBodyLayer);
}

/**
 * Đọc chuỗi raw body từ `req.rawBody` (ưu tiên tuyệt đối).
 * Nếu môi trường unit test gọi trực tiếp Guard không qua HTTP stream,
 * fallback sang `JSON.stringify(req.body)` khi `req.body` là object hợp lệ.
 */
export function extractRawBodyText(request: BillingRequest): string | null {
  if (Buffer.isBuffer(request.rawBody)) {
    return request.rawBody.toString('utf8');
  }
  if (typeof request.rawBody === 'string') {
    return request.rawBody;
  }
  if (Buffer.isBuffer(request.body)) {
    return request.body.toString('utf8');
  }
  if (typeof request.body === 'string') {
    return request.body;
  }
  if (typeof request.body === 'object' && request.body !== null) {
    return JSON.stringify(request.body);
  }
  return null;
}
