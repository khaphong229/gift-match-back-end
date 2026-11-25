import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { TaxonomyService } from './taxonomy.service';

@ApiTags('Catalog & Discovery (M03 & M07)')
@Controller({ version: '1' })
export class TaxonomyController {
  constructor(private readonly taxonomyService: TaxonomyService) {}

  @Get('products/tags')
  @ResponseMessage('Lấy danh sách Tag thành công')
  @ApiOperation({
    summary: 'Danh sách Tag đang hoạt động để lọc sản phẩm',
  })
  listTags() {
    return this.taxonomyService.listTags();
  }

  @Get('products/meanings')
  @ResponseMessage('Lấy danh sách Ý nghĩa món quà thành công')
  @ApiOperation({
    summary: 'Danh sách Ý nghĩa món quà đang hoạt động',
  })
  listMeanings() {
    return this.taxonomyService.listMeanings();
  }
}
