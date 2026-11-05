import { bootstrapMicroservice } from '@app/common';
import { CatalogModule } from './catalog.module';

void bootstrapMicroservice(CatalogModule, {
  serviceName: 'CatalogService-SVC2',
  title: 'GiftMatch — SVC-2: Catalog & Discovery Service API',
  description:
    'Microservice M03 (Catalog sản phẩm, Tag, Ý nghĩa món quà, Affiliate) & M07 (Daily Discovery Trang chủ) — Phụ trách: Phong (DB: catalog_db)',
  defaultPort: 3002,
  portEnvKey: 'CATALOG_SERVICE_PORT',
  tags: [
    {
      name: 'Catalog & Discovery (M03 & M07)',
      description: 'Quản lý sản phẩm, Tag, Affiliate và Trang chủ Discovery',
    },
    { name: 'Health', description: 'Kiểm tra trạng thái hoạt động SVC-2' },
  ],
});
