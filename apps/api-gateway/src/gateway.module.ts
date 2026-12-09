import { Module, OnModuleInit, Optional } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ResilientHttpService } from '@app/common';
import type { Request } from 'express';
import { GatewayController } from './gateway.controller';

type GatewayRawBodyRequest = Request & { rawBody?: Buffer | string };

interface ExpressStackLayer {
  name?: string;
  handle?: (req: GatewayRawBodyRequest, res: unknown, next: () => void) => void;
}

interface ExpressInstanceLike {
  _router?: { stack?: ExpressStackLayer[] };
  router?: { stack?: ExpressStackLayer[] };
}

function enableGatewayRawBodyCapture(httpAdapter: unknown): void {
  if (!httpAdapter || typeof httpAdapter !== 'object') {
    return;
  }
  const adapterRecord = httpAdapter as { getInstance?: () => unknown };
  if (typeof adapterRecord.getInstance !== 'function') {
    return;
  }
  const instance = adapterRecord.getInstance() as ExpressInstanceLike | null;
  const stack = instance?._router?.stack ?? instance?.router?.stack;
  if (
    !Array.isArray(stack) ||
    stack.some((l) => l.name === 'gatewayRawBodySaver')
  ) {
    return;
  }
  const jsonParserIdx = stack.findIndex((layer) => layer.name === 'jsonParser');
  if (jsonParserIdx < 0) {
    return;
  }
  const templateLayer = stack[jsonParserIdx];
  const rawBodyLayer: ExpressStackLayer = Object.assign(
    Object.create(Object.getPrototypeOf(templateLayer) as object),
    templateLayer,
    {
      name: 'gatewayRawBodySaver',
      handle: function gatewayRawBodySaver(
        req: GatewayRawBodyRequest,
        _res: unknown,
        next: () => void,
      ): void {
        // Multipart do GatewayController tự đọc stream; gom ở đây sẽ tranh chunk và làm mất dữ liệu.
        const contentType = String(
          req.headers['content-type'] ?? '',
        ).toLowerCase();
        if (
          req.rawBody === undefined &&
          !contentType.startsWith('multipart/form-data') &&
          typeof req.on === 'function' &&
          !req.readableEnded
        ) {
          const chunks: Buffer[] = [];
          req.on('data', (chunk: Buffer | string) => {
            chunks.push(
              Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8'),
            );
          });
          req.on('end', () => {
            if (chunks.length > 0 && req.rawBody === undefined) {
              req.rawBody = Buffer.concat(chunks);
            }
          });
        }
        next();
      },
    },
  );
  stack.splice(jsonParserIdx, 0, rawBodyLayer);
}

@Module({
  imports: [JwtModule.register({})],
  controllers: [GatewayController],
  providers: [ResilientHttpService],
})
export class GatewayModule implements OnModuleInit {
  constructor(@Optional() private readonly httpAdapterHost?: HttpAdapterHost) {}

  onModuleInit(): void {
    enableGatewayRawBodyCapture(this.httpAdapterHost?.httpAdapter);
  }
}
