import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { MatchingConfig } from '../../../config/matching-config.type';
import { MatchingSessionEntity } from '../entities/matching-session.entity';
import { MatchingCompensationWorker } from './matching-compensation.worker';

describe('MatchingCompensationWorker', () => {
  let findMock: jest.Mock;
  let saveMock: jest.Mock;
  let requestMock: jest.Mock;
  let worker: MatchingCompensationWorker;

  beforeEach(() => {
    findMock = jest.fn();
    saveMock = jest.fn((entity: MatchingSessionEntity) =>
      Promise.resolve(entity),
    );
    requestMock = jest.fn();

    const mockSessionRepo = {
      find: findMock,
      save: saveMock,
    } as unknown as Repository<MatchingSessionEntity>;

    const mockResilientHttp = {
      request: requestMock,
    } as unknown as ResilientHttpService;

    const mockConfigService = {
      get: jest.fn().mockReturnValue({
        billingServiceUrl: 'http://billing-service:3005',
        billingInternalServiceToken: 'internal-token-123',
        httpTimeoutMs: 2000,
      }),
    } as unknown as ConfigService<MatchingConfig, true>;

    worker = new MatchingCompensationWorker(
      mockSessionRepo,
      mockResilientHttp,
      mockConfigService,
    );
  });

  it('should refund PENDING_COMPENSATION sessions and transition status to FAILED_COMPENSATED', async () => {
    const pendingSession = {
      id: 'session-uuid-1',
      userId: 15,
      status: 'PENDING_COMPENSATION',
      errorReason: 'INITIAL_REFUND_FAILED',
    } as MatchingSessionEntity;

    findMock.mockResolvedValue([pendingSession]);
    requestMock.mockResolvedValue({ data: { refunded: true } });

    const summary = await worker.reconcilePendingCompensations();

    expect(summary.scanned).toBe(1);
    expect(summary.refunded).toBe(1);
    expect(summary.stillPending).toBe(0);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        serviceName: 'billing-service',
        url: 'http://billing-service:3005/api/v1/wallet/refund',
        method: 'POST',
        headers: {
          'x-internal-service-name': 'matching-service',
          'x-internal-service-token': 'internal-token-123',
        },
        body: {
          userId: 15,
          amount: 10,
          refId: 'session-uuid-1',
          idempotencyKey: 'refund-saga-match-session-uuid-1',
        },
      }),
    );
    expect(pendingSession.status).toBe('FAILED_COMPENSATED');
    expect(pendingSession.errorReason).toBe('RECONCILED_REFUND_SUCCESS');
    expect(saveMock).toHaveBeenCalledTimes(1);
  });

  it('should keep PENDING_COMPENSATION status when billing refund still fails', async () => {
    const pendingSession = {
      id: 'session-uuid-2',
      userId: 22,
      status: 'PENDING_COMPENSATION',
      errorReason: 'BILLING_DOWN',
    } as MatchingSessionEntity;

    findMock.mockResolvedValue([pendingSession]);
    requestMock.mockRejectedValue(new Error('503 Service Unavailable'));

    const summary = await worker.reconcilePendingCompensations();

    expect(summary.scanned).toBe(1);
    expect(summary.refunded).toBe(0);
    expect(summary.stillPending).toBe(1);
    expect(summary.items[0].outcome).toBe('RETRY_LATER');
    expect(pendingSession.status).toBe('PENDING_COMPENSATION');
    expect(saveMock).not.toHaveBeenCalled();
  });
});
