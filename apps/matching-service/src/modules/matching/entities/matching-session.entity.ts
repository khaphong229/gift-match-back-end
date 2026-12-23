import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericTransformer } from '../../../common/transformers/numeric.transformer';
import { MatchingRecommendationEntity } from './matching-recommendation.entity';

export type MatchingSessionStatus =
  | 'PENDING'
  | 'COMPLETED'
  | 'FAILED_COMPENSATED'
  | 'PENDING_COMPENSATION';

@Entity({ name: 'matching_session' })
export class MatchingSessionEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_matching_session_user')
  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @Index('idx_matching_session_recipient')
  @Column({ name: 'recipient_id', type: 'int', nullable: true })
  recipientId: number | null;

  @Column({
    name: 'occasion_slug',
    type: 'varchar',
    length: 80,
    nullable: true,
  })
  occasionSlug: string | null;

  @Column({ name: 'relationship', type: 'varchar', length: 50 })
  relationship: string;

  @Column({
    name: 'recipient_name',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  recipientName: string | null;

  @Column({
    name: 'notes',
    type: 'text',
    nullable: true,
  })
  notes: string | null;

  @Column({
    name: 'meaning_slugs',
    type: 'text',
    array: true,
    default: '{}',
  })
  meaningSlugs: string[];

  @Column({
    name: 'budget_min',
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: numericTransformer,
  })
  budgetMin: number;

  @Column({
    name: 'budget_max',
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: numericTransformer,
  })
  budgetMax: number;

  @Column({ name: 'status', type: 'varchar', length: 30, default: 'PENDING' })
  status: MatchingSessionStatus;

  @Column({
    name: 'wallet_tx_ref',
    type: 'varchar',
    length: 128,
    nullable: true,
  })
  walletTxRef: string | null;

  @Column({
    name: 'error_reason',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  errorReason: string | null;

  @OneToMany(
    () => MatchingRecommendationEntity,
    (recommendation) => recommendation.session,
    { cascade: true },
  )
  recommendations: MatchingRecommendationEntity[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
