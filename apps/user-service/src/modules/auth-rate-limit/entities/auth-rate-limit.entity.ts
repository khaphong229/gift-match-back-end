import { Column, Entity, PrimaryColumn } from 'typeorm';
import { EntityRelationalHelper } from '../../../utils/relational-entity-helper';

/**
 * Bộ đếm chống spam / brute-force cho các thao tác xác thực.
 * Mỗi dòng ứng với một cặp (thao tác, đối tượng), ví dụ (`OTP_RESEND`, `user:42`).
 */
@Entity({ name: 'auth_rate_limit' })
export class AuthRateLimitEntity extends EntityRelationalHelper {
  @PrimaryColumn({ type: 'varchar', length: 40 })
  action: string;

  @PrimaryColumn({ name: 'subject_key', type: 'varchar', length: 255 })
  subjectKey: string;

  @Column({ type: 'int', default: 0 })
  count: number;

  @Column({ name: 'window_started_at', type: 'timestamptz', nullable: true })
  windowStartedAt: Date | null;

  @Column({ name: 'last_attempt_at', type: 'timestamptz', nullable: true })
  lastAttemptAt: Date | null;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil: Date | null;

  @Column({
    name: 'updated_at',
    type: 'timestamptz',
    default: () => 'now()',
  })
  updatedAt: Date;
}
