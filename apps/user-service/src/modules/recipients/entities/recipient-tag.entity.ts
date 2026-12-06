import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { RecipientEntity } from './recipient.entity';

export const RECIPIENT_TAG_PREFERENCES = ['INTEREST', 'AVOID'] as const;
export type RecipientTagPreference = (typeof RECIPIENT_TAG_PREFERENCES)[number];

/**
 * Sở thích (`INTEREST`) / điều cần tránh (`AVOID`) của người nhận — bảng `user_db.recipient_tag`.
 * Tag gốc thuộc `catalog_db` (SVC-2), nên chỉ lưu `tag_slug` + `tag_label` dạng snapshot, không có khóa ngoại chéo service.
 */
@Entity({ name: 'recipient_tag' })
export class RecipientTagEntity {
  @PrimaryColumn({ name: 'recipient_id', type: 'int' })
  recipientId: number;

  @PrimaryColumn({ name: 'tag_slug', type: 'varchar', length: 120 })
  tagSlug: string;

  @PrimaryColumn({ name: 'preference_type', type: 'varchar', length: 20 })
  preferenceType: RecipientTagPreference;

  @Column({ name: 'tag_label', type: 'varchar', length: 100 })
  tagLabel: string;

  @ManyToOne(() => RecipientEntity, (recipient) => recipient.tags, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'recipient_id' })
  recipient?: RecipientEntity;
}
