import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { EntityRelationalHelper } from '../../../utils/relational-entity-helper';
import appConfig from '../../../config/app.config';
import { AppConfig } from '../../../config/app-config.type';

@Entity({ name: 'file' })
export class FileEntity extends EntityRelationalHelper {
  @ApiProperty({
    type: String,
    example: 'cbcfa8b8-3a25-4adb-a9c6-e325f0d0f3ae',
  })
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @ApiProperty({
    type: String,
    example: 'http://localhost:3000/api/v1/files/example.jpg',
  })
  @Column()
  @Transform(
    ({ value }) => {
      if (value && typeof value === 'string' && value.startsWith('/')) {
        return (appConfig() as AppConfig).backendDomain + value;
      }
      return value;
    },
    { toPlainOnly: true },
  )
  path: string;
}
