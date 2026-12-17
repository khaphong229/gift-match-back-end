import { ResilientHttpService } from '../resilient-http.service';
import {
  getRequestId,
  resolveRequestId,
  runWithRequestContext,
} from './request-context';
import {
  JsonLogger,
  resolveLogFormat,
  resolveLogLevels,
} from './structured-logger';

describe('Centralized logging (JSON logger + x-request-id)', () => {
  it('should write one JSON line with service, context and request id', () => {
    const lines: string[] = [];
    const logger = new JsonLogger('reminder-service', ['log', 'error'], (l) =>
      lines.push(l),
    );

    runWithRequestContext({ requestId: 'req-123' }, () => {
      logger.log('Đã gửi nhắc', 'EventReminderService');
    });
    logger.error('Ghi DB lỗi', 'stack-trace', 'ReminderPersistence');
    logger.debug('không in vì level debug đang tắt');

    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(first).toMatchObject({
      level: 'info',
      service: 'reminder-service',
      context: 'EventReminderService',
      requestId: 'req-123',
      message: 'Đã gửi nhắc',
    });
    const second = JSON.parse(lines[1]) as Record<string, unknown>;
    expect(second).toMatchObject({
      level: 'error',
      stack: 'stack-trace',
      context: 'ReminderPersistence',
    });
    expect(second.requestId).toBeUndefined();
  });

  it('should merge object messages into the JSON entry', () => {
    const lines: string[] = [];
    const logger = new JsonLogger('api-gateway', ['log'], (l) => lines.push(l));
    logger.log(
      { message: 'GET /health 200', statusCode: 200, durationMs: 1.2 },
      'HTTP',
    );
    expect(JSON.parse(lines[0])).toMatchObject({
      statusCode: 200,
      durationMs: 1.2,
    });
  });

  it('should accept a safe incoming request id and generate one otherwise', () => {
    expect(resolveRequestId('abc-123')).toBe('abc-123');
    expect(resolveRequestId(['first', 'second'])).toBe('first');
    expect(resolveRequestId('bad id with spaces')).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('should resolve log level and format from environment values', () => {
    expect(resolveLogLevels('warn')).toEqual(['warn', 'error', 'fatal']);
    expect(resolveLogLevels('info')).toEqual(['log', 'warn', 'error', 'fatal']);
    expect(resolveLogLevels(undefined)).toContain('log');
    expect(resolveLogFormat('JSON')).toBe('json');
    expect(resolveLogFormat(undefined)).toBe('pretty');
  });

  it('should forward x-request-id to the downstream service through ResilientHttpService', async () => {
    const fetchMock = jest.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
      ),
    );
    const original = global.fetch;
    global.fetch = fetchMock as unknown as typeof global.fetch;
    try {
      const http = new ResilientHttpService();
      await runWithRequestContext({ requestId: 'req-chain-1' }, () =>
        http.request({
          serviceName: 'catalog-service',
          url: 'http://catalog/health',
        }),
      );
      const calls = fetchMock.mock.calls as unknown as Array<
        [string, RequestInit]
      >;
      const headers = calls[0][1].headers as Record<string, string>;
      expect(headers['x-request-id']).toBe('req-chain-1');
      expect(getRequestId()).toBeUndefined();
    } finally {
      global.fetch = original;
    }
  });
});
