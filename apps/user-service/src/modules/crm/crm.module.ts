import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { CrmController } from './crm.controller';

@Module({
  controllers: [CrmController],
  providers: [ResilientHttpService],
  exports: [ResilientHttpService],
})
export class CrmModule {}
