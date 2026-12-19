import { Module } from '@nestjs/common';
import { BillingCheckinClient } from './billing-checkin.client';
import { GiftSuggestionClient } from './gift-suggestion.client';
import { RecipientClient } from './recipient.client';
import { UserDirectoryService } from './user-directory.service';

/**
 * Lớp tích hợp với các service khác (Anti-Corruption Layer):
 * user-service (SVC-1), catalog-service (SVC-2), matching-service (SVC-3), billing-service (SVC-5).
 * Mọi lời gọi HTTP đều đi qua ResilientHttpService (timeout + retry 5xx + circuit breaker).
 */
@Module({
  providers: [
    UserDirectoryService,
    BillingCheckinClient,
    GiftSuggestionClient,
    RecipientClient,
  ],
  exports: [
    UserDirectoryService,
    BillingCheckinClient,
    GiftSuggestionClient,
    RecipientClient,
  ],
})
export class IntegrationsModule {}
