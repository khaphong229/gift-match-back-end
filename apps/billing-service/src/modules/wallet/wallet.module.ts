import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { CoinLedgerService } from './coin-ledger.service';
import { WalletController } from './wallet.controller';
import { WalletRepository } from './wallet.repository';
import { WalletService } from './wallet.service';

/**
 * M10: ví Gift Coin (billing_db), điểm danh, trừ/hoàn Coin (SERVICE), sự kiện nội bộ.
 * CoinLedgerService được export để các module khác (thưởng, rút tiền...) dùng chung một điểm ghi sổ cái.
 */
@Module({
  imports: [BillingAuthModule],
  controllers: [WalletController],
  providers: [WalletService, CoinLedgerService, WalletRepository],
  exports: [WalletService, CoinLedgerService],
})
export class WalletModule {}
