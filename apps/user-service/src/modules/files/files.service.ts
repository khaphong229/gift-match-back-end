import {
  HttpStatus,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { stat } from 'fs/promises';
import { basename, join } from 'path';
import { In, Repository } from 'typeorm';
import { FileEntity } from './entities/file.entity';
import { AllConfigType } from '../../config/config.type';
import { NullableType } from '../../utils/types/nullable.type';

/** Thư mục lưu file upload (mount volume `giftmatch-user-files` khi chạy Docker). */
export const FILES_ROOT = './files';

@Injectable()
export class FilesService {
  constructor(
    private readonly configService: ConfigService<AllConfigType>,
    @InjectRepository(FileEntity)
    private readonly fileRepository: Repository<FileEntity>,
  ) {}

  async create(file: Express.Multer.File): Promise<{ file: FileEntity }> {
    if (!file) {
      throw new UnprocessableEntityException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        errors: {
          file: 'selectFile',
        },
      });
    }

    const apiPrefix = this.configService.get('app.apiPrefix', { infer: true });
    const entity = this.fileRepository.create({
      path: `/${apiPrefix}/v1/${file.path.replace(/\\/g, '/')}`,
    });

    return {
      file: await this.fileRepository.save(entity),
    };
  }

  findById(id: FileEntity['id']): Promise<NullableType<FileEntity>> {
    return this.fileRepository.findOne({
      where: { id },
    });
  }

  findByIds(ids: FileEntity['id'][]): Promise<FileEntity[]> {
    return this.fileRepository.find({
      where: { id: In(ids) },
    });
  }

  /**
   * Kiểm tra file còn trên đĩa. Chỉ nhận tên file đơn (không có thư mục) để không đọc được file ngoài FILES_ROOT.
   */
  async existsOnDisk(fileName: string): Promise<boolean> {
    if (!fileName || basename(fileName) !== fileName || fileName === '..') {
      return false;
    }

    try {
      const info = await stat(join(FILES_ROOT, fileName));
      return info.isFile();
    } catch {
      return false;
    }
  }

  resolvePublicUrl(file: Pick<FileEntity, 'path'>): string {
    if (file.path.startsWith('/')) {
      const backendDomain =
        this.configService.get('app.backendDomain', { infer: true }) ??
        'http://localhost';
      return `${backendDomain}${file.path}`;
    }
    return file.path;
  }
}
