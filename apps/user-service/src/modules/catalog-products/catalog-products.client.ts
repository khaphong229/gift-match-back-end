import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ResilientHttpService, getServiceUrl } from '@app/common';

/** Thông tin sản phẩm cần chụp lại khi lưu và khi hiển thị. */
export interface CatalogProductSnapshot {
  name: string;
  price: number;
  thumbnailUrl: string | null;
  affiliateUrl: string | null;
  merchantSource: string | null;
}

export type CatalogLookupResult =
  | { kind: 'found'; product: CatalogProductSnapshot }
  | { kind: 'not_found' }
  | { kind: 'unavailable' };

/**
 * Gateway chờ user-service tối đa 3 giây, nên tổng thời gian gọi catalog phải nằm dưới mức đó:
 * - Khi lưu: 1 giây x 2 lần thử (cần dữ liệu thật để chụp lại tên/giá).
 * - Khi hiển thị: 1,5 giây, không thử lại; quá giờ thì dùng ngay dữ liệu đã lưu.
 */
const CATALOG_CALL_POLICY = {
  add: { timeoutMs: 1000, maxRetries: 1 },
  display: { timeoutMs: 1500, maxRetries: 0 },
} as const;

export type CatalogCallMode = keyof typeof CATALOG_CALL_POLICY;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** catalog-service có thể trả thẳng sản phẩm hoặc bọc trong `{ success, data }`. */
function parseCatalogProduct(body: unknown): CatalogProductSnapshot | null {
  const payload =
    isRecord(body) && body.success === true && isRecord(body.data)
      ? body.data
      : body;
  if (!isRecord(payload)) {
    return null;
  }
  const name = optionalString(payload.name);
  const price = Number(payload.price);
  if (!name || !Number.isFinite(price) || price < 0) {
    return null;
  }
  return {
    name: name.slice(0, 200),
    price: Math.round(price),
    thumbnailUrl: optionalString(payload.thumbnailUrl)?.slice(0, 500) ?? null,
    affiliateUrl: optionalString(payload.affiliateUrl),
    merchantSource:
      optionalString(payload.merchantSource)?.slice(0, 50) ?? null,
  };
}

/** Tên tạm khi lưu lúc catalog-service tắt; gặp tên này thì bản chụp cần được làm mới. */
export function placeholderProductName(productId: number): string {
  return `Sản phẩm #${productId}`;
}

/** Bản chụp tạm khi catalog-service tắt: vẫn cho lưu, tên/giá sẽ được làm mới sau. */
export function placeholderProductSnapshot(
  productId: number,
): CatalogProductSnapshot {
  return {
    name: placeholderProductName(productId),
    price: 0,
    thumbnailUrl: null,
    affiliateUrl: null,
    merchantSource: null,
  };
}

/**
 * Đọc sản phẩm từ catalog-service (chỉ qua HTTP, không truy cập `catalog_db`).
 * Dùng chung cho wishlist và quà theo người nhận.
 */
@Injectable()
export class CatalogProductsClient {
  private readonly logger = new Logger(CatalogProductsClient.name);

  constructor(private readonly resilientHttp: ResilientHttpService) {}

  async lookup(
    productId: number,
    mode: CatalogCallMode,
  ): Promise<CatalogLookupResult> {
    try {
      const response = await this.resilientHttp.request<unknown>({
        serviceName: 'catalog-service',
        url: `${getServiceUrl('catalog-service').replace(/\/+$/, '')}/api/v1/products/${productId}`,
        method: 'GET',
        ...CATALOG_CALL_POLICY[mode],
      });
      const product = parseCatalogProduct(response.data);
      return product ? { kind: 'found', product } : { kind: 'unavailable' };
    } catch (error: unknown) {
      if (
        error instanceof HttpException &&
        error.getStatus() === Number(HttpStatus.NOT_FOUND)
      ) {
        return { kind: 'not_found' };
      }
      this.logger.warn(
        `Không lấy được sản phẩm #${productId} từ catalog-service, dùng dữ liệu đã lưu: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return { kind: 'unavailable' };
    }
  }
}
