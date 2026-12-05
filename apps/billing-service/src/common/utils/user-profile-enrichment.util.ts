import { Logger } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { getServiceUrl, ResilientHttpService } from '@app/common';

export class AdminEnrichedUserSummaryDto {
  @ApiProperty({ example: 4 })
  userId!: number;

  @ApiProperty({ example: 'maidinhphuc2005@gmail.com', nullable: true })
  email!: string | null;

  @ApiProperty({ example: 'Phúc Mai', nullable: true })
  fullName!: string | null;
}

function unwrapUserPayload(rawBody: unknown): Record<string, unknown> | null {
  if (!rawBody || typeof rawBody !== 'object') {
    return null;
  }
  const record = rawBody as Record<string, unknown>;
  if (
    'data' in record &&
    record.data &&
    typeof record.data === 'object' &&
    !Array.isArray(record.data)
  ) {
    return record.data as Record<string, unknown>;
  }
  return record;
}

/**
 * Làm giàu thông tin họ tên & email người dùng cho các màn hình quản trị Billing
 * thông qua HTTP `GET /api/v1/users/:id` sang SVC-1 (`user-service`), đảm bảo
 * tuyệt đối Database-per-Service và fallback an toàn (null) khi SVC-1 tạm gián đoạn.
 * Hỗ trợ cả payload đã bọc chuẩn `{ success, data }` lẫn payload phẳng.
 */
export async function resolveAdminUsersViaHttp(
  httpService: ResilientHttpService | undefined,
  userIds: number[],
  authorizationHeader?: string,
  logger?: Logger,
  logScope = 'AdminBilling',
): Promise<Map<number, AdminEnrichedUserSummaryDto>> {
  const result = new Map<number, AdminEnrichedUserSummaryDto>();
  const trimmedAuth =
    typeof authorizationHeader === 'string' ? authorizationHeader.trim() : '';
  if (!httpService || trimmedAuth.length === 0 || userIds.length === 0) {
    return result;
  }

  const uniqueUserIds = Array.from(
    new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)),
  );
  if (uniqueUserIds.length === 0) {
    return result;
  }

  const baseUrl = getServiceUrl('user-service').replace(/\/+$/, '');
  const headers: Record<string, string> = { Authorization: trimmedAuth };

  await Promise.all(
    uniqueUserIds.map(async (uid) => {
      try {
        const response = await httpService.request<Record<string, unknown>>({
          serviceName: 'user-service',
          url: `${baseUrl}/api/v1/users/${uid}`,
          method: 'GET',
          headers,
          timeoutMs: 1200,
          maxRetries: 0,
        });
        const data = unwrapUserPayload(response.data);
        if (!data) {
          return;
        }
        const email =
          typeof data.email === 'string' && data.email.trim().length > 0
            ? data.email.trim()
            : null;
        let fullName: string | null = null;
        if (
          typeof data.fullName === 'string' &&
          data.fullName.trim().length > 0
        ) {
          fullName = data.fullName.trim();
        } else {
          const parts = [data.firstName, data.lastName]
            .filter(
              (part): part is string =>
                typeof part === 'string' && part.trim().length > 0,
            )
            .map((part) => part.trim());
          if (parts.length > 0) {
            fullName = parts.join(' ');
          }
        }
        if (email === null && fullName === null) {
          return;
        }
        result.set(uid, {
          userId: uid,
          email,
          fullName,
        });
      } catch (error: unknown) {
        const reason =
          error instanceof Error ? error.message : 'SVC-1 user lookup failed';
        logger?.debug(
          `[${logScope}] Optional SVC-1 user enrichment skipped for userId=${uid}: ${reason}`,
        );
      }
    }),
  );

  return result;
}
