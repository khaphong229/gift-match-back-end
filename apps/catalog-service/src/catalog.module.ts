import { Module } from '@nestjs/common';
import {
  CatalogController,
  CatalogHealthController,
} from './catalog.controller';

@Module({
  controllers: [CatalogHealthController, CatalogController],
})
export class CatalogModule {}
