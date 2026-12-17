import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { DEFAULT_DEMO_USER_ID } from '../../common/constants/reminder.constants';
import { toOptionalInt } from '../../common/utils/query.util';
import {
  SubscribePushDto,
  UnsubscribePushDto,
} from './dto/push-subscription.dto';
import { PushSubscriptionService } from './push-subscription.service';

/** /api/v1/notifications/push — đăng ký Web Push của trình duyệt */
@ApiTags('Web Push (M06)')
@Controller({ path: 'notifications/push', version: '1' })
export class PushController {
  constructor(private readonly pushService: PushSubscriptionService) {}

  @Get('subscriptions')
  @ApiOperation({
    summary:
      'M06: Lấy danh sách các đăng ký Web Push đang hoạt động của người dùng',
  })
  getPushSubscriptions(@Query('userId') userId?: string) {
    return this.pushService.listActive(
      toOptionalInt(userId) ?? DEFAULT_DEMO_USER_ID,
    );
  }

  @Get('public-key')
  @ApiOperation({
    summary: 'M06: Lấy VAPID Public Key để Frontend đăng ký Web Push',
  })
  getVapidPublicKey() {
    return this.pushService.getPublicKey();
  }

  @Post('subscribe')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M06: Lưu Web Push Subscription của trình duyệt (410 PUSH_SUBSCRIPTION_GONE nếu endpoint đã hết hạn)',
  })
  subscribePush(
    @Body() dto: SubscribePushDto,
    @Query('userId') userId?: string,
    @Query('email') email?: string,
  ) {
    return this.pushService.subscribe(
      dto,
      toOptionalInt(userId) ?? DEFAULT_DEMO_USER_ID,
      email,
    );
  }

  @Post('unsubscribe')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'M06: Hủy đăng ký Web Push của thiết bị' })
  unsubscribePush(@Body() dto: UnsubscribePushDto) {
    return this.pushService.unsubscribe(dto);
  }
}
