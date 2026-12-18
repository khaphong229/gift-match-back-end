import { RabbitMqClientService, RabbitMqEnvelope } from '@app/common';
import { UsersService } from '../users/users.service';
import {
  SubscriptionTierConsumer,
  SubscriptionTierSyncPayload,
} from './subscription-tier.consumer';

describe('SubscriptionTierConsumer', () => {
  let rabbitMq: RabbitMqClientService;
  let updateSubscriptionTier: jest.Mock;
  let updateDefaultFreeQuota: jest.Mock;
  let consumer: SubscriptionTierConsumer;

  beforeEach(() => {
    rabbitMq = new RabbitMqClientService();
    updateSubscriptionTier = jest.fn().mockResolvedValue(undefined);
    updateDefaultFreeQuota = jest.fn().mockResolvedValue(undefined);

    const mockUsersService = {
      updateSubscriptionTier,
      updateDefaultFreeQuota,
    } as unknown as UsersService;

    consumer = new SubscriptionTierConsumer(rabbitMq, mockUsersService);
  });

  it('should process tier sync once and skip duplicate deliveries with same dedupeKey', async () => {
    const envelope: RabbitMqEnvelope<SubscriptionTierSyncPayload> = {
      eventId: 'evt-10',
      eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
      dedupeKey: 'svc1-tier-sync:GM20261215',
      correlationId: 'corr-10',
      occurredAt: '2026-12-15T10:00:00.000Z',
      payload: {
        orderCode: 'GM20261215',
        userId: 12,
        tier: 'PLUS',
        maxRecipientsQuota: 50,
      },
    };

    const first = await consumer.handleEvent(envelope);
    const second = await consumer.handleEvent(envelope);

    expect(first.status).toBe('PROCESSED');
    expect(second.status).toBe('DUPLICATE_SKIPPED');
    expect(updateSubscriptionTier).toHaveBeenCalledTimes(1);
    expect(updateSubscriptionTier).toHaveBeenCalledWith(12, 'PLUS', 50);
  });

  it('should reject poison payload with invalid tier or negative userId so broker routes to DLQ', async () => {
    const badEnvelope: RabbitMqEnvelope<SubscriptionTierSyncPayload> = {
      eventId: 'evt-bad',
      eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
      dedupeKey: 'svc1-tier-sync:BAD',
      occurredAt: '2026-12-15T10:00:00.000Z',
      payload: {
        userId: -1,
        tier: 'INVALID_TIER' as 'FREE',
        maxRecipientsQuota: 0,
      },
    };

    await expect(consumer.handleEvent(badEnvelope)).rejects.toThrow(
      'INVALID_SUBSCRIPTION_TIER_FIELDS',
    );
    expect(updateSubscriptionTier).not.toHaveBeenCalled();
  });
});
