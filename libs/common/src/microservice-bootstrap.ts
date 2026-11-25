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
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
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
  });

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.enableCors({ origin: '*' });
  app.enableShutdownHooks();

  app.setGlobalPrefix('api', {
    exclude: ['/', '/health'],
  });
  app.enableVersioning({
    type: VersioningType.URI,
  });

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

  const document = SwaggerModule.createDocument(app, swaggerBuilder.build());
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
