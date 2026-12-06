import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { CatalogAdminGuard } from '../../common/catalog-admin.guard';
import { SyncAffiliateFeedDto } from './dto/products.dto';
import { ProductsService } from './products.service';

@ApiTags('Catalog & Discovery (M03 & M07)')
@ApiBearerAuth()
@UseGuards(CatalogAdminGuard)
@Controller({ path: 'admin/affiliate', version: '1' })
export class AdminAffiliateController {
  constructor(private readonly productsService: ProductsService) {}

  @Get('providers')
  @ResponseMessage('Lấy danh sách đối tác Affiliate API thành công')
  @ApiOperation({
    summary:
      'Danh sách nguồn dữ liệu Affiliate API được hỗ trợ (Shopee, TikTok Shop, Lazada)',
  })
  listAffiliateProviders() {
    return this.productsService.listAffiliateProviders();
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Đồng bộ dữ liệu sản phẩm Affiliate qua API thành công')
  @ApiOperation({
    summary:
      'Kết nối & đồng bộ sản phẩm từ Affiliate API theo sàn TMĐT (hỗ trợ dryRun và upsert theo externalItemId/SKU)',
  })
  syncAffiliateProducts(@Body() dto: SyncAffiliateFeedDto) {
    return this.productsService.syncAffiliateProducts(dto ?? {});
  }
}
