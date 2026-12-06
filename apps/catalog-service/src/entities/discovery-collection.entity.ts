import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { integerNumericTransformer } from '../common/numeric.transformer';
import type { DiscoveryCollectionItemEntity } from './discovery-collection-item.entity';
import { GiftMeaningEntity } from './gift-meaning.entity';

@Entity({ name: 'discovery_collection' })
export class DiscoveryCollectionEntity {
  @PrimaryGeneratedColumn({ type: 'int' })
  id: number;

  @Column({ name: 'section_type', type: 'varchar', length: 40 })
  sectionType: string;

  @Column({ type: 'varchar', length: 150 })
  title: string;

  @Column({ type: 'varchar', length: 300, nullable: true })
  subtitle: string | null;

  @Column({ name: 'meaning_id', type: 'int', nullable: true })
  meaningId: number | null;

  @Column({
    name: 'max_price_filter',
    type: 'numeric',
    precision: 12,
    scale: 0,
    nullable: true,
    transformer: integerNumericTransformer,
  })
  maxPriceFilter: number | null;

  @Column({ name: 'display_date', type: 'date', nullable: true })
  displayDate: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @ManyToOne(
    () => GiftMeaningEntity,
    (meaning) => meaning.discoveryCollections,
    {
      nullable: true,
      onDelete: 'SET NULL',
    },
  )
  @JoinColumn({ name: 'meaning_id' })
  meaning: GiftMeaningEntity | null;

  @OneToMany(
    'DiscoveryCollectionItemEntity',
    (item: DiscoveryCollectionItemEntity) => item.collection,
  )
  items?: DiscoveryCollectionItemEntity[];
}
