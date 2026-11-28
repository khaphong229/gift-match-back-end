import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { PaymentAdaptersModule } from '../payments/adapters/payment-adapters.module';
import { PayosModule } from '../payos/payos.module';
import { AdminCoinGovernanceController } from './admin-coin-governance.controller';
import { AdminLuckySpinController } from './admin-lucky-spin.controller';
import { AdminRewardVideoController } from './admin-reward-video.controller';
import { AdminVoucherController } from './admin-voucher.controller';
import { AdminWithdrawalController } from './admin-withdrawal.controller';
import {
  BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
  BankAccountVerificationService,
  FetchBankAccountLookupHttpTransport,
} from './bank-account-verification.service';
import {
  CLOUDINARY_HTTP_TRANSPORT,
  FetchCloudinaryHttpTransport,
} from './cloudinary/cloudinary-http.transport';
import { CloudinaryVideoService } from './cloudinary/cloudinary-video.service';
import { CoinLedgerService } from './coin-ledger.service';
import { PayosPayoutWebhookController } from './payos-payout-webhook.controller';
import { RecipientCompletedConsumerAdapter } from './recipient-completed-consumer.adapter';
import { ReferralController } from './referral.controller';
import { RewardVideoController } from './reward-video.controller';
import { VoucherController } from './voucher.controller';
import { WalletController } from './wallet.controller';
import { WalletRepository } from './wallet.repository';
import { WalletService } from './wallet.service';

/**
 * M10: ví Gift Coin (billing_db), điểm danh, trừ/hoàn Coin (SERVICE), sự kiện nội bộ, quản trị/nhận thưởng video, chương trình giới thiệu, rút tiền (kèm chi hộ tự động payOS Payout & tra cứu VietQR) và voucher.
 * CoinLedgerService và RecipientCompletedConsumerAdapter được export để các module/consumer khác dùng chung.
 */
@Module({
  imports: [BillingAuthModule, PaymentAdaptersModule, PayosModule],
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
    PayosPayoutWebhookController,
  ],
  providers: [
    WalletService,
    CoinLedgerService,
    WalletRepository,
    RecipientCompletedConsumerAdapter,
    {
      provide: CLOUDINARY_HTTP_TRANSPORT,
      useClass: FetchCloudinaryHttpTransport,
    },
    CloudinaryVideoService,
    {
      provide: BANK_ACCOUNT_LOOKUP_HTTP_TRANSPORT,
      useClass: FetchBankAccountLookupHttpTransport,
    },
    BankAccountVerificationService,
  ],
  exports: [
    WalletService,
    CoinLedgerService,
    RecipientCompletedConsumerAdapter,
    CloudinaryVideoService,
    BankAccountVerificationService,
  ],
})
export class WalletModule {}
