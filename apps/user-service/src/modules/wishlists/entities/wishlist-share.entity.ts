import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Trạng thái chia sẻ công khai wishlist, mỗi người dùng tối đa một dòng.
 * Link công khai có dạng `/w/{shareToken}`; tắt chia sẻ thì link hết hiệu lực,
 * bật lại thì sinh token mới nên link cũ không dùng lại được (BRL-05).
 */
@Entity({ name: 'wishlist_share' })
export class WishlistShareEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int', unique: true })
  userId: number;

  @Column({ name: 'share_token', type: 'varchar', length: 64, unique: true })
  shareToken: string;

  @Column({
    name: 'public_title',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  publicTitle: string | null;

  @Column({ name: 'view_count', type: 'int', default: 0 })
  viewCount: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
