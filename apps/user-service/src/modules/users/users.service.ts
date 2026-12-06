import {
  HttpStatus,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, In, IsNull, Not, Repository } from 'typeorm';
import bcrypt from 'bcryptjs';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { FilterUserDto, SortUserDto } from './dto/query-user.dto';
import { UserEntity } from './entities/user.entity';
import { FileEntity } from '../files/entities/file.entity';
import { RoleEntity } from '../roles/entities/role.entity';
import { StatusEntity } from '../statuses/entities/status.entity';
import { FilesService } from '../files/files.service';
import { AuthProvidersEnum } from '../auth/auth-providers.enum';
import { RoleEnum } from '../roles/roles.enum';
import { StatusEnum } from '../statuses/statuses.enum';
import { NullableType } from '../../utils/types/nullable.type';
import { IPaginationOptions } from '../../utils/types/pagination-options';

type MailRateLimits = {
  cooldownSeconds: number;
  maxRequests: number;
  windowSeconds: number;
};

type MailSlotResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/** Cột lưu bộ đếm chống spam cho từng loại mail; tên cột là hằng số nội bộ, không lấy từ input. */
type MailRateColumns = {
  countProperty: 'passwordResetRequestCount' | 'otpResendCount';
  windowProperty: 'passwordResetWindowStartedAt' | 'otpResendWindowStartedAt';
  lastSentProperty: 'passwordResetLastSentAt' | 'otpLastSentAt';
  countColumn: string;
  windowColumn: string;
  lastSentColumn: string;
};

const PASSWORD_RESET_MAIL_COLUMNS: MailRateColumns = {
  countProperty: 'passwordResetRequestCount',
  windowProperty: 'passwordResetWindowStartedAt',
  lastSentProperty: 'passwordResetLastSentAt',
  countColumn: 'password_reset_request_count',
  windowColumn: 'password_reset_window_started_at',
  lastSentColumn: 'password_reset_last_sent_at',
};

