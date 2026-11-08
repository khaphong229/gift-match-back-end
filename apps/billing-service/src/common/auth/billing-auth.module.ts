import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';

/**
 * Cung cấp JwtService cho các guard xác thực trong từng feature module.
 * Secret được truyền ở mỗi lần verify (BillingJwtAuthGuard) từ ConfigService typed.
 */
@Module({
  imports: [JwtModule.register({})],
  exports: [JwtModule],
})
export class BillingAuthModule {}
