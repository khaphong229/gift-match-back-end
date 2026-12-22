import {
  HttpStatus,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  FindOptionsWhere,
  In,
  IsNull,
  MoreThan,
  Not,
  Repository,
} from 'typeorm';
import bcrypt from 'bcryptjs';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { FilterUserDto, SortUserDto } from './dto/query-user.dto';
import { UserEntity } from './entities/user.entity';
import { FileEntity } from '../files/entities/file.entity';
import { RoleEntity } from '../roles/entities/role.entity';
import { StatusEntity } from '../statuses/entities/status.entity';
import { FilesService } from '../files/files.service';
import { SessionEntity } from '../session/entities/session.entity';
import { AuthProvidersEnum } from '../auth/auth-providers.enum';
import { RoleEnum } from '../roles/roles.enum';
import { StatusEnum } from '../statuses/statuses.enum';
import { NullableType } from '../../utils/types/nullable.type';
import { IPaginationOptions } from '../../utils/types/pagination-options';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
    private readonly filesService: FilesService,
  ) {}

  async create(createUserDto: CreateUserDto): Promise<UserEntity> {
    let password: string | undefined = undefined;

    if (createUserDto.password) {
      const salt = await bcrypt.genSalt();
      password = await bcrypt.hash(createUserDto.password, salt);
    }

    let email: string | null = null;

    if (createUserDto.email) {
      const existingUser = await this.findByEmail(createUserDto.email);
      if (existingUser) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            email: 'Email đã tồn tại',
          },
        });
      }
      email = createUserDto.email;
    }

    let photo: FileEntity | null | undefined = undefined;

    if (createUserDto.photo?.id) {
      const fileObject = await this.filesService.findById(
        createUserDto.photo.id,
      );
      if (!fileObject) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            photo: 'imageNotExists',
          },
        });
      }
      photo = fileObject;
    } else if (createUserDto.photo === null) {
      photo = null;
    }

    let role: RoleEntity | undefined = undefined;

    if (createUserDto.role?.id) {
      const roleValid = Object.values(RoleEnum)
        .map(String)
        .includes(String(createUserDto.role.id));
      if (!roleValid) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            role: 'roleNotExists',
          },
        });
      }

      role = { id: Number(createUserDto.role.id) } as RoleEntity;
    }

    let status: StatusEntity | undefined = undefined;

    if (createUserDto.status?.id) {
      const statusValid = Object.values(StatusEnum)
        .map(String)
        .includes(String(createUserDto.status.id));
      if (!statusValid) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            status: 'statusNotExists',
          },
        });
      }

      status = { id: Number(createUserDto.status.id) } as StatusEntity;
    }

    const fullName =
      createUserDto.fullName ??
      ([createUserDto.firstName, createUserDto.lastName]
        .filter(Boolean)
        .join(' ') ||
        null);

    const resolvedAvatarUrl =
      createUserDto.avatarUrl !== undefined
        ? createUserDto.avatarUrl
        : photo
          ? this.filesService.resolvePublicUrl(photo)
          : null;

    const entity = this.usersRepository.create({
      firstName: createUserDto.firstName,
      lastName: createUserDto.lastName,
      fullName,
      email,
      password,
      photo,
      role,
      status,
      provider: createUserDto.provider ?? AuthProvidersEnum.email,
      socialId: createUserDto.socialId,
      phone: createUserDto.phone,
      birthDate: createUserDto.birthDate,
      gender: createUserDto.gender,
      otpCode: createUserDto.otpCode,
      otpExpiresAt: createUserDto.otpExpiresAt,
      referredByCode: createUserDto.referredByCode ?? null,
      avatarUrl: resolvedAvatarUrl,
    });

    return this.usersRepository.save(entity);
  }

  async findManyWithPagination({
    filterOptions,
    sortOptions,
    paginationOptions,
  }: {
    filterOptions?: FilterUserDto | null;
    sortOptions?: SortUserDto[] | null;
    paginationOptions: IPaginationOptions;
  }): Promise<{ data: UserEntity[]; totalItems: number }> {
    const where: FindOptionsWhere<UserEntity> = {};
    if (filterOptions?.roles?.length) {
      where.role = filterOptions.roles.map((role) => ({
        id: Number(role.id),
      }));
    }

    const [data, totalItems] = await this.usersRepository.findAndCount({
      skip: (paginationOptions.page - 1) * paginationOptions.limit,
      take: paginationOptions.limit,
      where,
      order: sortOptions?.reduce(
        (accumulator, sort) => ({
          ...accumulator,
          [sort.orderBy]: sort.order,
        }),
        {},
      ),
    });

    return { data, totalItems };
  }

  /**
   * Danh sách người dùng có email (chỉ id + email) theo trang, sắp theo id tăng dần —
   * phục vụ reminder-service gửi thông báo hàng loạt (nhắc điểm danh, ngày lễ).
   */
  async findNotificationTargets(page: number, limit: number) {
    const rows = await this.usersRepository.find({
      select: { id: true, email: true },
      where: { email: Not(IsNull()) },
      order: { id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit + 1,
    });
    return {
      items: rows.slice(0, limit).map((u) => ({ id: u.id, email: u.email })),
      hasNextPage: rows.length > limit,
    };
  }

  findById(id: UserEntity['id']): Promise<NullableType<UserEntity>> {
    return this.usersRepository.findOne({
      where: { id: Number(id) },
    });
  }

  findByIds(ids: UserEntity['id'][]): Promise<UserEntity[]> {
    return this.usersRepository.find({
      where: { id: In(ids.map(Number)) },
    });
  }

  findByEmail(email: UserEntity['email']): Promise<NullableType<UserEntity>> {
    if (!email) return Promise.resolve(null);
    return this.usersRepository.findOne({
      where: { email },
    });
  }

  async savePasswordResetOtp(
    id: number,
    digest: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.usersRepository.update(
      { id, provider: AuthProvidersEnum.email, deletedAt: IsNull() },
      { resetOtpDigest: digest, resetOtpExpiresAt: expiresAt },
    );
  }

  /** So khớp và xóa trong cùng một UPDATE để hai request không đổi được cùng một OTP. */
  async consumePasswordResetOtp(id: number, digest: string): Promise<boolean> {
    const result = await this.usersRepository.update(
      {
        id,
        provider: AuthProvidersEnum.email,
        deletedAt: IsNull(),
        resetOtpDigest: digest,
        resetOtpExpiresAt: MoreThan(new Date()),
      },
      { resetOtpDigest: null, resetOtpExpiresAt: null },
    );
    return result.affected === 1;
  }

  /** Chỉ một yêu cầu được đổi mật khẩu và thu hồi phiên với cùng mật khẩu cũ. */
  async replaceForgottenPassword(
    user: UserEntity,
    password: string,
  ): Promise<boolean> {
    const passwordHash = await bcrypt.hash(password, 10);
    return this.usersRepository.manager.transaction(async (manager) => {
      const result = await manager.update(
        UserEntity,
        {
          id: user.id,
          email: user.email ?? IsNull(),
          password: user.password ?? IsNull(),
          provider: AuthProvidersEnum.email,
          deletedAt: IsNull(),
        },
        {
          password: passwordHash,
          resetOtpDigest: null,
          resetOtpExpiresAt: null,
        },
      );
      if (result.affected !== 1) return false;
      await manager.softDelete(SessionEntity, { user: { id: user.id } });
      return true;
    });
  }

  findBySocialIdAndProvider({
    socialId,
    provider,
  }: {
    socialId: UserEntity['socialId'];
    provider: UserEntity['provider'];
  }): Promise<NullableType<UserEntity>> {
    if (!socialId || !provider) return Promise.resolve(null);
    return this.usersRepository.findOne({
      where: { socialId, provider },
    });
  }

  async update(
    id: UserEntity['id'],
    updateUserDto: UpdateUserDto,
  ): Promise<UserEntity | null> {
    const entity = await this.findById(id);

    if (!entity) {
      return null;
    }

    if (updateUserDto.password) {
      if (entity.password !== updateUserDto.password) {
        const salt = await bcrypt.genSalt();
        entity.password = await bcrypt.hash(updateUserDto.password, salt);
      }
    }

    if (updateUserDto.email) {
      const existingUser = await this.findByEmail(updateUserDto.email);

      if (existingUser && existingUser.id !== Number(id)) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            email: 'emailAlreadyExists',
          },
        });
      }

      entity.email = updateUserDto.email;
    } else if (updateUserDto.email === null) {
      entity.email = null;
    }

    let uploadedPhotoUrl: string | undefined;
    if (updateUserDto.photo?.id) {
      const fileObject = await this.filesService.findById(
        updateUserDto.photo.id,
      );
      if (!fileObject) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            photo: 'imageNotExists',
          },
        });
      }
      entity.photo = fileObject;
      uploadedPhotoUrl = this.filesService.resolvePublicUrl(fileObject);
    } else if (updateUserDto.photo === null) {
      entity.photo = null;
    }

    if (updateUserDto.role?.id) {
      const roleValid = Object.values(RoleEnum)
        .map(String)
        .includes(String(updateUserDto.role.id));
      if (!roleValid) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            role: 'roleNotExists',
          },
        });
      }

      entity.role = { id: Number(updateUserDto.role.id) } as RoleEntity;
    }

    if (updateUserDto.status?.id) {
      const statusValid = Object.values(StatusEnum)
        .map(String)
        .includes(String(updateUserDto.status.id));
      if (!statusValid) {
        throw new UnprocessableEntityException({
          status: HttpStatus.UNPROCESSABLE_ENTITY,
          errors: {
            status: 'statusNotExists',
          },
        });
      }

      entity.status = { id: Number(updateUserDto.status.id) } as StatusEntity;
    }

    if (updateUserDto.firstName !== undefined) {
      entity.firstName = updateUserDto.firstName;
    }
    if (updateUserDto.lastName !== undefined) {
      entity.lastName = updateUserDto.lastName;
    }
    if (updateUserDto.fullName !== undefined) {
      entity.fullName = updateUserDto.fullName;
    } else if (
      updateUserDto.firstName !== undefined ||
      updateUserDto.lastName !== undefined
    ) {
      const first =
        updateUserDto.firstName !== undefined
          ? updateUserDto.firstName
          : entity.firstName;
      const last =
        updateUserDto.lastName !== undefined
          ? updateUserDto.lastName
          : entity.lastName;
      entity.fullName = [first, last].filter(Boolean).join(' ') || null;
    }
    if (updateUserDto.provider !== undefined) {
      entity.provider = updateUserDto.provider;
    }
    if (updateUserDto.socialId !== undefined) {
      entity.socialId = updateUserDto.socialId;
    }
    if (updateUserDto.phone !== undefined) {
      entity.phone = updateUserDto.phone;
    }
    if (updateUserDto.birthDate !== undefined) {
      entity.birthDate = updateUserDto.birthDate;
    }
    if (updateUserDto.gender !== undefined) {
      entity.gender = updateUserDto.gender;
    }
    if (updateUserDto.otpCode !== undefined) {
      entity.otpCode = updateUserDto.otpCode;
    }
    if (updateUserDto.otpExpiresAt !== undefined) {
      entity.otpExpiresAt = updateUserDto.otpExpiresAt;
    }
    if (updateUserDto.avatarUrl !== undefined) {
      entity.avatarUrl = updateUserDto.avatarUrl;
      if (
        updateUserDto.avatarUrl === null &&
        updateUserDto.photo === undefined
      ) {
        entity.photo = null;
      }
    } else if (uploadedPhotoUrl !== undefined) {
      entity.avatarUrl = uploadedPhotoUrl;
    }
    if (updateUserDto.isOnboarded !== undefined) {
      entity.isOnboarded = updateUserDto.isOnboarded;
    }

    if (Number(entity.status?.id) !== Number(StatusEnum.inactive)) {
      return this.usersRepository.save(entity);
    }

    // Khóa tài khoản thì thu hồi mọi phiên, để refresh token trên các thiết bị đang đăng nhập hết hiệu lực.
    return this.usersRepository.manager.transaction(async (manager) => {
      const saved = await manager.save(entity);
      await manager.softDelete(SessionEntity, { user: { id: saved.id } });
      return saved;
    });
  }

  async setReferredByCodeIfEmpty(
    id: UserEntity['id'],
    referralCode: string,
  ): Promise<boolean> {
    const normalizedId = Number(id);
    const cleaned = referralCode.trim().toUpperCase();
    if (!Number.isInteger(normalizedId) || normalizedId <= 0 || !cleaned) {
      return false;
    }
    const result = await this.usersRepository.update(
      { id: normalizedId, referredByCode: IsNull() },
      { referredByCode: cleaned },
    );
    return (result.affected ?? 0) > 0;
  }

  async updateSubscriptionTier(
    id: UserEntity['id'],
    tier: 'FREE' | 'PLUS' | 'PRO',
    maxRecipientsQuota: number,
  ): Promise<void> {
    const normalizedId = Number(id);
    if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
      return;
    }
    const normalizedQuota = Math.max(1, Math.trunc(maxRecipientsQuota));
    await this.usersRepository.update(
      { id: normalizedId },
      {
        subscriptionTier: tier,
        maxRecipientsQuota: normalizedQuota,
      },
    );
  }

  async updateDefaultFreeQuota(maxRecipientsQuota: number): Promise<void> {
    const normalizedQuota = Math.max(1, Math.trunc(maxRecipientsQuota));
    await this.usersRepository.update(
      { subscriptionTier: 'FREE' },
      { maxRecipientsQuota: normalizedQuota },
    );
  }

  async remove(id: UserEntity['id']): Promise<void> {
    await this.usersRepository.softDelete(Number(id));
  }

  /**
   * Xóa vĩnh viễn người dùng khỏi DB (dùng cho Admin).
   * Session bị xóa trước vì FK `session.userId` là `NO ACTION`;
   * recipient, wishlist... tự xóa theo `ON DELETE CASCADE`.
   */
  async hardRemove(id: UserEntity['id']): Promise<void> {
    const userId = Number(id);
    await this.usersRepository.manager.transaction(async (manager) => {
      // Dùng quan hệ của entity để TypeORM tự map đúng tên cột (user_id).
      await manager.delete(SessionEntity, { user: { id: userId } });
      await manager.delete(UserEntity, { id: userId });
    });
  }
}
