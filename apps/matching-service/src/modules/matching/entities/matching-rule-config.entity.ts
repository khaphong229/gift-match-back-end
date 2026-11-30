import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { numericTransformer } from '../../../common/transformers/numeric.transformer';

@Entity({ name: 'matching_rule_config' })
export class MatchingRuleConfigEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'rule_code', type: 'varchar', length: 50, unique: true })
  ruleCode: string;

  @Column({ name: 'rule_name', type: 'varchar', length: 120 })
  ruleName: string;

  @Column({ name: 'tier_level', type: 'smallint', default: 1 })
  tierLevel: number;

  @Column({
    name: 'score_delta',
    type: 'numeric',
    precision: 4,
    scale: 2,
    transformer: numericTransformer,
  })
  scoreDelta: number;

  @Column({
    name: 'max_cap',
    type: 'numeric',
    precision: 4,
    scale: 2,
    nullable: true,
    transformer: numericTransformer,
  })
  maxCap: number | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
