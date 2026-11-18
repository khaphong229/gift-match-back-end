import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResilientHttpService } from '@app/common';
import appConfig from './config/app.config';
import databaseConfig from './config/database.config';
import { MatchingTypeOrmConfigService } from './database/typeorm-config.service';
import { MatchingHealthController } from './modules/health/matching-health.controller';
import { MatchingFeatureModule } from './modules/matching/matching.feature.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      load: [appConfig, databaseConfig],
    }),
    TypeOrmModule.forRootAsync({
      useClass: MatchingTypeOrmConfigService,
    }),
    MatchingFeatureModule,
  ],
  controllers: [MatchingHealthController],
  providers: [ResilientHttpService, MatchingTypeOrmConfigService],
})
export class MatchingModule {}
