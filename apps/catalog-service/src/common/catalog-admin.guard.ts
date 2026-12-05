import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Request } from 'express';
import { assertAdminBearerRequest } from '@app/common';

/**
 * Guard phòng vệ chiều sâu cho các route Admin/Mutation của SVC-2:
 * dùng chung logic xác thực Bearer JWT HS256 & quyền ADMIN với API Gateway.
 */
@Injectable()
export class CatalogAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    assertAdminBearerRequest(req.headers.authorization);
    return true;
  }
}
