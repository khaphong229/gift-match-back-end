import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Exclude, Expose } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { RoleEntity } from '../../roles/entities/role.entity';
import { StatusEntity } from '../../statuses/entities/status.entity';
import { FileEntity } from '../../files/entities/file.entity';
import { AuthProvidersEnum } from '../../auth/auth-providers.enum';
import { EntityRelationalHelper } from '../../../utils/relational-entity-helper';

@Entity({ name: 'user' })
export class UserEntity extends EntityRelationalHelper {
  @ApiProperty({ type: Number })
  @PrimaryGeneratedColumn()
  id: number;

  @ApiProperty({ type: String, example: 'tuduong@example.com' })
  @Expose({ groups: ['me', 'admin'] })
  @Column({ type: String, unique: true, nullable: true })
  email: string | null;

  @Exclude({ toPlainOnly: true })
  @Column({ nullable: true })
  password?: string;

  @ApiProperty({ type: String, example: 'email' })
  @Expose({ groups: ['me', 'admin'] })
  @Column({ default: AuthProvidersEnum.email })
  provider: string;

  @ApiProperty({ type: String, example: '1234567890' })
  @Expose({ groups: ['me', 'admin'] })
  @Index()
  @Column({ name: 'social_id', type: String, nullable: true })
  socialId?: string | null;

  @ApiProperty({ type: String, example: 'John' })
  @Index()
  @Column({ name: 'first_name', type: String, nullable: true })
  firstName: string | null;

  @ApiProperty({ type: String, example: 'Doe' })
  @Index()
  @Column({ name: 'last_name', type: String, nullable: true })
  lastName: string | null;

  @ApiProperty({ type: String, example: 'John Doe', nullable: true })
  @Index()
  @Column({ name: 'full_name', type: String, nullable: true })
  fullName: string | null;

  @ApiProperty({ type: () => FileEntity })
  @OneToOne(() => FileEntity, { eager: true })
  @JoinColumn({ name: 'photo_id' })
  photo?: FileEntity | null;

  @ApiProperty({
    type: String,
    example: 'https://lh3.googleusercontent.com/a/xyz=s96-c',
    nullable: true,
  })
  @Column({ name: 'avatar_url', type: 'text', nullable: true })
  avatarUrl?: string | null;

  @ApiProperty({ type: () => RoleEntity })
  @ManyToOne(() => RoleEntity, { eager: true })
  @JoinColumn({ name: 'role_id' })
  role?: RoleEntity | null;

  @ApiProperty({ type: () => StatusEntity })
  @ManyToOne(() => StatusEntity, { eager: true })
  @JoinColumn({ name: 'status_id' })
  status?: StatusEntity;

  @ApiProperty({ type: String, example: '0901234567' })
  @Column({ type: String, nullable: true })
  phone?: string | null;

  @ApiProperty({ type: String, example: '1995-10-25' })
  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate?: Date | null;

  @ApiProperty({ type: String, example: 'male' })
  @Column({ type: String, nullable: true })
  gender?: string | null;

  @ApiProperty({ type: Boolean, example: false })
  @Column({ name: 'is_onboarded', type: Boolean, default: false })
  isOnboarded: boolean;

  @ApiProperty({ type: String, example: 'FREE' })
  @Column({ name: 'subscription_tier', type: String, default: 'FREE' })
  subscriptionTier: string;

  @ApiProperty({ type: Number, example: 3 })
  @Column({ name: 'max_recipients_quota', type: Number, default: 3 })
  maxRecipientsQuota: number;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'otp_code', type: String, nullable: true })
  otpCode?: string | null;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'otp_expires_at', type: 'timestamptz', nullable: true })
  otpExpiresAt?: Date | null;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'otp_failed_attempts', type: 'int', default: 0 })
  otpFailedAttempts: number;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'otp_locked_until', type: 'timestamptz', nullable: true })
  otpLockedUntil?: Date | null;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'otp_resend_count', type: 'int', default: 0 })
  otpResendCount: number;

  @Exclude({ toPlainOnly: true })
  @Column({
    name: 'otp_resend_window_started_at',
    type: 'timestamptz',
    nullable: true,
  })
  otpResendWindowStartedAt?: Date | null;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'otp_last_sent_at', type: 'timestamptz', nullable: true })
  otpLastSentAt?: Date | null;

  @Exclude({ toPlainOnly: true })
  @Column({ name: 'password_reset_request_count', type: 'int', default: 0 })
  passwordResetRequestCount: number;

  @Exclude({ toPlainOnly: true })
  @Column({
    name: 'password_reset_window_started_at',
    type: 'timestamptz',
    nullable: true,
  })
  passwordResetWindowStartedAt?: Date | null;

  @Exclude({ toPlainOnly: true })
  @Column({
    name: 'password_reset_last_sent_at',
    type: 'timestamptz',
    nullable: true,
  })
  passwordResetLastSentAt?: Date | null;

  @ApiProperty({ type: String, example: 'GM0000045D7E5E', nullable: true })
  @Column({
    name: 'referred_by_code',
    type: String,
    length: 32,
    nullable: true,
  })
  referredByCode?: string | null;

  @ApiProperty()
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ApiProperty()
  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;

  @ApiProperty()
  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz' })
  deletedAt: Date;
}
