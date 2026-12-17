import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as amqp from 'amqplib';
import type { Channel, ChannelModel, ConsumeMessage } from 'amqplib';

export const GIFTMATCH_EVENTS_EXCHANGE = 'giftmatch.events';
export const GIFTMATCH_DLX_EXCHANGE = 'giftmatch.dlx';

export const RABBITMQ_ROUTING_KEYS = {
  SUBSCRIPTION_TIER_SYNC: 'billing.subscription.tier.sync',
  BILLING_NOTIFICATION: 'billing.notification.dispatch',
} as const;

export const RABBITMQ_QUEUES = {
  USER_SUBSCRIPTION_TIER: 'user.subscription_tier.q',
  USER_SUBSCRIPTION_TIER_DLQ: 'user.subscription_tier.dlq',
  REMINDER_BILLING_NOTIFY: 'reminder.billing_notify.q',
  REMINDER_BILLING_NOTIFY_DLQ: 'reminder.billing_notify.dlq',
} as const;

export interface RabbitMqEnvelope<T = Record<string, unknown>> {
  eventId: string;
  eventType: string;
  dedupeKey: string;
  correlationId?: string | null;
  occurredAt: string;
  payload: T;
}

export interface RabbitMqConsumeOptions<T = Record<string, unknown>> {
  queue: string;
  dlq: string;
  routingKey: string;
  prefetch?: number;
  handler: (envelope: RabbitMqEnvelope<T>) => Promise<void>;
}

export interface RabbitMqHealthStatus {
  connected: boolean;
  enabled: boolean;
  exchange: string;
  dlx: string;
  activeConsumers: string[];
  publishedCount: number;
  consumedCount: number;
  deadLetteredCount: number;
  lastError: string | null;
}

interface RegisteredConsumer {
  queue: string;
  dlq: string;
  routingKey: string;
  prefetch: number;
  handler: (envelope: RabbitMqEnvelope<unknown>) => Promise<void>;
  bound: boolean;
}

