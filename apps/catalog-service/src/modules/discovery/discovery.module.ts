import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AffiliateClickEntity,
  DiscoveryCollectionEntity,
  DiscoveryCollectionItemEntity,
  GiftMeaningEntity,
  ProductEntity,
} from '../../entities';
import { ProductsModule } from '../products/products.module';
import { AdminDiscoveryController } from './admin-discovery.controller';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';

@Module({
  imports: [
    ProductsModule,
    TypeOrmModule.forFeature([
      DiscoveryCollectionEntity,
      DiscoveryCollectionItemEntity,
      GiftMeaningEntity,
      ProductEntity,
      AffiliateClickEntity,
    ]),
  ],
  controllers: [DiscoveryController, AdminDiscoveryController],
  providers: [DiscoveryService],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
