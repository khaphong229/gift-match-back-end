import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { AdminCoinGovernanceController } from './admin-coin-governance.controller';
import { AdminLuckySpinController } from './admin-lucky-spin.controller';
import { AdminRewardVideoController } from './admin-reward-video.controller';
import { AdminVoucherController } from './admin-voucher.controller';
import { AdminWithdrawalController } from './admin-withdrawal.controller';
import { CoinLedgerService } from './coin-ledger.service';
import { RecipientCompletedConsumerAdapter } from './recipient-completed-consumer.adapter';
import { ReferralController } from './referral.controller';
import { RewardVideoController } from './reward-video.controller';
import { VoucherController } from './voucher.controller';
import { WalletController } from './wallet.controller';
import { WalletRepository } from './wallet.repository';
import { WalletService } from './wallet.service';

/**
 * M10: ví Gift Coin (billing_db), điểm danh, trừ/hoàn Coin (SERVICE), sự kiện nội bộ, quản trị/nhận thưởng video, chương trình giới thiệu, rút tiền và voucher.
 * CoinLedgerService và RecipientCompletedConsumerAdapter được export để các module/consumer khác dùng chung.
 */
@Module({
  imports: [BillingAuthModule],
  controllers: [
    WalletController,
    AdminCoinGovernanceController,
    AdminLuckySpinController,
    AdminRewardVideoController,
    AdminWithdrawalController,
    AdminVoucherController,
    VoucherController,
    RewardVideoController,
    ReferralController,
  ],
  providers: [
    WalletService,
    CoinLedgerService,
    WalletRepository,
    RecipientCompletedConsumerAdapter,
  ],
  exports: [
    WalletService,
    CoinLedgerService,
    RecipientCompletedConsumerAdapter,
  ],
})
export class WalletModule {}
