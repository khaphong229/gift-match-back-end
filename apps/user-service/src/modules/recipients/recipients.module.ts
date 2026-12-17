import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResilientHttpService } from '@app/common';
import { UserEntity } from '../users/entities/user.entity';
import { RecipientEntity } from './entities/recipient.entity';
import { RecipientGiftHistoryEntity } from './entities/recipient-gift-history.entity';
import { RecipientTagEntity } from './entities/recipient-tag.entity';
import { RecipientsController } from './recipients.controller';
import { RecipientsService } from './recipients.service';
import { InternalRecipientsController } from './internal-recipients.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      RecipientEntity,
      RecipientTagEntity,
      RecipientGiftHistoryEntity,
      UserEntity,
    ]),
  ],
  controllers: [RecipientsController, InternalRecipientsController],
  providers: [RecipientsService, ResilientHttpService],
  exports: [RecipientsService],
})
export class RecipientsModule {}
