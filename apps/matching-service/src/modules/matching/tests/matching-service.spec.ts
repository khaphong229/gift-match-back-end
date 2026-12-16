import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Repository } from 'typeorm';
import { MatchingRecommendationEntity } from '../entities/matching-recommendation.entity';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import { MatchingSessionEntity } from '../entities/matching-session.entity';
import { RecipientSavedProductEntity } from '../entities/recipient-saved-product.entity';
import { MatchingSagaOrchestrator } from '../services/matching-saga.orchestrator';
import { MatchingService } from '../services/matching.service';

describe('MatchingService (M04 Domain Logic)', () => {
  let service: MatchingService;
  let sessionRepo: jest.Mocked<Repository<MatchingSessionEntity>>;
  let recRepo: jest.Mocked<Repository<MatchingRecommendationEntity>>;
  let ruleRepo: jest.Mocked<Repository<MatchingRuleConfigEntity>>;
  let savedProductRepo: jest.Mocked<Repository<RecipientSavedProductEntity>>;
  let sagaOrchestrator: jest.Mocked<MatchingSagaOrchestrator>;

  beforeEach(() => {
    sessionRepo = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
      remove: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<MatchingSessionEntity>>;

    recRepo = {
      create: jest.fn(),
      save: jest.fn(),
      update: jest.fn(),
      createQueryBuilder: jest.fn(),
    } as unknown as jest.Mocked<Repository<MatchingRecommendationEntity>>;

    ruleRepo = {
      find: jest.fn(),
    } as unknown as jest.Mocked<Repository<MatchingRuleConfigEntity>>;

    savedProductRepo = {
      create: jest.fn(),
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<RecipientSavedProductEntity>>;

    sagaOrchestrator = {
      execute: jest.fn(),
    } as unknown as jest.Mocked<MatchingSagaOrchestrator>;

    service = new MatchingService(
      sessionRepo,
      recRepo,
      ruleRepo,
      savedProductRepo,
      sagaOrchestrator,
    );
  });

  it('should reject invalid budget range with 400 BadRequestException', async () => {
    await expect(
      service.createSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 500000,
        budgetMax: 200000,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should successfully create session and recommendations when saga succeeds', async () => {
    const mockSession = new MatchingSessionEntity();
    mockSession.id = 'sess-123';
    mockSession.status = 'PENDING';

    sessionRepo.create.mockReturnValue(mockSession);
    sessionRepo.save.mockResolvedValue(mockSession);
    ruleRepo.find.mockResolvedValue([]);

    sagaOrchestrator.execute.mockResolvedValue({
      recommendations: [
        {
          productId: 101,
          productName: 'Trà Thảo Mộc',
          price: 650000,
          thumbnailUrl: 'https://img.jpg',
          affiliateUrl: 'https://shopee.vn',
          matchScore: 9.0,
          tierMatched: 1,
          scoreBreakdown: { interest: 3.0 },
          matchReasons: ['Khớp sở thích'],
          meaningStatement: 'Chúc sức khỏe',
          rankOrder: 1,
        },
      ],
      walletTxRef: 'tx-999',
    });

    const mockRec = new MatchingRecommendationEntity();
    recRepo.create.mockReturnValue(mockRec);
    (recRepo.save as jest.Mock).mockResolvedValue([mockRec]);

    const result = await service.createSession({
      userId: 1,
      recipientId: 1,
      relationship: 'MOTHER',
      budgetMin: 200000,
      budgetMax: 1000000,
      useCoinBoost: true,
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.walletTxRef).toBe('tx-999');
    expect(recRepo.save).toHaveBeenCalled();
  });

  it('should update session status to FAILED_COMPENSATED when saga fails', async () => {
    const mockSession = new MatchingSessionEntity();
    mockSession.id = 'sess-failed';
    mockSession.status = 'PENDING';

    sessionRepo.create.mockReturnValue(mockSession);
    sessionRepo.save.mockResolvedValue(mockSession);
    ruleRepo.find.mockResolvedValue([]);

    sagaOrchestrator.execute.mockRejectedValue(new Error('SVC-2 Outage'));

    await expect(
      service.createSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
      }),
    ).rejects.toThrow('SVC-2 Outage');

    expect(mockSession.status).toBe('FAILED_COMPENSATED');
    expect(mockSession.errorReason).toBe('SVC-2 Outage');
  });

  it('should store PENDING_COMPENSATION when saga compensation fails', async () => {
    const mockSession = new MatchingSessionEntity();
    mockSession.id = 'sess-pending-comp';
    mockSession.status = 'PENDING';

    sessionRepo.create.mockReturnValue(mockSession);
    sessionRepo.save.mockResolvedValue(mockSession);
    ruleRepo.find.mockResolvedValue([]);

    sagaOrchestrator.execute.mockRejectedValue(
      new ServiceUnavailableException({
        errorCode: 'MATCHING_SAGA_PENDING_COMPENSATION',
        sessionStatus: 'PENDING_COMPENSATION',
        compensationStatus: 'PENDING_COMPENSATION_RETRY',
      }),
    );

    await expect(
      service.createSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
        useCoinBoost: true,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(mockSession.status).toBe('PENDING_COMPENSATION');
  });

  it('should preserve PENDING status when step-1 coin deduction times out ambiguously', async () => {
    const mockSession = new MatchingSessionEntity();
    mockSession.id = 'sess-pending-deduct';
    mockSession.status = 'PENDING';

    sessionRepo.create.mockReturnValue(mockSession);
    sessionRepo.save.mockResolvedValue(mockSession);
    ruleRepo.find.mockResolvedValue([]);

    sagaOrchestrator.execute.mockRejectedValue(
      new ServiceUnavailableException({
        errorCode: 'MATCHING_SAGA_DEDUCT_TIMEOUT_PENDING',
        sessionStatus: 'PENDING',
        compensationStatus: 'PENDING_RECONCILIATION',
      }),
    );

    await expect(
      service.createSession({
        userId: 1,
        recipientId: 1,
        relationship: 'MOTHER',
        budgetMin: 200000,
        budgetMax: 1000000,
        useCoinBoost: true,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    expect(mockSession.status).toBe('PENDING');
  });

  it('should throw NotFoundException when getting non-existent session', async () => {
    sessionRepo.findOne.mockResolvedValue(null);

    await expect(service.getSession('unknown-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should save recommendation to recipient saved products and update flag', async () => {
    const mockSaved = new RecipientSavedProductEntity();
    mockSaved.id = 1;
    savedProductRepo.create.mockReturnValue(mockSaved);
    savedProductRepo.save.mockResolvedValue(mockSaved);

    const result = await service.saveRecommendation({
      userId: 1,
      recipientId: 1,
      productId: 101,
      productName: 'Trà Thảo Mộc',
      price: 650000,
      recommendationId: 10,
    });

    expect(result.id).toBe(1);
    expect(savedProductRepo.save).toHaveBeenCalled();
    expect(recRepo.update).toHaveBeenCalledWith(
      { id: 10 },
      { isSavedToProfile: true },
    );
  });
});
