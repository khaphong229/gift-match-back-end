import {
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminMatchingQueryDto } from '../dto/admin-matching-query.dto';
import { UpdateMatchingRuleDto } from '../dto/update-matching-rule.dto';
import { MatchingAdminService } from '../services/matching-admin.service';
import { MatchingCompensationWorker } from '../services/matching-compensation.worker';

@ApiTags('Gift Matching Admin (ADM05)')
@Controller({ path: 'matching/admin', version: '1' })
export class MatchingAdminController {
  constructor(
    private readonly matchingAdminService: MatchingAdminService,
    @Optional()
    private readonly compensationWorker?: MatchingCompensationWorker,
  ) {}

  @Get('stats')
  @ApiOperation({
    summary:
      'ADM05: Thống kê số lượng phiên gợi ý, tỷ lệ thành công và xu hướng',
  })
  async getStats() {
    return this.matchingAdminService.getStats();
  }

  @Get('rules')
  @ApiOperation({
    summary: 'ADM05: Quản trị viên xem cấu hình trọng số thuật toán matching',
  })
  async getRules() {
    return this.matchingAdminService.getRules();
  }

  @Patch('rules/:id')
  @ApiOperation({
    summary: 'ADM05: Quản trị viên cập nhật trọng số tính điểm matching',
  })
  async updateRule(
    @Param('id') id: string,
    @Body() body: UpdateMatchingRuleDto,
  ) {
    return this.matchingAdminService.updateRule(Number(id), body);
  }

  @Get('sessions')
  @ApiOperation({
    summary:
      'ADM05: Quản trị viên xem danh sách các phiên gợi ý (hỗ trợ lọc và phân trang)',
  })
  async listAdminSessions(@Query() query: AdminMatchingQueryDto) {
    return this.matchingAdminService.listAdminSessions(query);
  }

  @Delete('sessions/:id')
  @ApiOperation({
    summary: 'ADM05: Quản trị viên xóa phiên gợi ý quà',
  })
  async deleteAdminSession(@Param('id') id: string) {
    return this.matchingAdminService.deleteAdminSession(id);
  }

  @Post('reconcile-compensations')
  @ApiOperation({
    summary:
      'ADM05: Kích hoạt đối soát hoàn Coin cho các phiên Saga đang ở trạng thái PENDING_COMPENSATION',
  })
  async reconcileCompensations() {
    if (!this.compensationWorker) {
      return { scanned: 0, refunded: 0, stillPending: 0, items: [] };
    }
    return this.compensationWorker.reconcilePendingCompensations();
  }
}
