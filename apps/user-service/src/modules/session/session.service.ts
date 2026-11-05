import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { SessionEntity } from './entities/session.entity';
import { UserEntity } from '../users/entities/user.entity';
import { NullableType } from '../../utils/types/nullable.type';

@Injectable()
export class SessionService {
  constructor(
    @InjectRepository(SessionEntity)
    private readonly sessionRepository: Repository<SessionEntity>,
  ) {}

  findById(id: SessionEntity['id']): Promise<NullableType<SessionEntity>> {
    return this.sessionRepository.findOne({
      where: { id: Number(id) },
    });
  }

  create(data: Pick<SessionEntity, 'user' | 'hash'>): Promise<SessionEntity> {
    const entity = this.sessionRepository.create(data);
    return this.sessionRepository.save(entity);
  }

  async update(
    id: SessionEntity['id'],
    payload: Partial<Pick<SessionEntity, 'user' | 'hash'>>,
  ): Promise<SessionEntity | null> {
    const entity = await this.sessionRepository.findOne({
      where: { id: Number(id) },
    });

    if (!entity) {
      return null;
    }

    Object.assign(entity, payload);
    return this.sessionRepository.save(entity);
  }

  async updateByHash(
    conditions: { id: SessionEntity['id']; hash: SessionEntity['hash'] },
    payload: Partial<Pick<SessionEntity, 'user' | 'hash'>>,
  ): Promise<SessionEntity | null> {
    const result = await this.sessionRepository.update(
      { id: Number(conditions.id), hash: conditions.hash },
      payload,
    );

    if (!result.affected) {
      return null;
    }

    return this.sessionRepository.findOne({
      where: { id: Number(conditions.id) },
    });
  }

  async deleteById(id: SessionEntity['id']): Promise<void> {
    await this.sessionRepository.softDelete({
      id: Number(id),
    });
  }

  async deleteByUserId(conditions: {
    userId: UserEntity['id'];
  }): Promise<void> {
    await this.sessionRepository.softDelete({
      user: {
        id: Number(conditions.userId),
      },
    });
  }

  async deleteByUserIdWithExclude(conditions: {
    userId: UserEntity['id'];
    excludeSessionId: SessionEntity['id'];
  }): Promise<void> {
    await this.sessionRepository.softDelete({
      user: {
        id: Number(conditions.userId),
      },
      id: Not(Number(conditions.excludeSessionId)),
    });
  }
}
