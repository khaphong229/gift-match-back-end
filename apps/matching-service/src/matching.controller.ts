import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { ResilientHttpService } from '@app/common';

export class CreateMatchingSessionDto {
  @ApiProperty({ example: 1 })
  @IsInt()
  userId: number;

  @ApiProperty({ example: 1 })
  @IsInt()
  recipientId: number;

  @ApiProperty({ example: 'MOTHER' })
  @IsString()
  @IsNotEmpty()
  relationship: string;

  @ApiProperty({ example: 'sinh-nhat', required: false })
  @IsOptional()
  @IsString()
  occasionSlug?: string;

  @ApiProperty({ example: ['suc-khoe', 'biet-on'], required: false })
  @IsOptional()
  @IsArray()
  meaningSlugs?: string[];

  @ApiProperty({ example: 200000 })
  @IsNumber()
  budgetMin: number;

  @ApiProperty({ example: 1200000 })
  @IsNumber()
  budgetMax: number;

  @ApiProperty({
    example: true,
    required: false,
    description:
      'Bật luồng nhiều bước (Saga): Trừ 10 Coin tại SVC-5 trước khi gọi SVC-1 và SVC-2; tự động hoàn Coin nếu SVC-2 lỗi',
  })
  @IsOptional()
  @IsBoolean()
  useCoinBoost?: boolean;

  @ApiProperty({
    example: false,
    required: false,
    description:
      'Cờ kiểm thử lỗi (Chaos Testing): giả lập SVC-2 bị sập để kiểm chứng Saga hoàn tác Coin tự động',
  })
  @IsOptional()
  @IsBoolean()
  simulateCatalogFailure?: boolean;

  @ApiProperty({
    example: 0,
    required: false,
    description:
      'Cờ kiểm thử lỗi (Chaos Testing): giả lập SVC-2 phản hồi chậm (ms) để kiểm chứng Timeout & Retry',
  })
  @IsOptional()
  @IsNumber()
  simulateCatalogDelayMs?: number;
}

export interface MatchingRecommendationItem {
  productId: number;
  productName: string;
  price: number;
  matchScore: number;
  tierMatched: number;
  matchReasons: string[];
  meaningStatement: string;
}

export interface MatchingSessionRecord {
  id: string;
  userId: number;
  recipientId: number;
  relationship: string;
  occasionSlug: string;
  budgetMin: number;
  budgetMax: number;
  status: 'PENDING' | 'COMPLETED' | 'FAILED_COMPENSATED';
  walletTxRef?: string;
  errorReason?: string;
  recommendations: MatchingRecommendationItem[];
  telemetry?: Record<string, unknown>;
  createdAt: string;
}

@Controller()
export class MatchingHealthController {
  constructor(private readonly resilientHttp: ResilientHttpService) {}

  @Get('health')
  @ApiTags('Health')
  @ApiOperation({
    summary:
      'Healthcheck chuẩn cho SVC-3 (Matching Service) kèm trạng thái Circuit Breaker',
  })
  health() {
    return {
      status: 'ok',
      service: 'matching-service (SVC-3)',
      owner: 'Minh',
      database: process.env.MATCHING_DATABASE_NAME ?? 'matching_db',
      circuitBreakers: this.resilientHttp.getAllCircuitStatuses(),
      timestamp: new Date().toISOString(),
    };
  }
}

@ApiTags('Gift Matching & Saga (M04)')
@Controller({ path: 'matching', version: '1' })
export class MatchingController {
  private readonly sessions: MatchingSessionRecord[] = [];
  private readonly savedRecommendations: Array<{
    id: number;
    userId: number;
    recipientId: number;
    sessionId?: string;
    productId: number;
    productName: string;
    price: number;
    matchScore: number;
    createdAt: string;
  }> = [];

  constructor(private readonly resilientHttp: ResilientHttpService) {}

