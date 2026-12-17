import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminBroadcastService } from './admin-broadcast.service';
import { BroadcastReportService } from './broadcast-report.service';
import {
  CreateAdminBroadcastDto,
  QueryBroadcastRecipientsDto,
} from './dto/admin-notification-log.dto';

/** /api/v1/admin/broadcasts — gửi hàng loạt (điểm danh, ngày lễ, thông báo Admin) */
@ApiTags('Admin — Broadcasts (M06)')
@Controller({ path: 'admin/broadcasts', version: '1' })
export class AdminBroadcastsController {
  constructor(
    private readonly broadcastService: AdminBroadcastService,
    private readonly reportService: BroadcastReportService,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'M06 (Admin): Tổng quan các đợt gửi hàng loạt — mỗi đợt 1 dòng thống kê, không liệt kê từng người dùng',
  })
  listBroadcastRuns() {
    return this.reportService.listRuns();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M06 (Admin): Tạo thông báo hàng loạt (tiêu đề, mô tả, ngày & giờ nhắc) — đến giờ gửi cho toàn bộ người dùng qua In-App, Email, Web Push',
  })
  createAdminBroadcast(@Body() body: CreateAdminBroadcastDto) {
    return this.broadcastService.create(body);
  }

  @Get(':runId/recipients')
  @ApiOperation({
    summary:
      'M06 (Admin): Danh sách người nhận của 1 đợt gửi — mỗi dòng 1 người dùng / 1 ngày nhắc, gộp trạng thái 3 kênh, có phân trang & lọc lỗi',
  })
  listBroadcastRecipients(
    @Param('runId') runId: string,
    @Query() query: QueryBroadcastRecipientsDto,
  ) {
    return this.reportService.listRecipients(runId, query);
  }

  @Delete(':runId')
  @ApiOperation({
    summary:
      'M06 (Admin): Xóa toàn bộ nhật ký của 1 đợt gửi hàng loạt (400 INVALID_BROADCAST_RUN_ID nếu sai mã)',
  })
  deleteBroadcastRun(@Param('runId') runId: string) {
    return this.broadcastService.deleteRun(runId);
  }
}
