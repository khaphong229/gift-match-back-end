import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogHealthController } from './catalog-health.controller';
import { CatalogService } from './catalog.service';
import catalogDatabaseConfig from './config/catalog-database.config';
import { CatalogTypeOrmConfigService } from './database/catalog-typeorm-config.service';
import { CatalogSeedService } from './database/seeds/catalog-seed.service';
import { CATALOG_ENTITIES } from './entities';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { ProductsModule } from './modules/products/products.module';
import { TaxonomyModule } from './modules/taxonomy/taxonomy.module';

/**
 * Root module của Catalog & Discovery Service (SVC-2):
 * - TaxonomyModule đăng ký trước ProductsModule để các route tĩnh (/products/tags, /products/meanings)
 *   luôn khớp trước route động (/products/:id).
 * - ProductsModule xử lý sản phẩm, import CSV, Affiliate click và API nội bộ /internal/products/candidates.
 * - DiscoveryModule xử lý trang chủ Daily Discovery (M07), bộ sưu tập và thống kê Affiliate (ADM04).
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [catalogDatabaseConfig],
    }),
    TypeOrmModule.forRootAsync({
      useClass: CatalogTypeOrmConfigService,
    }),
    TypeOrmModule.forFeature([...CATALOG_ENTITIES]),
    TaxonomyModule,
    ProductsModule,
    DiscoveryModule,
  ],
  controllers: [CatalogHealthController],
  providers: [CatalogSeedService, CatalogService],
  exports: [CatalogService, TaxonomyModule, ProductsModule, DiscoveryModule],
})
export class CatalogModule {}
