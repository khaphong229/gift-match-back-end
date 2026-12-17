import {
  GIFTMATCH_DLX_EXCHANGE,
  GIFTMATCH_EVENTS_EXCHANGE,
  RabbitMqClientService,
  RabbitMqEnvelope,
} from './rabbitmq.service';

describe('RabbitMqClientService', () => {
  let service: RabbitMqClientService;

  beforeEach(() => {
    service = new RabbitMqClientService();
  });

  it('should return ACK when raw JSON envelope is valid and handler succeeds', async () => {
    const handled: Array<RabbitMqEnvelope<{ userId: number }>> = [];
    const payload: RabbitMqEnvelope<{ userId: number }> = {
      eventId: 'evt-1',
      eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
      dedupeKey: 'svc1-tier-sync:ORD-100',
      correlationId: 'req-123',
      occurredAt: '2026-12-15T10:00:00.000Z',
      payload: { userId: 7 },
    };

    const outcome = await service.processRawMessage<{ userId: number }>(
      Buffer.from(JSON.stringify(payload), 'utf8'),
      (envelope) => {
        handled.push(envelope);
        return Promise.resolve();
      },
    );

    expect(outcome).toBe('ACK');
    expect(handled).toHaveLength(1);
    expect(handled[0].payload.userId).toBe(7);

    const status = service.getStatus();
    expect(status.exchange).toBe(GIFTMATCH_EVENTS_EXCHANGE);
    expect(status.dlx).toBe(GIFTMATCH_DLX_EXCHANGE);
    expect(status.consumedCount).toBe(1);
    expect(status.deadLetteredCount).toBe(0);
  });

  it('should return NACK_DLQ when message contains malformed JSON', async () => {
    const outcome = await service.processRawMessage(
      Buffer.from('{not-valid-json', 'utf8'),
      () => Promise.resolve(),
    );

    expect(outcome).toBe('NACK_DLQ');
    expect(service.getStatus().deadLetteredCount).toBe(1);
    expect(service.getStatus().consumedCount).toBe(0);
  });

  it('should return NACK_DLQ when envelope misses required dedupeKey or handler throws', async () => {
    const missingKeyOutcome = await service.processRawMessage(
      Buffer.from(
        JSON.stringify({ eventType: 'TEST', payload: { ok: true } }),
        'utf8',
      ),
      () => Promise.resolve(),
    );
    expect(missingKeyOutcome).toBe('NACK_DLQ');

    const throwingOutcome = await service.processRawMessage(
      Buffer.from(
        JSON.stringify({
          eventId: 'evt-2',
          eventType: 'SVC1_SUBSCRIPTION_TIER_SYNC',
          dedupeKey: 'svc1-tier-sync:ORD-BAD',
          occurredAt: '2026-12-15T10:00:00.000Z',
          payload: { userId: 1 },
        }),
        'utf8',
      ),
      () => Promise.reject(new Error('POISON_PAYLOAD')),
    );

    expect(throwingOutcome).toBe('NACK_DLQ');
    expect(service.getStatus().deadLetteredCount).toBe(2);
    expect(service.getStatus().lastError).toBe('POISON_PAYLOAD');
  });
});
