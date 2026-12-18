import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { CatalogProductsClient } from './catalog-products.client';

@Module({
  providers: [CatalogProductsClient, ResilientHttpService],
  exports: [CatalogProductsClient],
})
export class CatalogProductsModule {}
