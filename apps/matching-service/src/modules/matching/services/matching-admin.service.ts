import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AdminMatchingQueryDto } from '../dto/admin-matching-query.dto';
import { MatchingRuleConfigEntity } from '../entities/matching-rule-config.entity';
import { MatchingSessionEntity } from '../entities/matching-session.entity';

export interface MatchingStatsResponse {
  totalSessions: number;
  completedSessions: number;
  failedCompensatedSessions: number;
  pendingSessions: number;
  successRatePercentage: number;
  occasionBreakdown: Array<{ occasionSlug: string; count: number }>;
  relationshipBreakdown: Array<{ relationship: string; count: number }>;
  averageBudget: {
    avgBudgetMin: number;
    avgBudgetMax: number;
  };
}

@Injectable()
export class MatchingAdminService {
  constructor(
    @InjectRepository(MatchingSessionEntity)
    private readonly sessionRepo: Repository<MatchingSessionEntity>,
    @InjectRepository(MatchingRuleConfigEntity)
    private readonly ruleRepo?: Repository<MatchingRuleConfigEntity>,
  ) {}

  /**
   * ADM05: Admin xem danh sách cấu hình trọng số thuật toán matching
   */
  async getRules(): Promise<MatchingRuleConfigEntity[]> {
    if (!this.ruleRepo) return [];
    return this.ruleRepo.find({ order: { tierLevel: 'ASC', id: 'ASC' } });
  }

  /**
   * ADM05: Admin cập nhật trọng số hoặc bật/tắt luật matching
   */
  async updateRule(
    id: number,
    data: { scoreDelta?: number; maxCap?: number | null; isActive?: boolean },
  ): Promise<MatchingRuleConfigEntity> {
    if (!this.ruleRepo) {
      throw new NotFoundException('Rule repository not initialized');
    }
    const rule = await this.ruleRepo.findOne({ where: { id } });
    if (!rule) {
      throw new NotFoundException(
        `Matching rule config with ID ${id} not found`,
      );
    }
    if (data.scoreDelta !== undefined) {
      rule.scoreDelta = data.scoreDelta;
    }
    if (data.maxCap !== undefined) {
      rule.maxCap = data.maxCap;
    }
    if (data.isActive !== undefined) {
      rule.isActive = data.isActive;
    }
    return this.ruleRepo.save(rule);
  }

  /**
   * ADM05: Thống kê số lượng & hiệu năng các phiên gợi ý quà
   */
  async getStats(): Promise<MatchingStatsResponse> {
    const totalSessions = await this.sessionRepo.count();
    const completedSessions = await this.sessionRepo.count({
      where: { status: 'COMPLETED' },
    });
    const failedCompensatedSessions = await this.sessionRepo.count({
      where: { status: 'FAILED_COMPENSATED' },
    });
    const pendingSessions = await this.sessionRepo.count({
      where: { status: 'PENDING' },
    });

    const successRatePercentage =
      totalSessions > 0
        ? Number(((completedSessions / totalSessions) * 100).toFixed(1))
        : 0;

    // Thống kê phân bố theo dịp tặng
    const rawOccasions: Array<{ occasion_slug: string | null; count: string }> =
      await this.sessionRepo
        .createQueryBuilder('session')
        .select('session.occasionSlug', 'occasion_slug')
        .addSelect('COUNT(*)', 'count')
        .groupBy('session.occasionSlug')
        .orderBy('count', 'DESC')
        .getRawMany();

    const occasionCounts = new Map<string, number>();
    for (const o of rawOccasions) {
      const slug = o.occasion_slug?.trim().toLowerCase() || 'other';
      const count = parseInt(o.count, 10) || 0;
      occasionCounts.set(slug, (occasionCounts.get(slug) ?? 0) + count);
    }
    const occasionBreakdown = Array.from(occasionCounts.entries())
      .map(([occasionSlug, count]) => ({ occasionSlug, count }))
      .sort((a, b) => b.count - a.count);

    // Thống kê phân bố theo đối tượng nhận quà
    const rawRelationships: Array<{
      relationship: string | null;
      count: string;
    }> = await this.sessionRepo
      .createQueryBuilder('session')
      .select('session.relationship', 'relationship')
      .addSelect('COUNT(*)', 'count')
      .groupBy('session.relationship')
      .orderBy('count', 'DESC')
      .getRawMany();

    const relationshipCounts = new Map<string, number>();
    for (const r of rawRelationships) {
      const relationship = r.relationship?.trim().toUpperCase() || 'OTHER';
      const count = parseInt(r.count, 10) || 0;
      relationshipCounts.set(
        relationship,
        (relationshipCounts.get(relationship) ?? 0) + count,
      );
    }
    const relationshipBreakdown = Array.from(relationshipCounts.entries())
      .map(([relationship, count]) => ({ relationship, count }))
      .sort((a, b) => b.count - a.count);

    // Thống kê mức ngân sách trung bình
    const rawBudget = await this.sessionRepo
      .createQueryBuilder('session')
      .select('AVG(session.budgetMin)', 'avg_min')
      .addSelect('AVG(session.budgetMax)', 'avg_max')
      .getRawOne<{ avg_min: string | null; avg_max: string | null }>();

    return {
      totalSessions,
      completedSessions,
      failedCompensatedSessions,
      pendingSessions,
      successRatePercentage,
      occasionBreakdown,
      relationshipBreakdown,
      averageBudget: {
        avgBudgetMin: Math.round(Number(rawBudget?.avg_min ?? 0)),
        avgBudgetMax: Math.round(Number(rawBudget?.avg_max ?? 0)),
      },
    };
  }

  /**
   * ADM05: Admin xem danh sách phiên gợi ý (hỗ trợ lọc theo ngày, trạng thái, user)
   */
  async listAdminSessions(query: AdminMatchingQueryDto): Promise<{
    items: MatchingSessionEntity[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const qb = this.sessionRepo
      .createQueryBuilder('session')
      .leftJoinAndSelect('session.recommendations', 'recommendations')
      .orderBy('session.createdAt', 'DESC')
      .skip(skip)
      .take(limit);

    if (query.userId) {
      qb.andWhere('session.userId = :userId', { userId: query.userId });
    }
    if (query.status) {
      qb.andWhere('session.status = :status', { status: query.status });
    }
    if (query.fromDate) {
      qb.andWhere('session.createdAt >= :fromDate', {
        fromDate: query.fromDate,
      });
    }
    if (query.toDate) {
      qb.andWhere('session.createdAt <= :toDate', { toDate: query.toDate });
    }

    const [items, total] = await qb.getManyAndCount();
    return { items, total, page, limit };
  }

  /**
   * ADM05: Admin xóa phiên gợi ý quà
   */
  async deleteAdminSession(
    id: string,
  ): Promise<{ deleted: boolean; id: string }> {
    const session = await this.sessionRepo.findOne({ where: { id } });
    if (!session) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }

    await this.sessionRepo.remove(session);
    return { deleted: true, id };
  }
}
