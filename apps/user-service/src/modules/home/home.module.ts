import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CrmModule } from '../crm/crm.module';
import { HomeService } from './home.service';
import { HomeController } from './home.controller';

@Module({
  imports: [ConfigModule, CrmModule],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
