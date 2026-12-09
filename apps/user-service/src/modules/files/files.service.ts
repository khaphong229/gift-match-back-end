import {
  HttpStatus,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { FileEntity } from './entities/file.entity';
import { AllConfigType } from '../../config/config.type';
import { NullableType } from '../../utils/types/nullable.type';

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
