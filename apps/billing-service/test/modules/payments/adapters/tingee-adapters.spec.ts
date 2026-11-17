import {
  BadGatewayException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { buildTingeeConfig } from '../../../../src/config/tingee.config';
import {
  TINGEE_CLIENT,
  TingeeClient,
} from '../../../../src/modules/tingee/tingee.client';
import { TingeeTransportError } from '../../../../src/modules/tingee/tingee.errors';
import {
  TINGEE_HTTP_TRANSPORT,
  TingeeHttpRequest,
  TingeeHttpResponse,
  TingeeHttpTransport,
} from '../../../../src/modules/tingee/tingee-http.transport';
import { PaymentAdaptersModule } from '../../../../src/modules/payments/adapters/payment-adapters.module';
import { TingeeDirectDebitAdapter } from '../../../../src/modules/payments/adapters/tingee-direct-debit.adapter';
import { TingeePaymentGatewayAdapter } from '../../../../src/modules/payments/adapters/tingee-payment-gateway.adapter';

jest.setTimeout(120000);

const TEST_SECRET = 'tingee-adapter-test-secret-0123456789';

class QueueTransport implements TingeeHttpTransport {
  readonly requests: TingeeHttpRequest[] = [];
  constructor(private readonly queue: Array<TingeeHttpResponse | Error>) {}
  send(request: TingeeHttpRequest): Promise<TingeeHttpResponse> {
    this.requests.push(request);
    const next = this.queue.shift();
    if (next === undefined) return Promise.reject(new Error('empty queue'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}

const okBody = (data: unknown): TingeeHttpResponse => ({
  status: 200,
  bodyText: JSON.stringify({ code: '00', message: 'Success', data }),
});

function clientWith(
  transport: TingeeHttpTransport,
  configured = true,
): TingeeClient {
  const config = buildTingeeConfig(
    configured
      ? {
          NODE_ENV: 'test',
          TINGEE_CLIENT_ID: 'adapter-client-id',
          TINGEE_SECRET_TOKEN: TEST_SECRET,
          TINGEE_MAX_RETRIES: '0',
        }
      : { NODE_ENV: 'test' },
  );
  return new TingeeClient(config, transport, {
    sleep: () => Promise.resolve(),
    logger: { log: jest.fn(), warn: jest.fn(), error: jest.fn() },
  });
}

describe('Tingee payment adapters', () => {
  it('should create gateway link as PENDING (link is not a payment)', async () => {
    const transport = new QueueTransport([okBody('https://pay.tingee.vn/c/1')]);
    const adapter = new TingeePaymentGatewayAdapter(clientWith(transport));
    const result = await adapter.createPaymentLink({
      orderCode: 'GM-ORD-1',
      amount: 49000,
      description: 'GiftMatch PLUS',
    });
    expect(result).toMatchObject({
      provider: 'TINGEE',
      environment: 'uat',
      status: 'PENDING',
      checkoutUrl: 'https://pay.tingee.vn/c/1',
      providerOrderRef: 'GM-ORD-1',
    });
    expect(JSON.parse(transport.requests[0].bodyText ?? '{}')).toMatchObject({
      requestId: 'GM-ORD-1',
      orderId: 'GM-ORD-1',
    });
  });

  it('should fail closed with 503 when Tingee is not configured', async () => {
    const transport = new QueueTransport([]);
    const adapter = new TingeePaymentGatewayAdapter(
      clientWith(transport, false),
    );
    expect(adapter.isConfigured).toBe(false);
    await expect(
      adapter.createPaymentLink({
        orderCode: 'o',
        amount: 1000,
        description: 'd',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(transport.requests).toHaveLength(0);
  });

  it('should map business error to 502 and timeout to 504 without leaking secrets', async () => {
    const adapter = new TingeeDirectDebitAdapter(
      clientWith(
        new QueueTransport([
          {
            status: 200,
            bodyText: '{"code":"12","message":"Subscription not found"}',
          },
          new TingeeTransportError('TIMEOUT'),
        ]),
      ),
    );
    const rejected = await adapter
      .getSubscriptionStatus({ requestId: 'q1', subscriptionId: 's' })
      .catch((e: unknown) => e);
    expect(rejected).toBeInstanceOf(BadGatewayException);
    expect((rejected as BadGatewayException).getResponse()).toMatchObject({
      errorCode: 'PAYMENT_PROVIDER_REJECTED',
      providerCode: '12',
    });
    const timedOut = await adapter
      .getSubscriptionStatus({ requestId: 'q2', subscriptionId: 's' })
      .catch((e: unknown) => e);
    expect(timedOut).toBeInstanceOf(GatewayTimeoutException);
    expect(
      JSON.stringify((timedOut as GatewayTimeoutException).getResponse()),
    ).not.toContain(TEST_SECRET);
  });

  it('should charge safely through direct debit adapter with reconcile on ambiguity', async () => {
    const transport = new QueueTransport([
      { status: 503, bodyText: '' },
      okBody({ transactionId: 'tx-1', status: 'PENDING', amount: 49000 }),
    ]);
    const adapter = new TingeeDirectDebitAdapter(clientWith(transport));
    const result = await adapter.chargeSafely({
      requestId: 'GM-DD-1-1',
      subscriptionId: 'sub-1',
      tokenRef: 'tok-1',
      amount: 49000,
      description: 'GiftMatch',
    });
    expect(result).toMatchObject({
      outcome: 'RECONCILED',
      requiresReconciliation: true,
      transaction: { status: 'PENDING' },
    });
    expect(
      transport.requests.filter((r) => r.url.includes('/payment-bill')),
    ).toHaveLength(1);
  });

  it('should wire adapters through Nest DI with typed config and mock transport', async () => {
    const transport = new QueueTransport([
      okBody('https://pay.tingee.vn/c/di'),
    ]);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              tingee: buildTingeeConfig({
                NODE_ENV: 'test',
                TINGEE_CLIENT_ID: 'di-client-id',
                TINGEE_SECRET_TOKEN: TEST_SECRET,
              }),
            }),
          ],
        }),
        PaymentAdaptersModule,
      ],
    })
      .overrideProvider(TINGEE_HTTP_TRANSPORT)
      .useValue(transport)
      .compile();
    const client = moduleRef.get<TingeeClient>(TINGEE_CLIENT);
    expect(client.isConfigured).toBe(true);
    const adapter = moduleRef.get(TingeePaymentGatewayAdapter);
    const res = await adapter.createPaymentLink({
      orderCode: 'GM-DI-1',
      amount: 1000,
      description: 'd',
    });
    expect(res.checkoutUrl).toBe('https://pay.tingee.vn/c/di');
    await moduleRef.close();
  });
});
