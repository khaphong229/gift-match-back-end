import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { ResilientHttpService, getServiceUrl } from '@app/common';
import { UserEntity } from '../users/entities/user.entity';
import { CreateRecipientDto } from './dto/create-recipient.dto';
import {
  CreateRecipientResponseDto,
  DeleteRecipientResponseDto,
  RecipientResponseDto,
  RecipientRewardSyncStatus,
} from './dto/recipient-response.dto';
import { UpdateRecipientDto } from './dto/update-recipient.dto';
import { RecipientEntity } from './entities/recipient.entity';
import { RecipientTagEntity } from './entities/recipient-tag.entity';
import {
  RECIPIENT_COMPLETION_REWARD_THRESHOLD,
  calculateRecipientCompleteness,
  emptyToNull,
  findConflictingTagSlugs,
  getRecipientTagSlugs,
  normalizeFavoriteBrands,
  normalizeSizes,
  normalizeTagSlugs,
  slugToTagLabel,
  tagLabelKey,
  toRecipientResponse,
} from './recipient-profile.helpers';

type RewardCandidate = Pick<
  RecipientEntity,
  'id' | 'userId' | 'completenessScore' | 'isCompletionRewarded'
>;

@Injectable()
export class RecipientsService {
  private readonly logger = new Logger(RecipientsService.name);

  constructor(
    @InjectRepository(RecipientEntity)
    private readonly recipientRepository: Repository<RecipientEntity>,
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly dataSource: DataSource,
    private readonly resilientHttp: ResilientHttpService,
  ) {}

  async listByUser(ownerId: number): Promise<RecipientResponseDto[]> {
    const recipients = await this.recipientRepository.find({
      where: { userId: ownerId },
      relations: { tags: true, giftHistory: true },
      order: { createdAt: 'ASC', id: 'ASC' },
    });
    return recipients.map(toRecipientResponse);
  }

  async findOne(ownerId: number, id: number): Promise<RecipientResponseDto> {
    return toRecipientResponse(await this.findOwnedEntityOrFail(ownerId, id));
  }

  /** Tra cứu nội bộ không dùng ownerId, phục vụ reconciliation của reminder-service. */
  async findNameById(id: number): Promise<{ id: number; name: string } | null> {
    const recipient = await this.recipientRepository.findOne({
      where: { id },
      select: { id: true, name: true },
    });
    return recipient ? { id: recipient.id, name: recipient.name } : null;
  }

  async create(
    ownerId: number,
    dto: CreateRecipientDto,
  ): Promise<CreateRecipientResponseDto> {
    const budgetMin = dto.budgetMin ?? null;
    const budgetMax = dto.budgetMax ?? null;
    this.assertBudgetRange(budgetMin, budgetMax);

    const interestSlugs = normalizeTagSlugs(dto.interestSlugs);
    const avoidSlugs = normalizeTagSlugs(dto.avoidSlugs);
    this.assertNoConflictingTags(interestSlugs, avoidSlugs);

    const ageGroup = emptyToNull(dto.ageGroup);
    const completenessScore = calculateRecipientCompleteness({
      ageGroup,
      interestCount: interestSlugs.length,
      budgetMax,
    });

    const recipientId = await this.dataSource.transaction(async (manager) => {
      await this.assertRecipientQuota(manager, ownerId);

      const saved = await manager.save(
        manager.create(RecipientEntity, {
          userId: ownerId,
          name: dto.name,
          relationship: dto.relationship,
          gender: emptyToNull(dto.gender),
          ageGroup,
          birthDate: dto.birthday ?? null,
          isLunarBirthDate: dto.isLunarBirthDate ?? false,
          favoriteBrands: normalizeFavoriteBrands(dto.favoriteBrands),
          sizes: normalizeSizes(dto.sizes),
          budgetMin,
          budgetMax,
          avoidNotes: emptyToNull(dto.avoidNotes),
          personalNotes: emptyToNull(dto.notes),
          completenessScore,
          isCompletionRewarded: false,
        }),
      );
      await this.insertTags(
        manager,
        saved.id,
        interestSlugs,
        avoidSlugs,
        new Map(),
      );
      return saved.id;
    });

    const rewardSyncStatus = await this.syncCompletionReward({
      id: recipientId,
      userId: ownerId,
      completenessScore,
      isCompletionRewarded: false,
    });

    const created = await this.findOwnedEntityOrFail(ownerId, recipientId);
    return { ...toRecipientResponse(created), rewardSyncStatus };
  }

