import {
  createReminderTestApp,
  ReminderTestApp,
} from '../../testing/reminder-test-app';
import { PushSubscriptionService } from './push-subscription.service';

describe('PushSubscriptionService (Web Push)', () => {
  let app: ReminderTestApp;
  let push: PushSubscriptionService;
  const endpoint =
    'https://updates.push.services.mozilla.com/wpush/v2/test-123';

  beforeEach(async () => {
    app = await createReminderTestApp();
    push = app.get(PushSubscriptionService);
  });

  afterEach(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('should return VAPID public key for frontend push subscription', () => {
    const res = push.getPublicKey();
    expect(typeof res.publicKey).toBe('string');
    expect(res.publicKey.length).toBeGreaterThan(10);
  });

  it('should subscribe and unsubscribe web push endpoint', () => {
    const subRes = push.subscribe(
      {
        endpoint,
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9ScVU7S3wXz',
          auth: 'tBHItJI5svbpez7KI4CCXg==',
        },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      },
      1,
    );
    expect(subRes.success).toBe(true);
    expect(subRes.subscription.endpoint).toContain('test-123');
    expect(subRes.subscription.isActive).toBe(true);
    expect(
      push.listActive(1).subscriptions.some((s) => s.endpoint === endpoint),
    ).toBe(true);

    expect(push.unsubscribe({ endpoint }).success).toBe(true);
  });
});
