import { Module } from '@nestjs/common';
import { ResilientHttpService } from '@app/common';
import {
  MatchingController,
  MatchingHealthController,
} from './matching.controller';

@Module({
  controllers: [MatchingHealthController, MatchingController],
  providers: [ResilientHttpService],
})
export class MatchingModule {}