  @Post('sessions')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M04: Tạo phiên gợi ý quà 2 tầng (Luồng nhiều bước Saga: SVC-3 -> SVC-5 -> SVC-1 -> SVC-2, có hoàn tác khi lỗi)',
  })
  async createMatchingSession(@Body() dto: CreateMatchingSessionDto) {
    // 1. Kiểm tra quy tắc nghiệp vụ trả 4xx có ý nghĩa (Yêu cầu #3)
    if (
      dto.budgetMax < 50000 ||
      dto.budgetMin < 0 ||
      dto.budgetMin > dto.budgetMax
    ) {
      throw new BadRequestException({
        errorCode: 'INVALID_BUDGET_RANGE',
        message:
          'Ngân sách tìm quà tối đa phải từ 50.000đ trở lên và ngân sách tối thiểu không được lớn hơn ngân sách tối đa.',
        budgetMin: dto.budgetMin,
        budgetMax: dto.budgetMax,
      });
    }

    const sessionId = `ms-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const session: MatchingSessionRecord = {
      id: sessionId,
      userId: dto.userId,
      recipientId: dto.recipientId,
      relationship: dto.relationship,
      occasionSlug: dto.occasionSlug ?? 'sinh-nhat',
      budgetMin: dto.budgetMin,
      budgetMax: dto.budgetMax,
      status: 'PENDING',
      recommendations: [],
      createdAt: new Date().toISOString(),
    };
    this.sessions.push(session);

    const userServiceUrl =
      process.env.USER_SERVICE_URL ?? 'http://localhost:3001';
    const catalogServiceUrl =
      process.env.CATALOG_SERVICE_URL ?? 'http://localhost:3002';
    const billingServiceUrl =
      process.env.BILLING_SERVICE_URL ?? 'http://localhost:3005';

    // Bước 1 của Saga: Nếu dùng Coin Boost, gọi SVC-5 (Billing Service) trừ 10 Coin
    let walletDeducted = false;
    const idempotencyKey = `saga-match-${sessionId}`;

    if (dto.useCoinBoost) {
      const deductRes = await this.resilientHttp.request<{
        ledgerId: number;
        balanceAfter: number;
      }>({
        serviceName: 'billing-service',
        url: `${billingServiceUrl}/api/v1/wallet/deduct`,
        method: 'POST',
        body: {
          userId: dto.userId,
          amount: 10,
          reasonCode: 'MATCHING_DEDUCT',
          refId: sessionId,
          idempotencyKey,
        },
        timeoutMs: 2000,
        maxRetries: 1,
      });
      walletDeducted = true;
      session.walletTxRef = String(deductRes.data.ledgerId);
    }

    try {
      // Bước 2 của Saga: Gọi SVC-1 (User Service) lấy hồ sơ sở thích & lịch sử quà của người nhận
      const recipientRes = await this.resilientHttp.request<{
        id: number;
        name: string;
        interestSlugs: string[];
        avoidSlugs: string[];
        giftedProductIds: number[];
      }>({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/recipients/${dto.recipientId}`,
        method: 'GET',
        timeoutMs: 2000,
        maxRetries: 2,
      });

      const recipient = recipientRes.data;

      // Bước 3 của Saga: Gọi SVC-2 (Catalog Service) lấy ứng viên sản phẩm
      const candidatesRes = await this.resilientHttp.request<{
        items: Array<{
          id: number;
          name: string;
          price: number;
          customMeaningText: string;
          tagSlugs: string[];
          meaningSlugs: string[];
          clickCount: number;
        }>;
      }>({
        serviceName: 'catalog-service',
        url: `${catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: {
          budgetMin: dto.budgetMin,
          budgetMax: dto.budgetMax,
          avoidSlugs: recipient.avoidSlugs,
          simulateDelayMs: dto.simulateCatalogDelayMs,
          simulateFail: dto.simulateCatalogFailure,
        },
        timeoutMs: 1500,
        maxRetries: 2,
      });

      // Bước 4: Chấm điểm Rule-based Scoring 2 tầng + Fallback
      const interestSet = new Set(recipient.interestSlugs ?? []);
      const desiredMeanings = new Set(dto.meaningSlugs ?? []);
      const giftedSet = new Set(recipient.giftedProductIds ?? []);

      const scored: MatchingRecommendationItem[] = candidatesRes.data.items
        .map((product) => {
          let score = 5.0;
          const reasons: string[] = [];

          // Tầng 1: Khớp sở thích người nhận
          const matchedInterests = product.tagSlugs.filter((t) =>
            interestSet.has(t),
          );
          if (matchedInterests.length > 0) {
            score += Math.min(3.0, matchedInterests.length * 1.5);
            reasons.push(
              `Khớp sở thích của ${recipient.name}: ${matchedInterests.join(', ')}`,
            );
          }

          // Tầng 2: Khớp ý nghĩa món quà & ngân sách tối ưu
          const matchedMeanings = product.meaningSlugs.filter((m) =>
            desiredMeanings.has(m),
          );
          if (matchedMeanings.length > 0) {
            score += 1.2;
            reasons.push(
              `Truyền tải đúng thông điệp: ${matchedMeanings.join(', ')}`,
            );
          }

          if (
            product.price >= dto.budgetMin &&
            product.price <= dto.budgetMax
          ) {
            score += 0.8;
            reasons.push(
              `Nằm trong khoảng ngân sách mong muốn (${product.price.toLocaleString('vi-VN')}đ)`,
            );
          }

          // Trừ điểm nếu đã từng tặng trong lịch sử
          if (giftedSet.has(product.id)) {
            score -= 2.5;
            reasons.push('Lưu ý: Món quà này đã từng tặng trước đây');
          }

          if (reasons.length === 0) {
            reasons.push(
              'Sản phẩm được nhiều người lựa chọn cho dịp tặng tương tự',
            );
          }

          return {
            productId: product.id,
            productName: product.name,
            price: product.price,
            matchScore: Number(Math.min(10, Math.max(1, score)).toFixed(1)),
            tierMatched: matchedInterests.length > 0 ? 1 : 2,
            matchReasons: reasons,
            meaningStatement: product.customMeaningText,
          };
        })
        .sort((a, b) => b.matchScore - a.matchScore);

      session.status = 'COMPLETED';
      session.recommendations = scored;
      session.telemetry = {
        userServiceTelemetry: recipientRes.telemetry,
        catalogServiceTelemetry: candidatesRes.telemetry,
      };

      return session;
    } catch (error: unknown) {
      // XỬ LÝ LỖI GIỮA CHỪNG (SAGA COMPENSATION — YÊU CẦU #6):
      // Hoàn tác theo thứ tự ngược: gọi SVC-5 hoàn trả lại 10 Coin đã trừ
      let compensationStatus = 'NOT_REQUIRED';
      if (walletDeducted) {
        try {
          await this.resilientHttp.request({
            serviceName: 'billing-service',
            url: `${billingServiceUrl}/api/v1/wallet/refund`,
            method: 'POST',
            body: {
              userId: dto.userId,
              amount: 10,
              refId: sessionId,
              idempotencyKey: `refund-${idempotencyKey}`,
            },
            timeoutMs: 2000,
            maxRetries: 2,
          });
          compensationStatus = 'COMPENSATED_REFUNDED_10_COINS';
        } catch {
          compensationStatus = 'PENDING_COMPENSATION_RETRY';
        }
      }

      session.status = 'FAILED_COMPENSATED';
      session.errorReason =
        error instanceof Error ? error.message : 'DOWNSTREAM_FAILURE';

      throw new ServiceUnavailableException({
        errorCode: 'MATCHING_SAGA_FAILED_AND_COMPENSATED',
        message:
          'Không thể hoàn tất phiên gợi ý do service phụ thuộc gặp sự cố. Hệ thống đã tự động hoàn tác (Saga Compensation).',
        sessionId: session.id,
        sessionStatus: session.status,
        compensationStatus,
        downstreamError:
          error instanceof ServiceUnavailableException
            ? error.getResponse()
            : session.errorReason,
      });
    }
  }

  @Get('sessions')
  @ApiOperation({
    summary: 'M04: Xem lịch sử các phiên gợi ý quà của người dùng',
  })
  listSessions(@Query('userId') userId?: string) {
    if (!userId) return this.sessions;
    return this.sessions.filter((s) => s.userId === Number(userId));
  }

  @Get('sessions/:id')
  @ApiOperation({ summary: 'M04: Xem chi tiết kết quả 1 phiên gợi ý quà' })
  getSession(@Param('id') id: string) {
    const found = this.sessions.find((s) => s.id === id);
    if (!found) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }
    return found;
  }

  @Post('saved-products')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'M04/M02: Lưu món quà được gợi ý vào hồ sơ người nhận',
  })
  saveRecommendation(
    @Body()
    body: {
      userId: number;
      recipientId: number;
      sessionId?: string;
      productId: number;
      productName: string;
      price: number;
      matchScore: number;
    },
  ) {
    const record = {
      id: this.savedRecommendations.length + 1,
      userId: body.userId,
      recipientId: body.recipientId,
      sessionId: body.sessionId,
      productId: body.productId,
      productName: body.productName,
      price: body.price,
      matchScore: body.matchScore,
      createdAt: new Date().toISOString(),
    };
    this.savedRecommendations.push(record);
    return record;
  }

  @Delete('sessions/:id')
  @ApiOperation({ summary: 'M04: Xóa phiên gợi ý quà' })
  deleteSession(@Param('id') id: string) {
    const idx = this.sessions.findIndex((s) => s.id === id);
    if (idx === -1) {
      throw new NotFoundException({
        errorCode: 'MATCHING_SESSION_NOT_FOUND',
        message: `Không tìm thấy phiên gợi ý '${id}'`,
      });
    }
    const [removed] = this.sessions.splice(idx, 1);
    return { deleted: true, id: removed.id };
  }
}
