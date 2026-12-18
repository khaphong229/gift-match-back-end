import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ResilientHttpService } from '@app/common';
import { MatchingAdminController } from './controllers/matching-admin.controller';
import { MatchingController } from '../../matching.controller';
import { MatchingRecommendationEntity } from './entities/matching-recommendation.entity';
import { MatchingRuleConfigEntity } from './entities/matching-rule-config.entity';
import { MatchingSessionEntity } from './entities/matching-session.entity';
import { RecipientSavedProductEntity } from './entities/recipient-saved-product.entity';
import { ChatRecipientResolverService } from './services/chat-recipient-resolver.service';
import { GigiAiService } from './services/gigi-ai.service';
import { GigiRerankerService } from './services/gigi-reranker.service';
import { MatchingAdminService } from './services/matching-admin.service';
import { MatchingCompensationWorker } from './services/matching-compensation.worker';
import { MatchingEngineService } from './services/matching-engine.service';
import { MatchingSagaOrchestrator } from './services/matching-saga.orchestrator';
import { MatchingService } from './services/matching.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MatchingSessionEntity,
      MatchingRecommendationEntity,
      MatchingRuleConfigEntity,
      RecipientSavedProductEntity,
    ]),
  ],
  controllers: [MatchingController, MatchingAdminController],
  providers: [
    MatchingService,
    MatchingAdminService,
    MatchingCompensationWorker,
    MatchingSagaOrchestrator,
    MatchingEngineService,
    GigiAiService,
    GigiRerankerService,
    ChatRecipientResolverService,
    ResilientHttpService,
  ],
  exports: [
    MatchingService,
    MatchingAdminService,
    MatchingCompensationWorker,
    MatchingSagaOrchestrator,
    MatchingEngineService,
    GigiAiService,
    GigiRerankerService,
    ChatRecipientResolverService,
  ],
})
export class MatchingFeatureModule {}
