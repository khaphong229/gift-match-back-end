import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { numericTransformer } from '../../../common/transformers/numeric.transformer';
import { MatchingSessionEntity } from './matching-session.entity';

@Entity({ name: 'matching_recommendation' })
@Index('idx_matching_rec_session_rank', ['sessionId', 'rankOrder'])
export class MatchingRecommendationEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'session_id', type: 'uuid' })
  sessionId: string;

  @ManyToOne(
    () => MatchingSessionEntity,
    (session) => session.recommendations,
    { onDelete: 'CASCADE' },
  )
  @JoinColumn({ name: 'session_id' })
  session: MatchingSessionEntity;

  @Column({ name: 'product_id', type: 'int' })
  productId: number;

  @Column({ name: 'product_name', type: 'varchar', length: 200 })
  productName: string;

  @Column({
    name: 'price',
    type: 'numeric',
    precision: 12,
    scale: 0,
    transformer: numericTransformer,
  })
  price: number;

  @Column({
    name: 'thumbnail_url',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  thumbnailUrl: string | null;

  @Column({ name: 'affiliate_url', type: 'text', nullable: true })
  affiliateUrl: string | null;

  @Column({
    name: 'match_score',
    type: 'numeric',
    precision: 4,
    scale: 1,
    transformer: numericTransformer,
  })
  matchScore: number;

  @Column({ name: 'tier_matched', type: 'smallint', default: 1 })
  tierMatched: number;

  @Column({
    name: 'score_breakdown',
    type: 'jsonb',
    default: () => "'{}'::jsonb",
  })
  scoreBreakdown: Record<string, number>;

  @Column({
    name: 'match_reasons',
    type: 'jsonb',
    default: () => "'[]'::jsonb",
  })
  matchReasons: string[];

  @Column({
    name: 'meaning_statement',
    type: 'varchar',
    length: 300,
    nullable: true,
  })
  meaningStatement: string | null;

  @Column({ name: 'is_saved_to_profile', type: 'boolean', default: false })
  isSavedToProfile: boolean;

  @Column({ name: 'rank_order', type: 'smallint', default: 1 })
  rankOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
