import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { numericTransformer } from '../../../common/transformers/numeric.transformer';

@Entity({ name: 'recipient_saved_product' })
@Index('idx_saved_product_user_recipient', ['userId', 'recipientId'])
export class RecipientSavedProductEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @Column({ name: 'recipient_id', type: 'int' })
  recipientId: number;

  @Column({ name: 'session_id', type: 'uuid', nullable: true })
  sessionId: string | null;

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
    name: 'match_score',
    type: 'numeric',
    precision: 4,
    scale: 1,
    nullable: true,
    transformer: numericTransformer,
  })
  matchScore: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
