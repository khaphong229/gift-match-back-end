import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import bcrypt from 'bcryptjs';
import { RoleEntity } from '../../modules/roles/entities/role.entity';
import { RoleEnum } from '../../modules/roles/roles.enum';
import { StatusEntity } from '../../modules/statuses/entities/status.entity';
import { StatusEnum } from '../../modules/statuses/statuses.enum';
import { UserEntity } from '../../modules/users/entities/user.entity';

@Injectable()
export class InitialSeedService {
  constructor(
    @InjectRepository(RoleEntity)
    private readonly roleRepository: Repository<RoleEntity>,
    @InjectRepository(StatusEntity)
    private readonly statusRepository: Repository<StatusEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
  ) {}

  async run(): Promise<void> {
    // 1. Seed Roles
    const roleCount = await this.roleRepository.count();
    if (!roleCount) {
      await this.roleRepository.save([
        this.roleRepository.create({ id: RoleEnum.admin, name: 'Admin' }),
        this.roleRepository.create({ id: RoleEnum.user, name: 'User' }),
      ]);
    }

    // 2. Seed Statuses
    const statusCount = await this.statusRepository.count();
    if (!statusCount) {
      await this.statusRepository.save([
        this.statusRepository.create({ id: StatusEnum.active, name: 'Active' }),
        this.statusRepository.create({
          id: StatusEnum.inactive,
          name: 'Inactive',
        }),
      ]);
    }

    // 3. Seed Default Admin & User
    const adminCount = await this.userRepository.count({
      where: { role: { id: RoleEnum.admin } },
    });
    if (!adminCount) {
      const salt = await bcrypt.genSalt();
      const password = await bcrypt.hash('secret', salt);

      await this.userRepository.save(
        this.userRepository.create({
          firstName: 'Super',
          lastName: 'Admin',
          fullName: 'Super Admin',
          email: 'admin@example.com',
          password,
          role: { id: RoleEnum.admin } as RoleEntity,
          status: { id: StatusEnum.active } as StatusEntity,
        }),
      );
    }

    const userCount = await this.userRepository.count({
      where: { role: { id: RoleEnum.user } },
    });
    if (!userCount) {
      const salt = await bcrypt.genSalt();
      const password = await bcrypt.hash('secret', salt);

      await this.userRepository.save(
        this.userRepository.create({
          firstName: 'John',
          lastName: 'Doe',
          fullName: 'John Doe',
          email: 'john.doe@example.com',
          password,
          role: { id: RoleEnum.user } as RoleEntity,
          status: { id: StatusEnum.active } as StatusEntity,
        }),
      );
    }
  }
}
