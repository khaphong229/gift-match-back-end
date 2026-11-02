import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, DataSourceOptions } from 'typeorm';
import { TypeOrmConfigService } from '../typeorm-config.service';
import databaseConfig from '../config/database.config';
import appConfig from '../../config/app.config';
import { RoleEntity } from '../../modules/roles/entities/role.entity';
import { StatusEntity } from '../../modules/statuses/entities/status.entity';
import { UserEntity } from '../../modules/users/entities/user.entity';
import { InitialSeedService } from './initial-seed.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, appConfig],
      envFilePath: ['.env'],
    }),
    TypeOrmModule.forRootAsync({
      useClass: TypeOrmConfigService,
      dataSourceFactory: async (options: DataSourceOptions) => {
        return new DataSource(options).initialize();
      },
    }),
    TypeOrmModule.forFeature([RoleEntity, StatusEntity, UserEntity]),
  ],
  providers: [InitialSeedService],
})
export class SeedModule {}
