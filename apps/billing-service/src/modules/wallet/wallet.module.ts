import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { AdminRewardVideoController } from './admin-reward-video.controller';
import { CoinLedgerService } from './coin-ledger.service';
import { RecipientCompletedConsumerAdapter } from './recipient-completed-consumer.adapter';
import { ReferralController } from './referral.controller';
import { RewardVideoController } from './reward-video.controller';
import { WalletController } from './wallet.controller';
import { WalletRepository } from './wallet.repository';
import { WalletService } from './wallet.service';

/**
 * M10: ví Gift Coin (billing_db), điểm danh, trừ/hoàn Coin (SERVICE), sự kiện nội bộ, quản trị/nhận thưởng video và chương trình giới thiệu.
 * CoinLedgerService và RecipientCompletedConsumerAdapter được export để các module/consumer khác dùng chung.
 */
@Module({
  imports: [BillingAuthModule],
  controllers: [
    WalletController,
    AdminRewardVideoController,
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
