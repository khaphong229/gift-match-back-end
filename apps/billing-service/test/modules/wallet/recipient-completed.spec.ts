import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { BillingAuthModule } from '../../../src/common/auth/billing-auth.module';
import {
  ADMIN_1,
  bearer,
  createBillingTestApp,
  createInMemoryWalletDataSource,
  MATCHING_SERVICE_HEADERS,
  TEST_USER_SVC_TOKEN,
  USER_7,
  USER_SERVICE_HEADERS,
} from '../../billing-test-app';
import { RecipientCompletedConsumerAdapter } from '../../../src/modules/wallet/recipient-completed-consumer.adapter';
import { WalletModule } from '../../../src/modules/wallet/wallet.module';

describe('Recipient Profile Complete Reward (+50 Coin, M10 <-> SVC-1 contract & invariants)', () => {
  let app: INestApplication;
  let sharedDataSource: DataSource;
  let consumerAdapter: RecipientCompletedConsumerAdapter;

  beforeEach(async () => {
    sharedDataSource = createInMemoryWalletDataSource([
      {
        user_id: 1,
        coin_balance: 120,
        locked_coin: 0,
        available_coin: 120,
        current_streak: 2,
        last_checkin_date: null,
      },
      {
        user_id: 7,
        coin_balance: 50,
        locked_coin: 0,
        available_coin: 50,
        current_streak: 1,
        last_checkin_date: null,
      },
    ]);
    const testApp = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource: sharedDataSource,
    });
    app = testApp.app;
    consumerAdapter = app.get(RecipientCompletedConsumerAdapter);
  });

  afterEach(async () => {
    await app.close();
  });

  it('should credit once (+50 Coin RECIPIENT_COMPLETE for a unique userId + recipientId pair, even for a new wallet)', async () => {
    const server = app.getHttpServer();

    // 1. User 1 đã có ví 120 Coin -> nhận +50 Coin khi hoàn thiện hồ sơ người nhận #10
    const res1 = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 10,
        idempotencyKey: 'recipient-complete-1-10',
      })
      .expect(200);

    expect(res1.body).toEqual({
      status: 'REWARDED_50_COINS',
      ledgerId: expect.any(Number),
      balanceAfter: 170,
    });

    // 2. Cùng User 1 hoàn thiện thêm hồ sơ người nhận KHÁC (#11) -> vẫn được +50 Coin cho cặp mới (1, 11)
    const res2 = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 11,
        idempotencyKey: 'recipient-complete-1-11',
      })
      .expect(200);

    expect(res2.body).toEqual({
      status: 'REWARDED_50_COINS',
      ledgerId: expect.any(Number),
      balanceAfter: 220,
    });

    // 3. User 99 chưa từng có ví -> tự khởi tạo ví 0 Coin và cộng +50 Coin qua consumer adapter
    const brokerAck = await consumerAdapter.consume({
      messageId: 'msg-99-500',
      routingKey: 'recipient.profile.completed',
      sourceService: 'user-service',
      serviceToken: TEST_USER_SVC_TOKEN,
      payload: {
        userId: 99,
        recipientId: 500,
        idempotencyKey: 'rmq-recipient-complete-99-500',
      },
    });
    expect(brokerAck).toEqual({
      action: 'ACK',
      result: {
        status: 'REWARDED_50_COINS',
        ledgerId: expect.any(Number),
        balanceAfter: 50,
      },
    });

    // Kiểm tra lịch sử sổ cái của User 1 có đúng 2 bản ghi RECIPIENT_COMPLETE (+50 Coin mỗi bản ghi)
    const walletRes = await request(server)
      .get('/api/v1/wallet')
      .set('Authorization', bearer({ id: 1, role: { id: 2 }, sessionId: 1 }))
      .expect(200);
    expect(walletRes.body.coinBalance).toBe(220);
    expect(walletRes.body.ledgers).toHaveLength(2);
    expect(walletRes.body.ledgers[0]).toMatchObject({
      userId: 1,
      amount: 50,
      balanceAfter: 170,
      reasonCode: 'RECIPIENT_COMPLETE',
      refId: '10',
    });
    expect(walletRes.body.ledgers[1]).toMatchObject({
      userId: 1,
      amount: 50,
      balanceAfter: 220,
      reasonCode: 'RECIPIENT_COMPLETE',
      refId: '11',
    });
  });

  it('should ignore duplicate (same idempotencyKey replay AND different idempotencyKey across HTTP + RabbitMQ for the same userId + recipientId)', async () => {
    const server = app.getHttpServer();

    // Lần 1 qua HTTP từ SVC-1: cộng +50 Coin (120 -> 170)
    const first = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 25,
        idempotencyKey: 'http-recipient-complete-1-25',
      })
      .expect(200);

    expect(first.body).toEqual({
      status: 'REWARDED_50_COINS',
      ledgerId: expect.any(Number),
      balanceAfter: 170,
    });

    // Lần 2: Replay đúng cùng idempotencyKey qua HTTP -> 200 OK IGNORED_DUPLICATE_IDEMPOTENT
    const sameKeyReplay = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 25,
        idempotencyKey: 'http-recipient-complete-1-25',
      })
      .expect(200);

    expect(sameKeyReplay.body).toEqual({
      status: 'IGNORED_DUPLICATE_IDEMPOTENT',
      ledgerId: first.body.ledgerId,
      balanceAfter: 170,
    });

    // Lần 3: Cùng cặp (userId=1, recipientId=25) nhưng gửi lại bằng idempotencyKey MỚI qua HTTP -> vẫn IGNORED_DUPLICATE_IDEMPOTENT, không cộng lần 2
    const differentKeyHttp = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 25,
        idempotencyKey: 'http-recipient-complete-1-25-retry-new-key',
      })
      .expect(200);

    expect(differentKeyHttp.body).toEqual({
      status: 'IGNORED_DUPLICATE_IDEMPOTENT',
      ledgerId: first.body.ledgerId,
      balanceAfter: 170,
    });

    // Lần 4: Cùng cặp (userId=1, recipientId=25) nhưng đến từ kênh RabbitMQ consumer adapter với key khác -> vẫn ACK + IGNORED_DUPLICATE_IDEMPOTENT
    const brokerDuplicate = await consumerAdapter.consume({
      messageId: 'rmq-msg-1-25',
      routingKey: 'recipient.profile.completed',
      sourceService: 'user-service',
      serviceToken: TEST_USER_SVC_TOKEN,
      payload: {
        userId: 1,
        recipientId: 25,
        idempotencyKey: 'rmq-delivery-1-25-distinct-key',
      },
    });
    expect(brokerDuplicate).toEqual({
      action: 'ACK',
      result: {
        status: 'IGNORED_DUPLICATE_IDEMPOTENT',
        ledgerId: first.body.ledgerId,
        balanceAfter: 170,
      },
    });

    // Lần 5: 8 request đồng thời cho cặp mới (userId=7, recipientId=88) với cả cùng key lẫn khác key -> chỉ 1 lần REWARDED_50_COINS, 7 lần IGNORED_DUPLICATE_IDEMPOTENT
    const concurrentDeliveries = await Promise.all(
      Array.from({ length: 8 }, (_, idx) =>
        request(server)
          .post('/api/v1/wallet/events/recipient-completed')
          .set(USER_SERVICE_HEADERS)
          .send({
            userId: 7,
            recipientId: 88,
            idempotencyKey:
              idx < 4
                ? 'conc-recipient-7-88-shared'
                : `conc-recipient-7-88-distinct-${idx}`,
          }),
      ),
    );
    for (const res of concurrentDeliveries) {
      expect(res.status).toBe(200);
      expect(res.body.balanceAfter).toBe(100);
    }
    expect(
      concurrentDeliveries.filter((r) => r.body.status === 'REWARDED_50_COINS'),
    ).toHaveLength(1);
    expect(
      concurrentDeliveries.filter(
        (r) => r.body.status === 'IGNORED_DUPLICATE_IDEMPOTENT',
      ),
    ).toHaveLength(7);

    // Lần 6: Tái sử dụng idempotencyKey của (1, 25) cho một recipientId khác (1, 999) -> 409 IDEMPOTENCY_KEY_REUSED
    const reusedKeyConflict = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 999,
        idempotencyKey: 'http-recipient-complete-1-25',
      })
      .expect(409);

    expect(reusedKeyConflict.body).toMatchObject({
      errorCode: 'IDEMPOTENCY_KEY_REUSED',
    });
  });

  it('should reject untrusted source (spoofed client/admin JWT, wrong internal service, invalid token, and block simulatePoisonMessage in production)', async () => {
    const server = app.getHttpServer();

    // 1. Không gửi credential nội bộ khi môi trường yêu cầu xác thực service
    const strictApp = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource: sharedDataSource,
      env: {
        NODE_ENV: 'production',
        BILLING_ALLOW_LEGACY_UNAUTHENTICATED_SERVICE_CALLS: 'false',
      },
    });
    const strictServer = strictApp.app.getHttpServer();

    await request(strictServer)
      .post('/api/v1/wallet/events/recipient-completed')
      .send({
        userId: 7,
        recipientId: 10,
        idempotencyKey: 'spoof-no-auth',
      })
      .expect(401);

    // 2. Client mang USER JWT hoặc ADMIN JWT cố giả mạo event cộng Coin -> 401
    await request(strictServer)
      .post('/api/v1/wallet/events/recipient-completed')
      .set('Authorization', bearer(USER_7))
      .send({
        userId: 7,
        recipientId: 10,
        idempotencyKey: 'spoof-user-jwt',
      })
      .expect(401);

    await request(strictServer)
      .post('/api/v1/wallet/events/recipient-completed')
      .set('Authorization', bearer(ADMIN_1))
      .send({
        userId: 1,
        recipientId: 10,
        idempotencyKey: 'spoof-admin-jwt',
      })
      .expect(401);

    // 3. Service nội bộ khác (`matching-service`) không nằm trong whitelist `['user-service']` -> 403
    await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(MATCHING_SERVICE_HEADERS)
      .send({
        userId: 1,
        recipientId: 10,
        idempotencyKey: 'spoof-matching-service',
      })
      .expect(403);

    // 4. Giả mạo header `user-service` nhưng sai token -> 401
    await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set({
        'x-internal-service-name': 'user-service',
        'x-internal-service-token': 'forged-token-value',
      })
      .send({
        userId: 1,
        recipientId: 10,
        idempotencyKey: 'spoof-bad-token',
      })
      .expect(401);

    // 5. Broker consumer adapter: từ chối message giả mạo nguồn hoặc sai token -> DEAD_LETTER, không cộng Coin
    const untrustedBrokerSource = await consumerAdapter.consume({
      messageId: 'forged-msg-1',
      sourceService: 'matching-service',
      serviceToken: TEST_USER_SVC_TOKEN,
      payload: {
        userId: 7,
        recipientId: 10,
        idempotencyKey: 'forged-broker-source',
      },
    });
    expect(untrustedBrokerSource).toEqual({
      action: 'DEAD_LETTER',
      errorCode: 'UNTRUSTED_EVENT_SOURCE',
      reason: expect.any(String),
    });

    const invalidBrokerToken = await consumerAdapter.consume({
      messageId: 'forged-msg-2',
      sourceService: 'user-service',
      serviceToken: 'wrong-secret',
      payload: {
        userId: 7,
        recipientId: 10,
        idempotencyKey: 'forged-broker-token',
      },
    });
    expect(invalidBrokerToken).toEqual({
      action: 'DEAD_LETTER',
      errorCode: 'INVALID_EVENT_SERVICE_TOKEN',
      reason: expect.any(String),
    });

    // 6. Cờ simulatePoisonMessage: ở non-prod trả ROUTED_TO_DLQ, nhưng ở production bị chặn 400 POISON_SIMULATION_DISABLED_IN_PRODUCTION
    const nonProdPoison = await request(server)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 10,
        idempotencyKey: 'demo-poison-non-prod',
        simulatePoisonMessage: true,
      })
      .expect(200);
    expect(nonProdPoison.body).toEqual({
      status: 'ROUTED_TO_DLQ',
      dlqSize: 1,
    });

    const prodPoison = await request(strictServer)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 10,
        idempotencyKey: 'prod-poison-attempt',
        simulatePoisonMessage: true,
      })
      .expect(400);
    expect(prodPoison.body).toMatchObject({
      errorCode: 'POISON_SIMULATION_DISABLED_IN_PRODUCTION',
    });

    await strictApp.app.close();

    // Đảm bảo số dư của User 7 hoàn toàn không bị thay đổi sau mọi nỗ lực giả mạo/poison
    const walletRes = await request(server)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletRes.body.coinBalance).toBe(50);
    expect(walletRes.body.ledgers).toHaveLength(0);
  });

  it('should survive restart (idempotency and unique userId + recipientId reward persist in DB across service restarts)', async () => {
    const serverBeforeRestart = app.getHttpServer();

    // Cộng thưởng +50 Coin ở instance thứ nhất trước khi restart
    const initialReward = await request(serverBeforeRestart)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 42,
        idempotencyKey: 'persist-across-restart-7-42',
      })
      .expect(200);

    expect(initialReward.body).toEqual({
      status: 'REWARDED_50_COINS',
      ledgerId: expect.any(Number),
      balanceAfter: 100,
    });

    // Đóng hoàn toàn ứng dụng cũ và dựng một ứng dụng Billing mới kết nối cùng DataSource (mô phỏng restart process)
    await app.close();
    const restartedTestApp = await createBillingTestApp({
      imports: [BillingAuthModule, WalletModule],
      dataSource: sharedDataSource,
    });
    app = restartedTestApp.app;
    const serverAfterRestart = app.getHttpServer();
    const restartedAdapter = app.get(RecipientCompletedConsumerAdapter);

    // 1. Gửi lại đúng idempotencyKey cũ sau khi đã restart -> IGNORED_DUPLICATE_IDEMPOTENT
    const replaySameKey = await request(serverAfterRestart)
      .post('/api/v1/wallet/events/recipient-completed')
      .set(USER_SERVICE_HEADERS)
      .send({
        userId: 7,
        recipientId: 42,
        idempotencyKey: 'persist-across-restart-7-42',
      })
      .expect(200);

    expect(replaySameKey.body).toEqual({
      status: 'IGNORED_DUPLICATE_IDEMPOTENT',
      ledgerId: initialReward.body.ledgerId,
      balanceAfter: 100,
    });

    // 2. Gửi lại cùng cặp (userId=7, recipientId=42) với idempotencyKey mới qua broker sau khi restart -> vẫn IGNORED_DUPLICATE_IDEMPOTENT
    const replayNewKeyViaBroker = await restartedAdapter.consume({
      messageId: 'post-restart-rmq-7-42',
      sourceService: 'user-service',
      serviceToken: TEST_USER_SVC_TOKEN,
      payload: {
        userId: 7,
        recipientId: 42,
        idempotencyKey: 'post-restart-new-key-7-42',
      },
    });
    expect(replayNewKeyViaBroker).toEqual({
      action: 'ACK',
      result: {
        status: 'IGNORED_DUPLICATE_IDEMPOTENT',
        ledgerId: initialReward.body.ledgerId,
        balanceAfter: 100,
      },
    });

    // Số dư của User 7 sau restart vẫn giữ nguyên 100 Coin và chỉ có đúng 1 bản ghi ledger
    const walletAfterRestart = await request(serverAfterRestart)
      .get('/api/v1/wallet')
      .set('Authorization', bearer(USER_7))
      .expect(200);
    expect(walletAfterRestart.body.coinBalance).toBe(100);
    expect(walletAfterRestart.body.ledgers).toHaveLength(1);
  });
});