  async update(
    ownerId: number,
    id: number,
    dto: UpdateRecipientDto,
  ): Promise<RecipientResponseDto> {
    const recipient = await this.findOwnedEntityOrFail(ownerId, id);

    const budgetMin =
      dto.budgetMin !== undefined ? dto.budgetMin : recipient.budgetMin;
    const budgetMax =
      dto.budgetMax !== undefined ? dto.budgetMax : recipient.budgetMax;
    this.assertBudgetRange(budgetMin, budgetMax);

    const tagsChanged =
      dto.interestSlugs !== undefined || dto.avoidSlugs !== undefined;
    const interestSlugs =
      dto.interestSlugs !== undefined
        ? normalizeTagSlugs(dto.interestSlugs)
        : getRecipientTagSlugs(recipient, 'INTEREST');
    const avoidSlugs =
      dto.avoidSlugs !== undefined
        ? normalizeTagSlugs(dto.avoidSlugs)
        : getRecipientTagSlugs(recipient, 'AVOID');
    this.assertNoConflictingTags(interestSlugs, avoidSlugs);

    const ageGroup =
      dto.ageGroup !== undefined
        ? emptyToNull(dto.ageGroup)
        : recipient.ageGroup;
    const completenessScore = calculateRecipientCompleteness({
      ageGroup,
      interestCount: interestSlugs.length,
      budgetMax,
    });

    const patch: QueryDeepPartialEntity<RecipientEntity> = {
      ageGroup,
      budgetMin,
      budgetMax,
      completenessScore,
    };
    if (dto.name !== undefined) {
      patch.name = dto.name;
    }
    if (dto.relationship !== undefined) {
      patch.relationship = dto.relationship;
    }
    if (dto.gender !== undefined) {
      patch.gender = emptyToNull(dto.gender);
    }
    if (dto.birthday !== undefined) {
      patch.birthDate = dto.birthday;
    }
    if (dto.isLunarBirthDate !== undefined) {
      patch.isLunarBirthDate = dto.isLunarBirthDate ?? false;
    }
    if (dto.favoriteBrands !== undefined) {
      patch.favoriteBrands = normalizeFavoriteBrands(dto.favoriteBrands);
    }
    if (dto.sizes !== undefined) {
      patch.sizes = normalizeSizes(dto.sizes);
    }
    if (dto.notes !== undefined) {
      patch.personalNotes = emptyToNull(dto.notes);
    }
    if (dto.avoidNotes !== undefined) {
      patch.avoidNotes = emptyToNull(dto.avoidNotes);
    }

    const existingLabels = new Map(
      (recipient.tags ?? []).map((tag) => [
        tagLabelKey(tag.preferenceType, tag.tagSlug),
        tag.tagLabel,
      ]),
    );

    await this.dataSource.transaction(async (manager) => {
      await manager.update(RecipientEntity, { id }, patch);
      if (tagsChanged) {
        await manager.delete(RecipientTagEntity, { recipientId: id });
        await this.insertTags(
          manager,
          id,
          interestSlugs,
          avoidSlugs,
          existingLabels,
        );
      }
    });

    await this.syncCompletionReward({
      id,
      userId: recipient.userId,
      completenessScore,
      isCompletionRewarded: recipient.isCompletionRewarded,
    });

    return toRecipientResponse(await this.findOwnedEntityOrFail(ownerId, id));
  }

  async remove(
    ownerId: number,
    id: number,
  ): Promise<DeleteRecipientResponseDto> {
    const exists = await this.recipientRepository.exists({
      where: { id, userId: ownerId },
    });
    if (!exists) {
      throw this.recipientNotFound(id);
    }
    await this.recipientRepository.softDelete({ id, userId: ownerId });
    const reminderCleanup = await this.cleanupRecipientReminders(id);
    return { deleted: true, id, reminderCleanup };
  }

