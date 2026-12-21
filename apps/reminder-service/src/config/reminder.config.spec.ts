import { buildReminderAppConfig } from './reminder.config';

describe('buildReminderAppConfig (SMTP gửi email nhắc)', () => {
  const mailEnv = {
    MAIL_HOST: 'smtp.resend.com',
    MAIL_PORT: '465',
    MAIL_SECURE: 'true',
    MAIL_USER: 'resend',
    MAIL_PASSWORD: 'secret',
    MAIL_DEFAULT_EMAIL: 'noreply@giftmatch.io.vn',
    MAIL_DEFAULT_NAME: 'GiftMatch',
  };

  it('should fall back to the shared MAIL_* settings when SMTP_* is empty', () => {
    const config = buildReminderAppConfig({ ...mailEnv, SMTP_HOST: '' });

    expect(config.smtp).toEqual({
      host: 'smtp.resend.com',
      port: 465,
      secure: true,
      user: 'resend',
      pass: 'secret',
    });
    expect(config.mailFrom).toBe('"GiftMatch" <noreply@giftmatch.io.vn>');
  });

  it('should prefer SMTP_* and MAIL_FROM when they are set', () => {
    const config = buildReminderAppConfig({
      ...mailEnv,
      SMTP_HOST: 'smtp.gmail.com',
      SMTP_PORT: '587',
      SMTP_USER: 'me@gmail.com',
      SMTP_PASS: 'app-pass',
      MAIL_FROM: 'GiftMatch <me@gmail.com>',
    });

    expect(config.smtp.host).toBe('smtp.gmail.com');
    expect(config.smtp.port).toBe(587);
    expect(config.smtp.secure).toBe(false);
    expect(config.mailFrom).toBe('GiftMatch <me@gmail.com>');
  });

  it('should leave SMTP unconfigured when neither SMTP_* nor MAIL_* is set', () => {
    expect(buildReminderAppConfig({}).smtp.host).toBeUndefined();
  });
});
