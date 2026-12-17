import 'dotenv/config';
import helmet from 'helmet';
import {
  INestApplication,
  Logger,
  Type,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { createAppLogger, requestLoggingMiddleware } from './logging';
import {
  GlobalHttpExceptionFilter,
  TransformResponseInterceptor,
} from './response';

export interface MicroserviceBootstrapOptions {
  serviceName: string;
  title: string;
  description: string;
  defaultPort: number;
  portEnvKey: string;
  rawBody?: boolean;
  tags?: Array<{ name: string; description: string }>;
  enableStandardResponse?: boolean;
}

export async function bootstrapMicroservice(
  rootModule: Type<unknown>,
  options: MicroserviceBootstrapOptions,
): Promise<INestApplication> {
  const logger = new Logger(options.serviceName);
  const app = await NestFactory.create(rootModule, {
    rawBody: options.rawBody ?? true,
    // LOG_FORMAT=json → mỗi dòng log là 1 JSON (có service + requestId) để gom log tập trung
    logger: createAppLogger(options.serviceName),
  });

  app.use(requestLoggingMiddleware(options.serviceName));

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.enableCors({ origin: '*' });
  app.enableShutdownHooks();

  configureRouting(app);

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: false,
    }),
  );

  if (options.enableStandardResponse !== false) {
    const reflector = app.get(Reflector);
    app.useGlobalInterceptors(new TransformResponseInterceptor(reflector));
    app.useGlobalFilters(new GlobalHttpExceptionFilter());
  }

  const document = buildOpenApiDocument(app, options);
  SwaggerModule.setup('docs', app, document, {
    customSiteTitle: `${options.title} — OpenAPI Docs`,
    jsonDocumentUrl: 'docs/json',
    yamlDocumentUrl: 'docs/yaml',
    swaggerOptions: {
      persistAuthorization: true,
      docExpansion: 'list',
      filter: true,
      showRequestDuration: true,
    },
  });

  const port = Number(process.env[options.portEnvKey] || options.defaultPort);
  await app.listen(port);

  logger.log(
    `${options.serviceName} running on: http://localhost:${port}/api/v1 (Health: http://localhost:${port}/health | OpenAPI: http://localhost:${port}/docs)`,
  );
  return app;
}

/**
 * Áp dụng cấu hình route giống lúc chạy thật (prefix /api, version URI) — dùng khi xuất file OpenAPI.
 */
export function configureRouting(app: INestApplication): void {
  app.setGlobalPrefix('api', { exclude: ['/', '/health'] });
  app.enableVersioning({ type: VersioningType.URI });
}

/** Tạo tài liệu OpenAPI (dùng cho /docs và script xuất docs/openapi/*.json) */
export function buildOpenApiDocument(
  app: INestApplication,
  options: Pick<MicroserviceBootstrapOptions, 'title' | 'description' | 'tags'>,
): OpenAPIObject {
  const swaggerBuilder = new DocumentBuilder()
    .setTitle(options.title)
    .setDescription(options.description)
    .setVersion('1.0.0')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'Nhập JWT Access Token',
    });

  for (const tag of options.tags ?? []) {
    swaggerBuilder.addTag(tag.name, tag.description);
  }

  return SwaggerModule.createDocument(app, swaggerBuilder.build());
}
