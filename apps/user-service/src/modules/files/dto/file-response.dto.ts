import { ApiProperty } from '@nestjs/swagger';
import { FileEntity } from '../entities/file.entity';

export class FileResponseDto {
  @ApiProperty({
    type: () => FileEntity,
  })
  file: FileEntity;
}