const OTP_RESEND_MAIL_COLUMNS: MailRateColumns = {
  countProperty: 'otpResendCount',
  windowProperty: 'otpResendWindowStartedAt',
  lastSentProperty: 'otpLastSentAt',
  countColumn: 'otp_resend_count',
  windowColumn: 'otp_resend_window_started_at',
  lastSentColumn: 'otp_last_sent_at',
};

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
      otpLastSentAt: createUserDto.otpLastSentAt,
      referredByCode: createUserDto.referredByCode ?? null,
      avatarUrl: createUserDto.avatarUrl ?? null,
    });

    return this.usersRepository.save(entity);
  }

  findManyWithPagination({
    filterOptions,
    sortOptions,
    paginationOptions,
  }: {
    filterOptions?: FilterUserDto | null;
    sortOptions?: SortUserDto[] | null;
    paginationOptions: IPaginationOptions;
  }): Promise<UserEntity[]> {
    const where: FindOptionsWhere<UserEntity> = {};
    if (filterOptions?.roles?.length) {
      where.role = filterOptions.roles.map((role) => ({
        id: Number(role.id),
      }));
    }

    return this.usersRepository.find({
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
    if (updateUserDto.otpFailedAttempts !== undefined) {
      entity.otpFailedAttempts = updateUserDto.otpFailedAttempts;
    }
    if (updateUserDto.otpLockedUntil !== undefined) {
      entity.otpLockedUntil = updateUserDto.otpLockedUntil;
    }
    if (updateUserDto.avatarUrl !== undefined) {
      entity.avatarUrl = updateUserDto.avatarUrl;
    }
    if (updateUserDto.isOnboarded !== undefined) {
      entity.isOnboarded = updateUserDto.isOnboarded;
    }

    return this.usersRepository.save(entity);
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

  /**
   * Ghi nhận một lần nhập sai OTP bằng một câu UPDATE nguyên tử, để các request sai song song
   * không thể đếm hụt. Khi chạm `maxAttempts`: khóa `lockSeconds` giây và đặt lại bộ đếm về 0,
   * để hết khóa người dùng có lại đủ lượt. Trả `null` nếu tài khoản đang bị khóa sẵn.
   */
  async registerOtpFailure(
    id: UserEntity['id'],
    maxAttempts: number,
    lockSeconds: number,
  ): Promise<{ failedAttempts: number; lockedUntil: Date | null } | null> {
    const max = Math.max(1, Math.trunc(maxAttempts));
    const lockSecs = Math.max(1, Math.trunc(lockSeconds));
    const reachesLimit = `otp_failed_attempts + 1 >= ${max}`;

    const result = await this.usersRepository
      .createQueryBuilder()
      .update(UserEntity)
      .set({
        otpFailedAttempts: () =>
          `CASE WHEN ${reachesLimit} THEN 0 ELSE otp_failed_attempts + 1 END`,
        otpLockedUntil: () =>
          `CASE WHEN ${reachesLimit} THEN now() + interval '${lockSecs} seconds' ELSE otp_locked_until END`,
      })
      .where('id = :id', { id: Number(id) })
      .andWhere('(otp_locked_until IS NULL OR otp_locked_until <= now())')
      .returning(
        'otp_failed_attempts AS "failedAttempts", otp_locked_until AS "lockedUntil"',
      )
      .execute();

    const rows: unknown = result.raw;
    if (!Array.isArray(rows) || rows.length === 0) {
      return null;
    }
    const row = rows[0] as { failedAttempts: number; lockedUntil: Date | null };
    return {
      failedAttempts: Number(row.failedAttempts),
      lockedUntil: row.lockedUntil ? new Date(row.lockedUntil) : null,
    };
  }

  /**
   * Giữ một lượt gửi mail đặt lại mật khẩu (xem `reserveMailSlot`).
   */
  reservePasswordResetSlot(
    id: UserEntity['id'],
    limits: MailRateLimits,
  ): Promise<MailSlotResult> {
    return this.reserveMailSlot(id, PASSWORD_RESET_MAIL_COLUMNS, limits);
  }

  /**
   * Giữ một lượt gửi lại mail OTP (xem `reserveMailSlot`).
   */
  reserveOtpResendSlot(
    id: UserEntity['id'],
    limits: MailRateLimits,
  ): Promise<MailSlotResult> {
    return this.reserveMailSlot(id, OTP_RESEND_MAIL_COLUMNS, limits);
  }

  /**
   * Giữ một lượt gửi mail bằng một câu UPDATE nguyên tử: chỉ thành công khi đã qua
   * `cooldownSeconds` kể từ lần gửi trước và chưa dùng hết `maxRequests` lượt trong cửa sổ
   * `windowSeconds`, nên các request song song không thể cùng lọt qua giới hạn.
   * Trả `{ allowed: false, retryAfterSeconds }` khi bị chặn.
   */
  private async reserveMailSlot(
    id: UserEntity['id'],
    columns: MailRateColumns,
    limits: MailRateLimits,
  ): Promise<MailSlotResult> {
    const cooldown = Math.max(1, Math.trunc(limits.cooldownSeconds));
    const max = Math.max(1, Math.trunc(limits.maxRequests));
    const windowSecs = Math.max(1, Math.trunc(limits.windowSeconds));
    const { countColumn, windowColumn, lastSentColumn } = columns;
    const windowExpired = `(${windowColumn} IS NULL OR ${windowColumn} <= now() - interval '${windowSecs} seconds')`;

    const result = await this.usersRepository
      .createQueryBuilder()
      .update(UserEntity)
      .set({
        [columns.countProperty]: () =>
          `CASE WHEN ${windowExpired} THEN 1 ELSE ${countColumn} + 1 END`,
        [columns.windowProperty]: () =>
          `CASE WHEN ${windowExpired} THEN now() ELSE ${windowColumn} END`,
        [columns.lastSentProperty]: () => 'now()',
      })
      .where('id = :id', { id: Number(id) })
      .andWhere(
        `(${lastSentColumn} IS NULL OR ${lastSentColumn} <= now() - interval '${cooldown} seconds')`,
      )
      .andWhere(`(${windowExpired} OR ${countColumn} < ${max})`)
      .returning('id')
      .execute();

    const rows: unknown = result.raw;
    if (Array.isArray(rows) && rows.length > 0) {
      return { allowed: true };
    }

    const state = await this.usersRepository.findOne({
      where: { id: Number(id) },
      select: {
        id: true,
        [columns.countProperty]: true,
        [columns.windowProperty]: true,
        [columns.lastSentProperty]: true,
      },
    });
    const count = state ? Number(state[columns.countProperty] ?? 0) : 0;
    const windowStartedAt = state?.[columns.windowProperty] ?? null;
    const lastSentAt = state?.[columns.lastSentProperty] ?? null;

    const now = Date.now();
    let waitMs = cooldown * 1000;
    if (lastSentAt) {
      waitMs = new Date(lastSentAt).getTime() + cooldown * 1000 - now;
    }
    if (windowStartedAt && count >= max) {
      const windowEndsIn =
        new Date(windowStartedAt).getTime() + windowSecs * 1000 - now;
      waitMs = Math.max(waitMs, windowEndsIn);
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    };
  }

  async remove(id: UserEntity['id']): Promise<void> {
    await this.usersRepository.softDelete(Number(id));
  }
}
