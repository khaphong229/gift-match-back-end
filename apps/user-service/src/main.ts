import 'dotenv/config';
import helmet from 'helmet';
import {
  ClassSerializerInterceptor,
  Logger,
  ValidationPipe,
  VersioningType,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory, Reflector } from '@nestjs/core';
import { useContainer } from 'class-validator';
import { AppModule } from './app.module';
import validationOptions from './utils/validation-options';
import { AllConfigType } from './config/config.type';
import { ResolvePromisesInterceptor } from './utils/serializer.interceptor';
import { setupSwagger } from './config/swagger.config';
import {
  GlobalHttpExceptionFilter,
  TransformResponseInterceptor,
} from '@app/common';

async function bootstrap() {
  const logger = new Logger('UserService-SVC1');
  const app = await NestFactory.create(AppModule);
  useContainer(app.select(AppModule), { fallbackOnErrors: true });
  const configService = app.get(ConfigService<AllConfigType>);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  const corsOrigins = configService.getOrThrow('app.corsOrigins', {
    infer: true,
  });
  app.enableCors({
    origin: corsOrigins.includes('*') ? '*' : corsOrigins,
  });

  app.enableShutdownHooks();

  const apiPrefix = configService.getOrThrow('app.apiPrefix', { infer: true });
  app.setGlobalPrefix(apiPrefix, {
    exclude: ['/', '/health'],
  });
  app.enableVersioning({
    type: VersioningType.URI,
  });
  app.useGlobalPipes(new ValidationPipe(validationOptions));
  const reflector = app.get(Reflector);
  app.useGlobalInterceptors(
    new ResolvePromisesInterceptor(),
    new ClassSerializerInterceptor(reflector),
    new TransformResponseInterceptor(reflector),
  );
  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  const swaggerPath = setupSwagger(app);

  const port = Number(
    process.env.USER_SERVICE_PORT ||
      configService.getOrThrow('app.port', { infer: true }),
  );
  await app.listen(port);

  logger.log(
    `SVC-1 (User & CRM Service) running on: http://localhost:${port}/${apiPrefix} (Health: http://localhost:${port}/health)`,
  );
  if (swaggerPath) {
    logger.log(
      `Swagger UI available at: http://localhost:${port}/${swaggerPath}`,
    );
  }
}
void bootstrap();
