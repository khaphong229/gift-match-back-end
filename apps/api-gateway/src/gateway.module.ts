import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ResilientHttpService } from '@app/common';
import { GatewayController } from './gateway.controller';

@Module({
  imports: [JwtModule.register({})],
  controllers: [GatewayController],
  providers: [ResilientHttpService],
})
export class GatewayModule {}
