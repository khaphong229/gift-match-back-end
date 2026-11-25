import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';

@ApiTags('Health')
@Controller()
export class CatalogHealthController {
  @Get('health')
  @ApiOperation({
    summary: 'Kiểm tra trạng thái hoạt động của Catalog Service (SVC-2)',
  })
  health() {
    return {
      status: 'ok',
      service: 'catalog-service (SVC-2)',
      owner: 'Phong',
      database: process.env.CATALOG_DATABASE_NAME ?? 'catalog_db',
      timestamp: new Date().toISOString(),
    };
  }
}
