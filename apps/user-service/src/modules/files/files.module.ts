import {
  HttpStatus,
  Module,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomStringGenerator } from '@nestjs/common/utils/random-string-generator.util';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { MulterModule } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import { diskStorage } from 'multer';
import { AllConfigType } from '../../config/config.type';
import { FileEntity } from './entities/file.entity';
import { FilesController } from './files.controller';
import { FILES_ROOT, FilesService } from './files.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([FileEntity]),
    MulterModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService<AllConfigType>) => ({
        fileFilter: (request, file, callback) => {
          if (!file.originalname.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
            return callback(
              new UnprocessableEntityException({
                status: HttpStatus.UNPROCESSABLE_ENTITY,
                errors: {
                  file: `cantUploadFileType`,
                },
              }),
              false,
            );
          }

          callback(null, true);
        },
        storage: diskStorage({
          destination: FILES_ROOT,
          filename: (request, file, callback) => {
            callback(
              null,
              `${randomStringGenerator()}.${file.originalname
                .split('.')
                .pop()
                ?.toLowerCase()}`,
            );
          },
        }),
        limits: {
          fileSize: configService.get('file.maxFileSize', { infer: true }),
        },
      }),
    }),
  ],
  controllers: [FilesController],
  providers: [FilesService],
  exports: [FilesService],
})
export class FilesModule {}
