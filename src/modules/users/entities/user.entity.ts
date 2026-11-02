import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Exclude, Expose } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { RoleEntity } from '../../roles/entities/role.entity';
import { StatusEntity } from '../../statuses/entities/status.entity';
import { FileEntity } from '../../files/entities/file.entity';
import { AuthProvidersEnum } from '../../auth/auth-providers.enum';
import { EntityRelationalHelper } from '../../../utils/relational-entity-helper';

@Entity({ name: 'user' })
export class UserEntity extends EntityRelationalHelper {
  @ApiProperty({ type: Number })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ type: String, example: 'john.doe@example.com' })
  @Expose({ groups: ['me', 'admin'] })
  @Column({ type: String, unique: true, nullable: true })
  email: string | null;

  @Exclude({ toPlainOnly: true })
  @Column({ nullable: true })
  password?: string;

  @ApiProperty({ type: String, example: 'email' })
  @Expose({ groups: ['me', 'admin'] })
  @Column({ default: AuthProvidersEnum.email })
  provider: string;

  @ApiProperty({ type: String, example: '1234567890' })
  @Expose({ groups: ['me', 'admin'] })
  @Index()
  @Column({ type: String, nullable: true })
  socialId?: string | null;

  @ApiProperty({ type: String, example: 'John' })
  @Index()
  @Column({ type: String, nullable: true })
  firstName: string | null;

  @ApiProperty({ type: String, example: 'Doe' })
  @Index()
  @Column({ type: String, nullable: true })
  lastName: string | null;

  @ApiProperty({ type: () => FileEntity })
  @OneToOne(() => FileEntity, { eager: true })
  @JoinColumn()
  photo?: FileEntity | null;

  @ApiProperty({ type: () => RoleEntity })
  @ManyToOne(() => RoleEntity, { eager: true })
  role?: RoleEntity | null;

  @ApiProperty({ type: () => StatusEntity })
  @ManyToOne(() => StatusEntity, { eager: true })
  status?: StatusEntity;

  @ApiProperty()
  @CreateDateColumn()
  createdAt: Date;

  @ApiProperty()
  @UpdateDateColumn()
  updatedAt: Date;

  @ApiProperty()
  @DeleteDateColumn()
  deletedAt: Date;
}
