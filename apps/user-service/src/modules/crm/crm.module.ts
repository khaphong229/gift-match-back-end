import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import { MailModule } from '../mail/mail.module';
import { UsersModule } from '../users/users.module';
import { CrmController } from './crm.controller';

@Module({
  imports: [UsersModule, MailModule],
  controllers: [CrmController],
  providers: [ResilientHttpService],
  exports: [ResilientHttpService],
})
export class CrmModule {}
