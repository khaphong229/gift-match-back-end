import { NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import { MatchingSessionEntity } from '../entities/matching-session.entity';
import { MatchingAdminService } from '../services/matching-admin.service';

describe('MatchingAdminService (ADM05 Admin Dashboard)', () => {
  let adminService: MatchingAdminService;
  let sessionRepo: jest.Mocked<Repository<MatchingSessionEntity>>;
  let ruleRepo: jest.Mocked<Repository<MatchingRuleConfigEntity>>;

  beforeEach(() => {
    sessionRepo = {
      count: jest.fn(),
      createQueryBuilder: jest.fn(),
      findOne: jest.fn(),
      remove: jest.fn(),
    } as unknown as jest.Mocked<Repository<MatchingSessionEntity>>;

    ruleRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
    } as unknown as jest.Mocked<Repository<MatchingRuleConfigEntity>>;

    adminService = new MatchingAdminService(sessionRepo, ruleRepo);
  });

  it('should aggregate matching session statistics accurately for admin dashboard', async () => {
    sessionRepo.count
      .mockResolvedValueOnce(10) // total
      .mockResolvedValueOnce(8) // completed
      .mockResolvedValueOnce(1) // failed
      .mockResolvedValueOnce(1); // pending

    const mockOccasionsBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { occasion_slug: 'sinh-nhat', count: '6' },
        { occasion_slug: '20-10', count: '4' },
      ]),
    };

    const mockRelationshipsBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { relationship: 'MOTHER', count: '6' },
        { relationship: 'LOVER', count: '4' },
      ]),
    };

    const mockBudgetBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({
        avg_min: '250000',
        avg_max: '1200000',
      }),
    };

    sessionRepo.createQueryBuilder
      .mockReturnValueOnce(
        mockOccasionsBuilder as unknown as ReturnType<
          Repository<MatchingSessionEntity>['createQueryBuilder']
        >,
      )
      .mockReturnValueOnce(
        mockRelationshipsBuilder as unknown as ReturnType<
          Repository<MatchingSessionEntity>['createQueryBuilder']
        >,
      )
      .mockReturnValueOnce(
        mockBudgetBuilder as unknown as ReturnType<
          Repository<MatchingSessionEntity>['createQueryBuilder']
        >,
      );

    const stats = await adminService.getStats();

    expect(stats.totalSessions).toBe(10);
    expect(stats.completedSessions).toBe(8);
    expect(stats.successRatePercentage).toBe(80.0);
    expect(stats.occasionBreakdown).toHaveLength(2);
    expect(stats.relationshipBreakdown).toEqual([
      { relationship: 'MOTHER', count: 6 },
      { relationship: 'LOVER', count: 4 },
    ]);
    expect(stats.averageBudget.avgBudgetMin).toBe(250000);
    expect(stats.averageBudget.avgBudgetMax).toBe(1200000);
  });

  it('should allow admin to filter sessions by date range and status', async () => {
    const mockQb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getManyAndCount: jest
        .fn()
        .mockResolvedValue([[new MatchingSessionEntity()], 1]),
    };

    sessionRepo.createQueryBuilder.mockReturnValue(
      mockQb as unknown as ReturnType<
        Repository<MatchingSessionEntity>['createQueryBuilder']
      >,
    );

    const result = await adminService.listAdminSessions({
      userId: 1,
      status: 'COMPLETED',
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      page: 1,
      limit: 10,
    });

    expect(mockQb.andWhere).toHaveBeenCalledWith('session.userId = :userId', {
      userId: 1,
    });
    expect(mockQb.andWhere).toHaveBeenCalledWith('session.status = :status', {
      status: 'COMPLETED',
    });
    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);
  });

  it('should throw NotFoundException when deleting non-existent session', async () => {
    sessionRepo.findOne.mockResolvedValue(null);

    await expect(
      adminService.deleteAdminSession('non-existent-id'),
    ).rejects.toThrow(NotFoundException);
  });

  it('should successfully remove session when deleting valid session', async () => {
    const mockSession = new MatchingSessionEntity();
    mockSession.id = 'valid-session-id';
    sessionRepo.findOne.mockResolvedValue(mockSession);
    sessionRepo.remove.mockResolvedValue(mockSession);

    const result = await adminService.deleteAdminSession('valid-session-id');
    expect(result.deleted).toBe(true);
    expect(result.id).toBe('valid-session-id');
    expect(sessionRepo.remove).toHaveBeenCalledWith(mockSession);
  });

  it('should update rule scoreDelta, maxCap, and isActive', async () => {
    const existingRule = new MatchingRuleConfigEntity();
    existingRule.id = 1;
    existingRule.ruleCode = 'INTEREST_MATCH';
    existingRule.scoreDelta = 1.5;
    existingRule.maxCap = 3.0;
    existingRule.isActive = true;

    ruleRepo.findOne.mockResolvedValue(existingRule);
    ruleRepo.save.mockImplementation((r) =>
      Promise.resolve(r as MatchingRuleConfigEntity),
    );

    const updated = await adminService.updateRule(1, {
      scoreDelta: 2.0,
      maxCap: 4.0,
      isActive: false,
    });

    expect(updated.scoreDelta).toBe(2.0);
    expect(updated.maxCap).toBe(4.0);
    expect(updated.isActive).toBe(false);
    expect(ruleRepo.save).toHaveBeenCalledWith(existingRule);
  });

  it('should merge null, empty, and mixed-case occasion and relationship rows and sort descending', async () => {
    sessionRepo.count
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0);

    const mockOccasionsBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { occasion_slug: null, count: '2' },
        { occasion_slug: ' ', count: '1' },
        { occasion_slug: 'other', count: '3' },
        { occasion_slug: 'OTHER', count: '1' },
        { occasion_slug: 'Sinh-Nhat', count: '5' },
      ]),
    };

    const mockRelationshipsBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      groupBy: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      getRawMany: jest.fn().mockResolvedValue([
        { relationship: null, count: '2' },
        { relationship: '', count: '1' },
        { relationship: 'other', count: '3' },
        { relationship: 'OTHER', count: '2' },
        { relationship: 'mother', count: '4' },
      ]),
    };

    const mockBudgetBuilder = {
      select: jest.fn().mockReturnThis(),
      addSelect: jest.fn().mockReturnThis(),
      getRawOne: jest.fn().mockResolvedValue({
        avg_min: '300000',
        avg_max: '900000',
      }),
    };

    sessionRepo.createQueryBuilder
      .mockReturnValueOnce(
        mockOccasionsBuilder as unknown as ReturnType<
          Repository<MatchingSessionEntity>['createQueryBuilder']
        >,
      )
      .mockReturnValueOnce(
        mockRelationshipsBuilder as unknown as ReturnType<
          Repository<MatchingSessionEntity>['createQueryBuilder']
        >,
      )
      .mockReturnValueOnce(
        mockBudgetBuilder as unknown as ReturnType<
          Repository<MatchingSessionEntity>['createQueryBuilder']
        >,
      );

    const stats = await adminService.getStats();

    expect(stats.occasionBreakdown).toEqual([
      { occasionSlug: 'other', count: 7 },
      { occasionSlug: 'sinh-nhat', count: 5 },
    ]);
    expect(stats.relationshipBreakdown).toEqual([
      { relationship: 'OTHER', count: 8 },
      { relationship: 'MOTHER', count: 4 },
    ]);
  });
});
