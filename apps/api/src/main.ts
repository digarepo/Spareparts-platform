import { NestFactory } from "@nestjs/core";
import { ApiExceptionFilter } from "./http/api-exception.filter";
import { AppModule } from "./app.module";

/**
 * Bootstraps the API application.
 *
 * @remarks
 * This is the authoritative backend entrypoint. Trust-boundary concerns
 * (request context extraction, RLS binding, fail-closed semantics) are wired
 * through Nest modules and middleware.
 */
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: (process.env.CORS_ORIGINS ?? 'http://localhost:3001,http://localhost:3002,http://localhost:3003').split(','),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-correlation-id',
      'x-actor-kind',
      'x-scope',
      'x-tenant-id',
      'x-user-id',
      'idempotency-key',
    ],
    exposedHeaders: ['x-correlation-id'],
  });

  app.useGlobalFilters(new ApiExceptionFilter());

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();
