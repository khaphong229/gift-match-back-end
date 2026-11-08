import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import {
  DbNumericValue,
  integerNumericTransformer,
  toSafeInteger,
} from '../../../common/utils/numeric.transformer';
import { UserWalletEntity } from './user-wallet.entity';

/**
 * Bảng `coin_ledger` (billing_db) — sổ cái Coin bất biến.
 * - `id` BIGSERIAL: driver `pg` trả string; transformer chỉ đổi sang number khi an toàn.
 * - `idempotency_key` UNIQUE: chống cộng/trừ trùng.
 * - CHECK amount <> 0, balance_after >= 0.
 */
@Entity({ name: 'coin_ledger' })
@Unique('coin_ledger_idempotency_key_key', ['idempotencyKey'])
@Check('coin_ledger_amount_check', '"amount" <> 0')
@Check('coin_ledger_balance_after_check', '"balance_after" >= 0')
export class CoinLedgerEntity {
  @PrimaryColumn({
    name: 'id',
    type: 'bigint',
    generated: 'increment',
    transformer: integerNumericTransformer,
    primaryKeyConstraintName: 'coin_ledger_pkey',
  })
  id: DbNumericValue;

  @Column({ name: 'user_id', type: 'integer' })
  userId: number;

  @ManyToOne(() => UserWalletEntity, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    referencedColumnName: 'userId',
    foreignKeyConstraintName: 'coin_ledger_user_id_fkey',
  })
  wallet?: UserWalletEntity;

  /** Số Coin thay đổi (dương = cộng, âm = trừ), khác 0. */
  @Column({ name: 'amount', type: 'integer' })
  amount: number;

  @Column({ name: 'balance_after', type: 'integer' })
  balanceAfter: number;

  @Column({ name: 'reason_code', type: 'varchar', length: 40 })
  reasonCode: string;

  @Column({ name: 'ref_type', type: 'varchar', length: 40, nullable: true })
  refType: string | null;

  @Column({ name: 'ref_id', type: 'varchar', length: 64, nullable: true })
  refId: string | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 128 })
  idempotencyKey: string;

  @Column({
    name: 'description',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  description: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

/**
 * Hợp đồng API cũ trả `ledgerId: number`. Chuyển đổi KHÔNG làm tròn:
 * nếu id vượt Number.MAX_SAFE_INTEGER sẽ ném lỗi thay vì trả số sai.
 */
export function toLedgerIdContract(id: DbNumericValue): number {
  return toSafeInteger(id, 'ledgerId');
}
