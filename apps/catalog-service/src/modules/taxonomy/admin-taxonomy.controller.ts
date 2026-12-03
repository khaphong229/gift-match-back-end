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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { CatalogAdminGuard } from '../../common/catalog-admin.guard';
import {
  CreateGiftMeaningDto,
  CreateTagDto,
  UpdateGiftMeaningDto,
  UpdateTagDto,
} from './dto/taxonomy.dto';
import { TaxonomyService } from './taxonomy.service';

@ApiTags('Catalog & Discovery (M03 & M07)')
@ApiBearerAuth()
@UseGuards(CatalogAdminGuard)
@Controller({ path: 'admin', version: '1' })
export class AdminTaxonomyController {
  constructor(private readonly taxonomyService: TaxonomyService) {}

  @Get('tags')
  @ResponseMessage('Lấy danh sách Tag quản trị thành công')
  @ApiOperation({ summary: 'Danh sách toàn bộ Tag (Admin)' })
  listAdminTags() {
    return this.taxonomyService.listAdminTags();
  }

  @Post('tags')
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Tạo Tag mới thành công')
  @ApiOperation({ summary: 'Tạo Tag phân loại mới' })
  createTag(@Body() dto: CreateTagDto) {
    return this.taxonomyService.createTag(dto);
  }

  @Patch('tags/:id')
  @ResponseMessage('Cập nhật Tag thành công')
  @ApiOperation({ summary: 'Cập nhật thông tin Tag' })
  updateTag(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateTagDto) {
    return this.taxonomyService.updateTag(id, dto);
  }

  @Delete('tags/:id')
  @ResponseMessage('Xóa Tag thành công')
  @ApiOperation({ summary: 'Xóa Tag khỏi Catalog' })
  deleteTag(@Param('id', ParseIntPipe) id: number) {
    return this.taxonomyService.deleteTag(id);
  }

  @Get('meanings')
  @ResponseMessage('Lấy danh sách Ý nghĩa món quà quản trị thành công')
  @ApiOperation({
    summary: 'Danh sách toàn bộ Ý nghĩa món quà (Admin)',
  })
  listAdminMeanings() {
    return this.taxonomyService.listAdminMeanings();
  }

  @Post('meanings')
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Tạo Ý nghĩa món quà thành công')
  @ApiOperation({ summary: 'Tạo Ý nghĩa món quà mới' })
  createMeaning(@Body() dto: CreateGiftMeaningDto) {
    return this.taxonomyService.createMeaning(dto);
  }

  @Patch('meanings/:id')
  @ResponseMessage('Cập nhật Ý nghĩa món quà thành công')
  @ApiOperation({ summary: 'Cập nhật Ý nghĩa món quà' })
  updateMeaning(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateGiftMeaningDto,
  ) {
    return this.taxonomyService.updateMeaning(id, dto);
  }

  @Delete('meanings/:id')
  @ResponseMessage('Xóa Ý nghĩa món quà thành công')
  @ApiOperation({ summary: 'Xóa Ý nghĩa món quà' })
  deleteMeaning(@Param('id', ParseIntPipe) id: number) {
    return this.taxonomyService.deleteMeaning(id);
  }
}
