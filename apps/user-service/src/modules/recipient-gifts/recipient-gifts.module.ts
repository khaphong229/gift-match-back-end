import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatalogProductsModule } from '../catalog-products/catalog-products.module';
import { RecipientEntity } from '../recipients/entities/recipient.entity';
import { RecipientGiftEntity } from './entities/recipient-gift.entity';
import { RecipientGiftsController } from './recipient-gifts.controller';
import { RecipientGiftsService } from './recipient-gifts.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([RecipientGiftEntity, RecipientEntity]),
    CatalogProductsModule,
  ],
  controllers: [RecipientGiftsController],
  providers: [RecipientGiftsService],
})
export class RecipientGiftsModule {}
