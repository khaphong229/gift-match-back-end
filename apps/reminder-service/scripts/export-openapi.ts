/**
 * Xuất tài liệu OpenAPI của reminder-service ra docs/openapi/reminder-service.openapi.json
 * mà không cần Postgres hay service khác: npm run openapi:reminder
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

async function main(): Promise<void> {
  // Đặt trước khi nạp module: dùng lưu trữ RAM, tắt cron
  process.env.REMINDER_STORAGE = 'memory';
  process.env.REMINDER_CRON_ENABLED = 'false';
  const { NestFactory } = await import('@nestjs/core');
  const { buildOpenApiDocument, configureRouting } =
    await import('@app/common');
  const { REMINDER_APP_OPTIONS } = await import('../src/reminder-app.options');
  const { ReminderModule } = await import('../src/reminder.module');

  const app = await NestFactory.create(ReminderModule, { logger: ['error'] });
  configureRouting(app);
  await app.init();
  const document = buildOpenApiDocument(app, REMINDER_APP_OPTIONS);
  const outFile = resolve(
    __dirname,
    '../../../docs/openapi/reminder-service.openapi.json',
  );
  mkdirSync(resolve(outFile, '..'), { recursive: true });
  writeFileSync(outFile, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  process.stdout.write(
    `OpenAPI: ${Object.keys(document.paths).length} paths → ${outFile}\n`,
  );
}

void main();
