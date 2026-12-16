import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  RABBITMQ_QUEUES,
  RABBITMQ_ROUTING_KEYS,
  RabbitMqClientService,
  RabbitMqEnvelope,
} from '@app/common';
import { UsersService } from '../users/users.service';

export interface SubscriptionTierSyncPayload {
  orderCode?: string;
  paymentId?: string | null;
  subscriptionId?: number;
  userId: number;
  tier: 'FREE' | 'PLUS' | 'PRO';
  maxRecipientsQuota: number;
}

const ALLOWED_TIERS = new Set<'FREE' | 'PLUS' | 'PRO'>(['FREE', 'PLUS', 'PRO']);

@Injectable()
export class SubscriptionTierConsumer implements OnModuleInit {
  private readonly logger = new Logger(SubscriptionTierConsumer.name);
  private readonly inMemoryProcessed = new Set<string>();
  private schemaEnsured = false;

  constructor(
    private readonly rabbitMq: RabbitMqClientService,
    private readonly usersService: UsersService,
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitMq.registerConsumer<SubscriptionTierSyncPayload>({
      queue: RABBITMQ_QUEUES.USER_SUBSCRIPTION_TIER,
      dlq: RABBITMQ_QUEUES.USER_SUBSCRIPTION_TIER_DLQ,
      routingKey: RABBITMQ_ROUTING_KEYS.SUBSCRIPTION_TIER_SYNC,
      prefetch: 10,
      handler: (envelope) => this.handleEvent(envelope).then(() => undefined),
    });
  }

  async handleEvent(
    envelope: RabbitMqEnvelope<SubscriptionTierSyncPayload>,
  ): Promise<{ status: 'PROCESSED' | 'DUPLICATE_SKIPPED' }> {
    const payload = envelope.payload;
    if (!payload || typeof payload !== 'object') {
      throw new Error('INVALID_SUBSCRIPTION_TIER_PAYLOAD');
    }

    const userId = Number(payload.userId);
    const maxRecipientsQuota = Number(payload.maxRecipientsQuota);
    const tier = payload.tier;

    if (
      !Number.isInteger(userId) ||
      userId < 0 ||
      !ALLOWED_TIERS.has(tier) ||
      !Number.isInteger(maxRecipientsQuota) ||
      maxRecipientsQuota < 1
    ) {
      throw new Error(
        `INVALID_SUBSCRIPTION_TIER_FIELDS (userId=${String(payload.userId)}, tier=${String(tier)}, quota=${String(payload.maxRecipientsQuota)})`,
      );
    }

    const claimed = await this.claimEventKey(
      envelope.dedupeKey,
      envelope.eventType,
    );
    if (!claimed) {
      this.logger.log(
        `Skipped duplicate RabbitMQ event ${envelope.dedupeKey} for userId=${userId}`,
      );
      return { status: 'DUPLICATE_SKIPPED' };
    }

    try {
      if (userId === 0 && tier === 'FREE') {
        await this.usersService.updateDefaultFreeQuota(maxRecipientsQuota);
      } else {
        await this.usersService.updateSubscriptionTier(
          userId,
          tier,
          maxRecipientsQuota,
        );
      }

      this.logger.log(
        `Applied subscription tier via RabbitMQ: userId=${userId}, tier=${tier}, quota=${maxRecipientsQuota}, dedupeKey=${envelope.dedupeKey}`,
      );
      return { status: 'PROCESSED' };
    } catch (error: unknown) {
      await this.releaseEventKey(envelope.dedupeKey);
      throw error;
    }
  }

  private async ensureIdempotencyTable(): Promise<boolean> {
    if (!this.dataSource || !this.dataSource.isInitialized) {
      return false;
    }
    if (this.schemaEnsured) {
      return true;
    }
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS user_processed_event (
        event_key VARCHAR(255) PRIMARY KEY,
        event_type VARCHAR(100) NOT NULL,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    this.schemaEnsured = true;
    return true;
  }

  private async claimEventKey(
    eventKey: string,
    eventType: string,
  ): Promise<boolean> {
    const dbReady = await this.ensureIdempotencyTable();
    if (!dbReady || !this.dataSource) {
      if (this.inMemoryProcessed.has(eventKey)) {
        return false;
      }
      this.inMemoryProcessed.add(eventKey);
      return true;
    }

    const rows: unknown = await this.dataSource.query(
      `
      INSERT INTO user_processed_event (event_key, event_type)
      VALUES ($1, $2)
      ON CONFLICT (event_key) DO NOTHING
      RETURNING event_key
      `,
      [eventKey, eventType],
    );
    return Array.isArray(rows) && rows.length > 0;
  }

  private async releaseEventKey(eventKey: string): Promise<void> {
    if (!this.dataSource || !this.dataSource.isInitialized) {
      this.inMemoryProcessed.delete(eventKey);
      return;
    }
    try {
      await this.dataSource.query(
        'DELETE FROM user_processed_event WHERE event_key = $1',
        [eventKey],
      );
    } catch {
      // Best-effort cleanup
    }
  }
}
