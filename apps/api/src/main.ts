import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiExceptionFilter } from './http/api-exception.filter';
import { AppModule } from './app.module';
import { assertRuntimeConfig } from './infrastructure/runtime-config';
import { StructuredNestLogger } from './infrastructure/structured-nest-logger';

/**
 * Bootstraps the API application.
 *
 * @remarks
 * This is the authoritative backend entrypoint. Trust-boundary concerns
 * (request context extraction, RLS binding, fail-closed semantics) are wired
 * through Nest modules and middleware.
 */
async function bootstrap(): Promise<void> {
  assertRuntimeConfig();
  Logger.overrideLogger(new StructuredNestLogger());
  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.enableCors({
    origin: (
      process.env.CORS_ORIGINS ??
      'http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3007,http://localhost:3008,http://localhost:3009,http://localhost:5173,http://localhost:5174,http://localhost:5175'
    ).split(','),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-correlation-id',
      'idempotency-key',
      'x-cart-session',
      'x-actor-kind',
      'x-scope',
      'x-tenant-id',
      'x-user-id',
    ],
    exposedHeaders: ['x-correlation-id'],
  });

  app.useGlobalFilters(new ApiExceptionFilter());

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();