  /** Xóa sự kiện/lịch nhắc gắn recipientId sau khi recipient đã được xóa mềm. */
  private async cleanupRecipientReminders(
    recipientId: number,
  ): Promise<'REMINDER_CLEANED' | 'REMINDER_CLEANUP_PENDING'> {
    const token = process.env.INTERNAL_SERVICE_TOKEN?.trim();
    try {
      await this.resilientHttp.request({
        serviceName: 'reminder-service',
        url: `${getServiceUrl('reminder-service').replace(/\/+$/, '')}/api/v1/internal/events/recipients/${recipientId}`,
        method: 'DELETE',
        headers: {
          'x-internal-service-name': 'user-service',
          ...(token ? { 'x-internal-service-token': token } : {}),
        },
        timeoutMs: 3000,
        maxRetries: 1,
      });
      return 'REMINDER_CLEANED';
    } catch (error: unknown) {
      this.logger.warn(
        `[Recipient Cleanup] Không xóa được dữ liệu reminder của recipient #${recipientId}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 'REMINDER_CLEANUP_PENDING';
    }
  }

  /**
   * Hồ sơ của người dùng khác được coi như không tồn tại (404 thay vì 403)
   * để không lộ ra mã hồ sơ nào đang có trong hệ thống.
   */
  private async findOwnedEntityOrFail(
    ownerId: number,
    id: number,
  ): Promise<RecipientEntity> {
    const recipient = await this.recipientRepository.findOne({
      where: { id, userId: ownerId },
      relations: { tags: true, giftHistory: true },
    });
    if (!recipient) {
      throw this.recipientNotFound(id);
    }
    return recipient;
  }

  private recipientNotFound(id: number): NotFoundException {
    return new NotFoundException({
      errorCode: 'RECIPIENT_NOT_FOUND',
      message: `Không tìm thấy hồ sơ người nhận #${id}`,
    });
  }

  /**
   * Khóa dòng `user` (FOR UPDATE) trong transaction để 2 request tạo hồ sơ song song
   * của cùng một người dùng không thể cùng vượt qua kiểm tra hạn mức.
   */
  private async assertRecipientQuota(
    manager: EntityManager,
    userId: number,
  ): Promise<void> {
    const owner = await manager
      .getRepository(UserEntity)
      .createQueryBuilder('owner')
      .select([
        'owner.id',
        'owner.subscriptionTier',
        'owner.maxRecipientsQuota',
      ])
      .where('owner.id = :userId', { userId })
      .setLock('pessimistic_write')
      .getOne();

    if (!owner) {
      throw new NotFoundException({
        errorCode: 'USER_NOT_FOUND',
        message: `Không tìm thấy người dùng #${userId}.`,
      });
    }

    const currentCount = await manager.count(RecipientEntity, {
      where: { userId },
    });
    if (currentCount >= owner.maxRecipientsQuota) {
      throw new ForbiddenException({
        errorCode: 'FORBIDDEN_FREE_PLAN_LIMIT',
        message: `Tài khoản gói ${owner.subscriptionTier} chỉ được tạo tối đa ${owner.maxRecipientsQuota} hồ sơ người nhận. Vui lòng nâng cấp gói PLUS hoặc PRO để tạo thêm.`,
        details: {
          currentCount,
          maxAllowed: owner.maxRecipientsQuota,
          subscriptionTier: owner.subscriptionTier,
        },
      });
    }
  }

  private assertBudgetRange(
    budgetMin: number | null,
    budgetMax: number | null,
  ): void {
    if (budgetMin !== null && budgetMax !== null && budgetMin > budgetMax) {
      throw new BadRequestException({
        errorCode: 'INVALID_BUDGET_RANGE',
        message: 'Ngân sách tối thiểu không được lớn hơn ngân sách tối đa.',
      });
    }
  }

  private assertNoConflictingTags(
    interestSlugs: string[],
    avoidSlugs: string[],
  ): void {
    const conflicts = findConflictingTagSlugs(interestSlugs, avoidSlugs);
    if (conflicts.length > 0) {
      throw new BadRequestException({
        errorCode: 'CONFLICTING_RECIPIENT_TAGS',
        message: `Tag không thể vừa là sở thích vừa là điều cần tránh: ${conflicts.join(', ')}.`,
      });
    }
  }

