import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { RabbitMqClientService, ResilientHttpService } from '@app/common';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { ReminderStore } from '../../core/reminder-store.service';
import { ReminderPersistence } from '../../database/reminder-persistence';

@ApiTags('Health')
@Controller()
export class ReminderHealthController {
  constructor(
    private readonly configService: ConfigService<ReminderConfig, true>,
    private readonly store: ReminderStore,
    private readonly persistence: ReminderPersistence,
    private readonly resilientHttp: ResilientHttpService,
    private readonly rabbitMq: RabbitMqClientService,
  ) {}

  @Get('health')
  @ApiOperation({
    summary:
      'Healthcheck SVC-4: trạng thái DB, lần ghi gần nhất, circuit breaker',
  })
  async health() {
    const persistence = this.persistence.status();
    const databaseUp = await this.persistence.ping();
    const { name } = this.configService.get('database', { infer: true });
    return {
      status: databaseUp && persistence.ready ? 'ok' : 'degraded',
      service: 'reminder-service (SVC-4)',
      owner: 'Hòa',
      database: {
        name,
        storage: persistence.mode,
        up: databaseUp,
        ready: persistence.ready,
        hydratedFrom: persistence.hydratedFrom,
        lastFlushAt: persistence.lastFlushAt,
        lastFlushDurationMs: persistence.lastFlushDurationMs,
        pendingFailures: persistence.pendingFailures,
        lastError: persistence.lastError,
      },
      store: this.store.stats(),
      circuitBreakers: this.resilientHttp.getAllCircuitStatuses(),
      rabbitMq: this.rabbitMq.getStatus(),
      timestamp: new Date().toISOString(),
    };
  }
}
