import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthRateLimitEntity } from './entities/auth-rate-limit.entity';
import { AuthRateLimitService } from './auth-rate-limit.service';

@Module({
  imports: [TypeOrmModule.forFeature([AuthRateLimitEntity])],
  providers: [AuthRateLimitService],
  exports: [AuthRateLimitService],
})
export class AuthRateLimitModule {}