  private async insertTags(
    manager: EntityManager,
    recipientId: number,
    interestSlugs: string[],
    avoidSlugs: string[],
    existingLabels: Map<string, string>,
  ): Promise<void> {
    const rows: RecipientTagEntity[] = [
      ...interestSlugs.map((slug) =>
        manager.create(RecipientTagEntity, {
          recipientId,
          tagSlug: slug,
          preferenceType: 'INTEREST',
          tagLabel:
            existingLabels.get(tagLabelKey('INTEREST', slug)) ??
            slugToTagLabel(slug),
        }),
      ),
      ...avoidSlugs.map((slug) =>
        manager.create(RecipientTagEntity, {
          recipientId,
          tagSlug: slug,
          preferenceType: 'AVOID',
          tagLabel:
            existingLabels.get(tagLabelKey('AVOID', slug)) ??
            slugToTagLabel(slug),
        }),
      ),
    ];
    if (rows.length > 0) {
      await manager.insert(RecipientTagEntity, rows);
    }
  }

  /**
   * Gọi SVC-5 thưởng +50 Coin khi hồ sơ đạt ngưỡng hoàn thiện lần đầu.
   * `idempotencyKey` cố định theo cặp userId + recipientId nên gọi lại nhiều lần vẫn chỉ cộng 1 lần.
   * Nếu billing-service lỗi, hồ sơ vẫn được lưu và cờ `is_completion_rewarded` giữ `false`
   * để lần cập nhật sau thử lại.
   */
  private async syncCompletionReward(
    recipient: RewardCandidate,
  ): Promise<RecipientRewardSyncStatus> {
    if (recipient.isCompletionRewarded) {
      return 'ALREADY_REWARDED';
    }
    if (recipient.completenessScore < RECIPIENT_COMPLETION_REWARD_THRESHOLD) {
      return 'NOT_ELIGIBLE';
    }

    let status: RecipientRewardSyncStatus = 'PENDING_ASYNC_SYNC';
    try {
      await this.resilientHttp.request({
        serviceName: 'billing-service',
        url: `${this.billingBaseUrl()}/api/v1/wallet/events/recipient-completed`,
        method: 'POST',
        headers: this.billingInternalHeaders(),
        body: {
          userId: recipient.userId,
          recipientId: recipient.id,
          idempotencyKey: `recipient-complete-${recipient.userId}-${recipient.id}`,
        },
        timeoutMs: 1500,
        maxRetries: 1,
      });
      await this.recipientRepository.update(
        { id: recipient.id },
        { isCompletionRewarded: true },
      );
      status = 'REWARDED_50_COINS';
    } catch (error: unknown) {
      this.logger.warn(
        `Chưa đồng bộ được thưởng hoàn thiện hồ sơ #${recipient.id} sang billing-service: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    await this.notifyBillingReferralQualifiedAction(
      recipient.userId,
      recipient.id,
    );
    return status;
  }

  private async notifyBillingReferralQualifiedAction(
    userId: number,
    recipientId: number,
  ): Promise<void> {
    const headers = this.billingInternalHeaders();
    if (!headers) {
      return;
    }

    let referredByCode: string | undefined;
    try {
      const user = await this.userRepository.findOne({
        where: { id: userId },
        select: { id: true, referredByCode: true },
        loadEagerRelations: false,
      });
      const cleaned = user?.referredByCode?.trim().toUpperCase();
      if (cleaned) {
        referredByCode = cleaned;
      }
    } catch {
      referredByCode = undefined;
    }

    try {
      await this.resilientHttp.request({
        serviceName: 'billing-service',
        url: `${this.billingBaseUrl()}/api/v1/internal/referrals/eligible-event`,
        method: 'POST',
        headers,
        body: {
          eventId: `recipient-qualified:${userId}:${recipientId}`,
          referredUserId: userId,
          ...(referredByCode ? { referralCode: referredByCode } : {}),
          stage: 'FIRST_QUALIFIED_ACTION',
          occurredAt: new Date().toISOString(),
        },
        timeoutMs: 2000,
        maxRetries: 0,
      });
    } catch {
      // Bỏ qua an toàn khi người dùng không có bản ghi áp mã giới thiệu (404) hoặc billing tạm bận
    }
  }

  private billingBaseUrl(): string {
    return getServiceUrl('billing-service').replace(/\/+$/, '');
  }

  private billingInternalHeaders(): Record<string, string> | undefined {
    const token = process.env.BILLING_INTERNAL_SERVICE_TOKEN?.trim();
    if (!token) {
      return undefined;
    }
    return {
      'x-internal-service-name': 'user-service',
      'x-internal-service-token': token,
    };
  }
}
