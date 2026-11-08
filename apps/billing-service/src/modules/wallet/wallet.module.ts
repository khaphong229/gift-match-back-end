import { Module } from '@nestjs/common';
import { BillingAuthModule } from '../../common/auth/billing-auth.module';
import { WalletController } from './wallet.controller';
import { WalletService } from './wallet.service';

/** M10: ví Gift Coin, điểm danh, trừ/hoàn Coin (SERVICE), sự kiện nội bộ. */
@Module({
  imports: [BillingAuthModule],
  controllers: [WalletController],
  providers: [WalletService],
  exports: [WalletService],
})
export class WalletModule {}
