import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { GiftMeaningEntity, TagEntity } from '../../entities';
import { AdminTaxonomyController } from './admin-taxonomy.controller';
import { TaxonomyController } from './taxonomy.controller';
import { TaxonomyService } from './taxonomy.service';

@Module({
  imports: [TypeOrmModule.forFeature([TagEntity, GiftMeaningEntity])],
  controllers: [TaxonomyController, AdminTaxonomyController],
  providers: [TaxonomyService],
  exports: [TaxonomyService],
})
export class TaxonomyModule {}
