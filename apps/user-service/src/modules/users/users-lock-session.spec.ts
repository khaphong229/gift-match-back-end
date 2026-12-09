import { Repository } from 'typeorm';
import { FilesService } from '../files/files.service';
import { SessionEntity } from '../session/entities/session.entity';
import { StatusEnum } from '../statuses/statuses.enum';
import { StatusEntity } from '../statuses/entities/status.entity';
import { UserEntity } from './entities/user.entity';
import { UsersService } from './users.service';

describe('UsersService revokes sessions when locking a user', () => {
  function createHarness(currentStatusId: number) {
    const existingUser = {
      id: 7,
      email: 'user7@example.com',
      status: { id: currentStatusId } as StatusEntity,
    } as UserEntity;

    const manager = {
      save: jest.fn((entity: UserEntity) => Promise.resolve(entity)),
      softDelete: jest.fn().mockResolvedValue({ affected: 2 }),
    };

    const usersRepository = {
      findOne: jest.fn().mockResolvedValue(existingUser),
      save: jest.fn((entity: UserEntity) => Promise.resolve(entity)),
      manager: {
        transaction: jest.fn(
          (work: (txManager: typeof manager) => Promise<unknown>) =>
            work(manager),
        ),
      },
    } as unknown as Repository<UserEntity>;

    const service = new UsersService(usersRepository, {} as FilesService);

    return { service, usersRepository, manager };
  }

  it('should soft delete all sessions of the user when status becomes inactive', async () => {
    const { service, usersRepository, manager } = createHarness(
      StatusEnum.active,
    );

    const updated = await service.update(7, {
      status: { id: StatusEnum.inactive },
    });

    expect(updated?.status?.id).toBe(StatusEnum.inactive);
    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(manager.softDelete).toHaveBeenCalledWith(SessionEntity, {
      user: { id: 7 },
    });
    expect(usersRepository.save).not.toHaveBeenCalled();
  });

  it('should keep sessions when the user stays active', async () => {
    const { service, usersRepository, manager } = createHarness(
      StatusEnum.active,
    );

    await service.update(7, { firstName: 'An' });

    expect(usersRepository.save).toHaveBeenCalledTimes(1);
    expect(manager.softDelete).not.toHaveBeenCalled();
  });

  it('should keep sessions when an inactive user is reactivated', async () => {
    const { service, usersRepository, manager } = createHarness(
      StatusEnum.inactive,
    );

    await service.update(7, { status: { id: StatusEnum.active } });

    expect(usersRepository.save).toHaveBeenCalledTimes(1);
    expect(manager.softDelete).not.toHaveBeenCalled();
  });
});
