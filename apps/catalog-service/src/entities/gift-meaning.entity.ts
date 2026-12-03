import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { DiscoveryCollectionEntity } from './discovery-collection.entity';
import type { ProductMeaningEntity } from './product-meaning.entity';

@Entity({ name: 'gift_meaning' })
export class GiftMeaningEntity {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ type: 'varchar', length: 120, unique: true })
  slug: string;

  @Column({ type: 'text' })
  description: string;

  @Column({
    name: 'default_quote',
    type: 'varchar',
    length: 300,
    nullable: true,
  })
  defaultQuote: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @OneToMany(
    'ProductMeaningEntity',
    (productMeaning: ProductMeaningEntity) => productMeaning.meaning,
  )
  productMeanings?: ProductMeaningEntity[];

  @OneToMany(
    'DiscoveryCollectionEntity',
    (collection: DiscoveryCollectionEntity) => collection.meaning,
  )
  discoveryCollections?: DiscoveryCollectionEntity[];
}
