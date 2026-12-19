import { ConsoleLogger, LoggerService, LogLevel } from '@nestjs/common';
import { getRequestId } from './request-context';

export type LogFormat = 'json' | 'pretty';

const LEVEL_ORDER: LogLevel[] = [
  'verbose',
  'debug',
  'log',
  'warn',
  'error',
  'fatal',
];

/** LOG_LEVEL=debug → bật debug trở lên. Mặc định: log (info) trở lên */
export function resolveLogLevels(level = process.env.LOG_LEVEL): LogLevel[] {
  const normalized = (level ?? 'log')
    .toLowerCase()
    .replace('info', 'log') as LogLevel;
  const index = LEVEL_ORDER.indexOf(normalized);
  return LEVEL_ORDER.slice(index === -1 ? 2 : index);
}

export function resolveLogFormat(format = process.env.LOG_FORMAT): LogFormat {
  return format?.toLowerCase() === 'json' ? 'json' : 'pretty';
}

/**
 * Logger ghi mỗi dòng 1 JSON object ra stdout:
 * {"timestamp","level","service","context","requestId","message",...}
 * → Promtail/Loki (hoặc bất kỳ log collector nào) gom và lọc theo service / requestId.
 */
export class JsonLogger implements LoggerService {
  private readonly enabled: Set<LogLevel>;

  constructor(
    private readonly service: string,
    levels: LogLevel[] = resolveLogLevels(),
    private readonly write: (line: string) => void = (line) => {
      process.stdout.write(`${line}\n`);
    },
  ) {
    this.enabled = new Set(levels);
  }

  log(message: unknown, ...params: unknown[]): void {
    this.emit('log', message, params);
  }
  error(message: unknown, ...params: unknown[]): void {
    this.emit('error', message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.emit('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.emit('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.emit('verbose', message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.emit('fatal', message, params);
  }

  setLogLevels(levels: LogLevel[]): void {
    this.enabled.clear();
    for (const level of levels) this.enabled.add(level);
  }

  private emit(level: LogLevel, message: unknown, params: unknown[]): void {
    if (!this.enabled.has(level)) return;
    // Quy ước của Nest: tham số cuối là context (tên class), với error tham số trước đó là stack
    const rest = [...params];
    const context =
      rest.length > 0 && typeof rest[rest.length - 1] === 'string'
        ? (rest.pop() as string)
        : undefined;
    const stack =
      level === 'error' && typeof rest[0] === 'string'
        ? (rest.shift() as string)
        : undefined;

    const entry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      level: level === 'log' ? 'info' : level,
      service: this.service,
      context,
      requestId: getRequestId(),
    };
    if (message instanceof Error) {
      entry.message = message.message;
      entry.stack = message.stack;
    } else if (typeof message === 'object' && message !== null) {
      Object.assign(entry, message);
    } else {
      entry.message = String(message);
    }
    if (stack) entry.stack = stack;
    if (rest.length > 0) entry.extra = rest;

    this.write(JSON.stringify(entry));
  }
}

/** LOG_FORMAT=json → JsonLogger (dùng trong Docker/production); mặc định → log màu dễ đọc khi dev */
export function createAppLogger(service: string): LoggerService {
  const levels = resolveLogLevels();
  if (resolveLogFormat() === 'json') return new JsonLogger(service, levels);
  return new ConsoleLogger(service, { logLevels: levels });
}
