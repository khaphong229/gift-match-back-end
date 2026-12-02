import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResilientHttpService } from '@app/common';
import {
  AffiliateClickEntity,
  GiftMeaningEntity,
  ProductEntity,
  ProductMeaningEntity,
  ProductTagEntity,
  TagEntity,
} from '../../entities';
import { AdminAffiliateController } from './admin-affiliate.controller';
import { AdminProductsController } from './admin-products.controller';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProductEntity,
      TagEntity,
      GiftMeaningEntity,
      ProductTagEntity,
      ProductMeaningEntity,
      AffiliateClickEntity,
    ]),
  ],
  controllers: [
    ProductsController,
    AdminProductsController,
    AdminAffiliateController,
  ],
  providers: [ResilientHttpService, ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
