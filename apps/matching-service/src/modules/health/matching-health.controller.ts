import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResilientHttpService } from '@app/common';

@Controller()
export class MatchingHealthController {
  constructor(private readonly resilientHttp: ResilientHttpService) {}

  @Get('health')
  @ApiTags('Health')
  @ApiOperation({
    summary:
      'Healthcheck chuẩn cho SVC-3 (Matching Service) kèm trạng thái Circuit Breaker',
  })
  health() {
    return {
      status: 'ok',
      service: 'matching-service (SVC-3)',
      owner: 'Minh',
      database: process.env.MATCHING_DATABASE_NAME ?? 'matching_db',
      circuitBreakers: this.resilientHttp.getAllCircuitStatuses(),
      timestamp: new Date().toISOString(),
    };
  }
}
