import { Column, Entity, PrimaryColumn } from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { EntityRelationalHelper } from '../../../utils/relational-entity-helper';

@Entity({ name: 'status' })
export class StatusEntity extends EntityRelationalHelper {
  @ApiProperty({ type: Number, example: 1 })
  @PrimaryColumn()
  id: number;

  @ApiProperty({ type: String, example: 'Active' })
  @Column()
  name?: string;
}
