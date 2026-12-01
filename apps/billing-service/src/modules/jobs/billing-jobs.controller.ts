import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuth } from '../../common/decorators/auth.decorators';
import { SWAGGER_TAG_SUBSCRIPTION } from '../../common/swagger-tags';
import { BillingMonitoringService } from '../integration/billing-monitoring.service';
import { DurableInboxService } from '../integration/durable-inbox.service';
import {
  AdminFailedEventListResponseDto,
  AdminListFailedEventsQueryDto,
  BillingOperationalMetricsResponseDto,
  BillingReadinessResponseDto,
} from '../integration/dto/billing-integration.dto';
import { BillingJobsService } from './billing-jobs.service';
import { BillingReconciliationService } from './billing-reconciliation.service';
import {
  BillingComprehensiveReconciliationReportDto,
  BillingJobRunResponseDto,
  BillingReconciliationReportQueryDto,
  TriggerBillingJobDto,
} from './dto/billing-jobs.dto';

@ApiTags(SWAGGER_TAG_SUBSCRIPTION)
@Controller({ path: 'admin/billing', version: '1' })
@AdminAuth()
export class BillingJobsController {
  constructor(
    private readonly jobsService: BillingJobsService,
    private readonly reconciliationService: BillingReconciliationService,
    private readonly monitoringService: BillingMonitoringService,
    private readonly durableInboxService: DurableInboxService,
  ) {}

  @Get('monitoring/readiness')
  @ApiOperation({
    summary:
      'M09/M10: Kiểm tra mức độ sẵn sàng vận hành (Readiness) của Billing Service bao gồm kết nối billing_db, trạng thái graceful shutdown và hàng đợi Outbox',
  })
  @ApiOkResponse({ type: BillingReadinessResponseDto })
  @ApiResponse({
    status: 503,
    description:
      'Dịch vụ đang trong quá trình đóng (shutting down) hoặc mất kết nối billing_db',
  })
  async getReadiness(): Promise<BillingReadinessResponseDto> {
    const report = await this.monitoringService.getReadinessReport();
    if (report.status === 'not_ready') {
      throw new ServiceUnavailableException(report);
    }
    return report;
  }

  @Get('monitoring/metrics')
  @ApiOperation({
    summary:
      'M09/M10: Truy xuất bộ chỉ số vận hành (Metrics) của Billing bao gồm số đơn pending/paid, retry Outbox, trùng lặp Inbox, sự kiện lỗi và trạng thái Circuit Breaker',
  })
  @ApiOkResponse({ type: BillingOperationalMetricsResponseDto })
  getMetrics(): Promise<BillingOperationalMetricsResponseDto> {
    return this.monitoringService.getMetricsSnapshot();
  }

  @Get('reconciliation/report')
  @ApiOperation({
    summary:
      'M09/M10: Xuất báo cáo đối soát READ-ONLY phát hiện lệch gói user_db/SVC-1 thiếu Billing, lệch cờ thưởng người nhận SVC-1 khi sổ cái trống, lệch ví vs coin_ledger và payment vs subscription (không tự sửa dữ liệu)',
  })
  @ApiOkResponse({ type: BillingComprehensiveReconciliationReportDto })
  getReconciliationReport(
    @Query() query: BillingReconciliationReportQueryDto,
  ): Promise<BillingComprehensiveReconciliationReportDto> {
    return this.reconciliationService.generateComprehensiveReport(query);
  }

  @Get('failed-events')
  @ApiOperation({
    summary:
      'M09/M10: Tra cứu danh sách sự kiện lỗi đã cách ly vào bảng bền vững billing_failed_event_queue (Persistent Failed-Event Queue, đã che thông tin nhạy cảm)',
  })
  @ApiOkResponse({ type: AdminFailedEventListResponseDto })
  listFailedEvents(
    @Query() query: AdminListFailedEventsQueryDto,
  ): Promise<AdminFailedEventListResponseDto> {
    return this.durableInboxService.listFailedEvents(query);
  }

  @Post('jobs/run')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M09/M10: Kích hoạt an toàn một tác vụ nền Billing (SUBSCRIPTION_RENEWAL_REMINDER, SUBSCRIPTION_EXPIRY_DOWNGRADE, SUBSCRIPTION_LIFECYCLE, WITHDRAWAL_AUTO_REJECT, PAYMENT_RECONCILIATION, PAYOUT_RECONCILIATION, STUCK_PENDING, OUTBOX_RETRY_SYNC) có khóa phân tán lease lock',
  })
  @ApiOkResponse({ type: BillingJobRunResponseDto })
  runBackgroundJob(
    @Body() dto: TriggerBillingJobDto,
  ): Promise<BillingJobRunResponseDto> {
    return this.jobsService.runJob(dto);
  }
}