@Injectable()
export class RabbitMqClientService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMqClientService.name);
  private connection: ChannelModel | null = null;
  private channel: Channel | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isConnecting = false;
  private isDestroyed = false;

  private readonly consumers = new Map<string, RegisteredConsumer>();
  private publishedCount = 0;
  private consumedCount = 0;
  private deadLetteredCount = 0;
  private lastError: string | null = null;

  private getRabbitMqUrl(): string {
    return process.env.RABBITMQ_URL?.trim() ?? '';
  }

  isEnabled(): boolean {
    const url = this.getRabbitMqUrl();
    if (!url) return false;
    if (
      process.env.NODE_ENV === 'test' &&
      process.env.RABBITMQ_ENABLE_IN_TEST !== 'true'
    ) {
      return false;
    }
    return true;
  }

  isConnected(): boolean {
    return this.connection !== null && this.channel !== null;
  }

  getStatus(): RabbitMqHealthStatus {
    return {
      connected: this.isConnected(),
      enabled: this.isEnabled(),
      exchange: GIFTMATCH_EVENTS_EXCHANGE,
      dlx: GIFTMATCH_DLX_EXCHANGE,
      activeConsumers: Array.from(this.consumers.values())
        .filter((consumer) => consumer.bound)
        .map((consumer) => consumer.queue),
      publishedCount: this.publishedCount,
      consumedCount: this.consumedCount,
      deadLetteredCount: this.deadLetteredCount,
      lastError: this.lastError,
    };
  }

  async onModuleInit(): Promise<void> {
    if (!this.isEnabled()) {
      return;
    }
    await this.connect();
  }

  async onModuleDestroy(): Promise<void> {
    this.isDestroyed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    for (const consumer of this.consumers.values()) {
      consumer.bound = false;
    }
    const activeChannel = this.channel;
    const activeConnection = this.connection;
    this.channel = null;
    this.connection = null;

    try {
      if (activeChannel) {
        await activeChannel.close();
      }
    } catch {
      // Ignore close errors during shutdown
    }

    try {
      if (activeConnection) {
        await activeConnection.close();
      }
    } catch {
      // Ignore close errors during shutdown
    }
  }

  private async connect(): Promise<void> {
    if (this.isDestroyed || this.isConnecting || !this.isEnabled()) {
      return;
    }
    const url = this.getRabbitMqUrl();
    if (!url) return;

    this.isConnecting = true;
    try {
      const conn = await amqp.connect(url);
      const ch = await conn.createChannel();

      await ch.assertExchange(GIFTMATCH_EVENTS_EXCHANGE, 'topic', {
        durable: true,
      });
      await ch.assertExchange(GIFTMATCH_DLX_EXCHANGE, 'direct', {
        durable: true,
      });

      conn.on('error', (err: Error) => {
        this.lastError = err.message;
        this.logger.warn(`RabbitMQ connection error: ${err.message}`);
      });

      conn.on('close', () => {
        this.handleDisconnect('RabbitMQ connection closed');
      });

      ch.on('error', (err: Error) => {
        this.lastError = err.message;
        this.logger.warn(`RabbitMQ channel error: ${err.message}`);
      });

      ch.on('close', () => {
        this.channel = null;
        for (const consumer of this.consumers.values()) {
          consumer.bound = false;
        }
      });

      this.connection = conn;
      this.channel = ch;
      this.lastError = null;
      this.logger.log(
        `Connected to RabbitMQ (exchange=${GIFTMATCH_EVENTS_EXCHANGE}, dlx=${GIFTMATCH_DLX_EXCHANGE})`,
      );

      for (const consumer of this.consumers.values()) {
        await this.bindConsumer(ch, consumer);
      }
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : 'RABBITMQ_CONNECT_FAILED';
      this.lastError = message;
      this.logger.warn(
        `RabbitMQ unavailable (${message}); keeping HTTP fallback and scheduling reconnect`,
      );
      this.scheduleReconnect();
    } finally {
      this.isConnecting = false;
    }
  }

  private handleDisconnect(reason: string): void {
    this.lastError = reason;
    this.channel = null;
    this.connection = null;
    for (const consumer of this.consumers.values()) {
      consumer.bound = false;
    }
    if (!this.isDestroyed) {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.isDestroyed || this.reconnectTimer || !this.isEnabled()) {
      return;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, 5000);
    this.reconnectTimer.unref();
  }

  publish<T>(
    routingKey: string,
    envelope: RabbitMqEnvelope<T>,
  ): Promise<boolean> {
    if (!this.channel) {
      return Promise.resolve(false);
    }

    try {
      const body = Buffer.from(JSON.stringify(envelope), 'utf8');
      const sent = this.channel.publish(
        GIFTMATCH_EVENTS_EXCHANGE,
        routingKey,
        body,
        {
          persistent: true,
          contentType: 'application/json',
          messageId: envelope.dedupeKey,
          headers: {
            'x-event-type': envelope.eventType,
            'x-idempotency-key': envelope.dedupeKey,
            ...(envelope.correlationId
              ? { 'x-request-id': envelope.correlationId }
              : {}),
          },
        },
      );
      if (sent) {
        this.publishedCount += 1;
      }
      return Promise.resolve(sent);
    } catch (error: unknown) {
      this.lastError =
        error instanceof Error ? error.message : 'RABBITMQ_PUBLISH_FAILED';
      return Promise.resolve(false);
    }
  }

  async registerConsumer<T>(options: RabbitMqConsumeOptions<T>): Promise<void> {
    const consumer: RegisteredConsumer = {
      queue: options.queue,
      dlq: options.dlq,
      routingKey: options.routingKey,
      prefetch: options.prefetch ?? 10,
      handler: (envelope: RabbitMqEnvelope<unknown>) =>
        options.handler(envelope as RabbitMqEnvelope<T>),
      bound: false,
    };
    this.consumers.set(options.queue, consumer);

    if (this.channel) {
      await this.bindConsumer(this.channel, consumer);
    }
  }

  private async bindConsumer(
    channel: Channel,
    consumer: RegisteredConsumer,
  ): Promise<void> {
    if (consumer.bound) {
      return;
    }

    await channel.assertQueue(consumer.dlq, { durable: true });
    await channel.bindQueue(consumer.dlq, GIFTMATCH_DLX_EXCHANGE, consumer.dlq);

    await channel.assertQueue(consumer.queue, {
      durable: true,
      arguments: {
        'x-dead-letter-exchange': GIFTMATCH_DLX_EXCHANGE,
        'x-dead-letter-routing-key': consumer.dlq,
      },
    });
    await channel.bindQueue(
      consumer.queue,
      GIFTMATCH_EVENTS_EXCHANGE,
      consumer.routingKey,
    );
    await channel.prefetch(consumer.prefetch);

    await channel.consume(consumer.queue, (msg: ConsumeMessage | null) => {
      if (!msg) return;
      void this.handleDelivery(channel, consumer, msg);
    });

    consumer.bound = true;
    this.logger.log(
      `Bound RabbitMQ consumer: queue=${consumer.queue}, routingKey=${consumer.routingKey}, dlq=${consumer.dlq}`,
    );
  }

  private async handleDelivery(
    channel: Channel,
    consumer: RegisteredConsumer,
    msg: ConsumeMessage,
  ): Promise<void> {
    const outcome = await this.processRawMessage(msg.content, consumer.handler);
    if (outcome === 'ACK') {
      channel.ack(msg);
      return;
    }
    channel.nack(msg, false, false);
  }

  async processRawMessage<T = Record<string, unknown>>(
    rawContent: Buffer,
    handler: (envelope: RabbitMqEnvelope<T>) => Promise<void>,
  ): Promise<'ACK' | 'NACK_DLQ'> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent.toString('utf8'));
    } catch (error: unknown) {
      this.deadLetteredCount += 1;
      this.lastError =
        error instanceof Error ? error.message : 'INVALID_JSON_ENVELOPE';
      this.logger.warn(
        `Dead-lettering malformed JSON message: ${this.lastError}`,
      );
      return 'NACK_DLQ';
    }

    if (!this.isValidEnvelope<T>(parsed)) {
      this.deadLetteredCount += 1;
      this.lastError = 'INVALID_RABBITMQ_ENVELOPE';
      this.logger.warn(
        'Dead-lettering message missing required envelope fields (eventType/dedupeKey)',
      );
      return 'NACK_DLQ';
    }

    try {
      await handler(parsed);
      this.consumedCount += 1;
      return 'ACK';
    } catch (error: unknown) {
      this.deadLetteredCount += 1;
      this.lastError =
        error instanceof Error ? error.message : 'CONSUMER_HANDLER_FAILED';
      this.logger.error(
        `Dead-lettering message (${parsed.eventType}, dedupeKey=${parsed.dedupeKey}): ${this.lastError}`,
      );
      return 'NACK_DLQ';
    }
  }

  private isValidEnvelope<T>(value: unknown): value is RabbitMqEnvelope<T> {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    const candidate = value as Partial<RabbitMqEnvelope<T>>;
    return (
      typeof candidate.eventType === 'string' &&
      candidate.eventType.trim().length > 0 &&
      typeof candidate.dedupeKey === 'string' &&
      candidate.dedupeKey.trim().length > 0 &&
      'payload' in candidate
    );
  }
}
