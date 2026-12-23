import { DataSource, EntityManager, Repository } from 'typeorm';
import { ResilientHttpService } from '@app/common';
import { UserEntity } from '../users/entities/user.entity';
import { RecipientEntity } from './entities/recipient.entity';
import { RecipientsService } from './recipients.service';

describe('RecipientsService.create', () => {
  const ownerId = 42;
  const dto = { name: 'Lan', relationship: 'FRIEND' };

  function setup(tier: string, quota: number, currentCount: number) {
    const ownerQuery = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      setLock: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue({
        id: ownerId,
        subscriptionTier: tier,
        maxRecipientsQuota: quota,
      }),
    };
    const ownerRepo = { createQueryBuilder: () => ownerQuery };
    const recipient = {
      ...dto,
      id: currentCount + 1,
      userId: ownerId,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const manager = {
      getRepository: () => ownerRepo,
      count: jest.fn().mockResolvedValue(currentCount),
      create: jest.fn().mockReturnValue(recipient),
      save: jest.fn().mockResolvedValue(recipient),
    };
    const dataSource = {
      transaction: (work: (tx: EntityManager) => Promise<number>) =>
        work(manager as unknown as EntityManager),
    };
    const service = new RecipientsService(
      {
        findOne: jest.fn().mockResolvedValue(recipient),
      } as unknown as Repository<RecipientEntity>,
      ownerRepo as unknown as Repository<UserEntity>,
      dataSource as unknown as DataSource,
      {} as ResilientHttpService,
    );
    return { service, manager, ownerQuery };
  }

  it.each([3, 10])(
    'should allow FREE accounts with %i profiles to create another despite the stored quota of 3',
    async (currentCount) => {
      const { service, manager } = setup('FREE', 3, currentCount);
      await expect(service.create(ownerId, dto)).resolves.toMatchObject({
        id: currentCount + 1,
        userId: ownerId,
      });
      expect(manager.save).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['PLUS', 50],
    ['PRO', 100],
  ] as const)('should enforce the %s quota', async (tier, quota) => {
    const { service, manager } = setup(tier, quota, quota);
    await expect(service.create(ownerId, dto)).rejects.toMatchObject({
      status: 403,
      response: {
        errorCode: 'FORBIDDEN_FREE_PLAN_LIMIT',
        details: {
          currentCount: quota,
          maxAllowed: quota,
          subscriptionTier: tier,
        },
      },
    });
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('should reject a missing owner before saving a profile', async () => {
    const { service, manager, ownerQuery } = setup('FREE', 3, 3);
    ownerQuery.getOne.mockResolvedValueOnce(null);
    await expect(service.create(ownerId, dto)).rejects.toMatchObject({
      status: 404,
      response: { errorCode: 'USER_NOT_FOUND' },
    });
    expect(manager.save).not.toHaveBeenCalled();
  });
});
