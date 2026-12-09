import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { CatalogAdminGuard } from '../../common/catalog-admin.guard';
import { DiscoveryService } from './discovery.service';
import {
  AffiliateStatsQueryDto,
  CreateDiscoveryCollectionDto,
  UpdateDiscoveryCollectionDto,
} from './dto/discovery.dto';

@ApiTags('Catalog & Discovery (M03 & M07)')
@ApiBearerAuth()
@UseGuards(CatalogAdminGuard)
@Controller({ path: 'admin', version: '1' })
export class AdminDiscoveryController {
  constructor(private readonly discoveryService: DiscoveryService) {}

  @Get('discovery/collections')
  @ResponseMessage('Lấy danh sách bộ sưu tập Discovery thành công')
  @ApiOperation({
    summary: 'Danh sách toàn bộ Discovery Collection trang chủ (Admin)',
  })
  listDiscoveryCollections() {
    return this.discoveryService.listAdminDiscoveryCollections();
  }

  @Post('discovery/collections')
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Tạo bộ sưu tập Discovery thành công')
  @ApiOperation({
    summary:
      'Tạo mới Discovery Collection kèm danh sách sản phẩm trong Transaction',
  })
  createDiscoveryCollection(@Body() dto: CreateDiscoveryCollectionDto) {
    return this.discoveryService.createDiscoveryCollection(dto);
  }

  @Patch('discovery/collections/:id')
  @ResponseMessage('Cập nhật bộ sưu tập Discovery thành công')
  @ApiOperation({
    summary:
      'Cập nhật Discovery Collection, thứ tự hiển thị và danh sách sản phẩm',
  })
  updateDiscoveryCollection(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDiscoveryCollectionDto,
  ) {
    return this.discoveryService.updateDiscoveryCollection(id, dto);
  }

  @Delete('discovery/collections/:id')
  @ResponseMessage('Xóa bộ sưu tập Discovery thành công')
  @ApiOperation({ summary: 'Xóa Discovery Collection' })
  deleteDiscoveryCollection(@Param('id', ParseIntPipe) id: number) {
    return this.discoveryService.deleteDiscoveryCollection(id);
  }

  @Get('catalog/affiliate-stats')
  @ResponseMessage('Lấy thống kê Affiliate thành công')
  @ApiOperation({
    summary:
      'Thống kê Affiliate toàn Catalog theo sàn, màn hình nguồn, chuỗi ngày thực tế và top sản phẩm',
  })
  getAffiliateStats(@Query() query?: AffiliateStatsQueryDto) {
    return this.discoveryService.getAffiliateStats(query?.period);
  }
}
