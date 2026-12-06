import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericColumnTransformer } from '../../../utils/transformers/numeric-column.transformer';
import { RecipientGiftHistoryEntity } from './recipient-gift-history.entity';
import { RecipientTagEntity } from './recipient-tag.entity';

/**
 * Hồ sơ người nhận quà (M02) — bảng `user_db.recipient`.
 * `user_id` tham chiếu bảng `user` cùng database `user_db` (cùng service SVC-1).
 */
@Entity({ name: 'recipient' })
export class RecipientEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('idx_recipient_user_id')
  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 50 })
  relationship: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  gender: string | null;

  @Column({ name: 'age_group', type: 'varchar', length: 30, nullable: true })
  ageGroup: string | null;

  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate: string | null;

  @Column({ name: 'is_lunar_birth_date', type: 'boolean', default: false })
  isLunarBirthDate: boolean;

  @Column({
    name: 'favorite_brands',
    type: 'text',
    array: true,
    nullable: true,
    default: () => "'{}'",
  })
  favoriteBrands: string[] | null;

  @Column({
    type: 'jsonb',
    nullable: true,
    default: () => "'{}'::jsonb",
  })
  sizes: Record<string, string> | null;

  @Column({
    name: 'budget_min',
    type: 'numeric',
    precision: 12,
    scale: 0,
    nullable: true,
    transformer: numericColumnTransformer,
  })
  budgetMin: number | null;

  @Column({
    name: 'budget_max',
    type: 'numeric',
    precision: 12,
    scale: 0,
    nullable: true,
    transformer: numericColumnTransformer,
  })
  budgetMax: number | null;

  @Column({ name: 'avoid_notes', type: 'text', nullable: true })
  avoidNotes: string | null;

  @Column({ name: 'personal_notes', type: 'text', nullable: true })
  personalNotes: string | null;

  @Column({ name: 'completeness_score', type: 'smallint', default: 20 })
  completenessScore: number;

  @Column({ name: 'is_completion_rewarded', type: 'boolean', default: false })
  isCompletionRewarded: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date | null;

  @OneToMany(() => RecipientTagEntity, (tag) => tag.recipient)
  tags?: RecipientTagEntity[];

  @OneToMany(() => RecipientGiftHistoryEntity, (history) => history.recipient)
  giftHistory?: RecipientGiftHistoryEntity[];
}
