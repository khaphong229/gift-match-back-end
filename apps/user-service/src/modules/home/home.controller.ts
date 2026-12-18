import { Controller, Get, Optional } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RabbitMqClientService } from '@app/common';

import { HomeService } from './home.service';

@ApiTags('Home & Health')
@Controller()
export class HomeController {
  constructor(
    private readonly service: HomeService,
    @Optional() private readonly rabbitMq?: RabbitMqClientService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Kiểm tra trạng thái dịch vụ & thông tin ứng dụng' })
  appInfo() {
    return this.service.appInfo();
  }

  @Get('health')
  @ApiOperation({
    summary: 'Healthcheck chuẩn cho SVC-1 (User & CRM Service)',
  })
  healthCheck() {
    return {
      status: 'ok',
      service: 'user-service (SVC-1)',
      owner: 'Tú',
      database: process.env.DATABASE_NAME ?? 'user_db',
      ...(this.rabbitMq ? { rabbitMq: this.rabbitMq.getStatus() } : {}),
      timestamp: new Date().toISOString(),
    };
  }
}
