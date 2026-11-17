import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  CatalogController,
  CatalogHealthController,
} from './catalog.controller';
import { CatalogService } from './catalog.service';
import catalogDatabaseConfig from './config/catalog-database.config';
import { CatalogTypeOrmConfigService } from './database/catalog-typeorm-config.service';
import { CATALOG_ENTITIES } from './entities';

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
  ],
  controllers: [CatalogHealthController, CatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
