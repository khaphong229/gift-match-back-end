import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Response,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExcludeEndpoint,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { throwBusinessRuleError } from '@app/common';
import type { Response as ExpressResponse } from 'express';
import { FILES_ROOT, FilesService } from './files.service';
import { FileResponseDto } from './dto/file-response.dto';

@ApiTags('Files')
@Controller({
  path: 'files',
  version: '1',
})
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @ApiOperation({ summary: 'Tải lên file hình ảnh (Avatar, sản phẩm, thiệp)' })
  @ApiCreatedResponse({
    type: FileResponseDto,
  })
  @ApiBearerAuth()
  @UseGuards(AuthGuard('jwt'))
  @Post('upload')
  @HttpCode(HttpStatus.CREATED)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  async uploadFile(
    @UploadedFile() file: Express.Multer.File,
  ): Promise<FileResponseDto> {
    return this.filesService.create(file);
  }

  @Get(':path')
  @ApiExcludeEndpoint()
  async download(
    @Param('path') path: string,
    @Response() response: ExpressResponse,
  ): Promise<void> {
    // File có trong DB nhưng đã mất trên đĩa (container tạo lại khi chưa có volume) thì trả 404 thay vì 500.
    if (!(await this.filesService.existsOnDisk(path))) {
      throwBusinessRuleError(
        HttpStatus.NOT_FOUND,
        'FILE_NOT_FOUND',
        'Không tìm thấy file',
      );
    }

    response.sendFile(path, { root: FILES_ROOT });
  }
}
