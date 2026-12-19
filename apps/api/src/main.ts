import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ApiExceptionFilter } from './http/api-exception.filter';
import { AppModule } from './app.module';
import { securityHeadersMiddleware } from './http/security-headers.middleware';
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
  app.use(securityHeadersMiddleware);
  // Reverse-proxy trust (DEP153): in deployment every request arrives from
  // the Caddy container, so request.ip would otherwise collapse to the proxy
  // address for ALL clients — breaking per-IP rate limiting and audit IP
  // attribution. Trust only private/loopback hops: the compose topology
  // exposes no direct API port, so untrusted clients can never reach the
  // listener with a spoofed X-Forwarded-For. Configurable for non-compose
  // topologies; 'false' disables trust entirely.
  const trustProxy = process.env.TRUST_PROXY ?? 'loopback,linklocal,uniquelocal';
  if (trustProxy !== 'false') {
    const expressInstance = app.getHttpAdapter().getInstance();
    expressInstance.set('trust proxy', trustProxy);
  }

  const configuredOrigins = (
    process.env.CORS_ORIGINS ??
    'http://localhost:3001,http://localhost:3002,http://localhost:3003,http://localhost:3007,http://localhost:3008,http://localhost:3009,http://localhost:5173,http://localhost:5174,http://localhost:5175'
  ).split(',');
  const isProduction = process.env.NODE_ENV === 'production';
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true);
        return;
      }
      if (configuredOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      // Development LAN testing: mobile devices on the same network reach the
      // API through private-range hostnames. Never enabled in production.
      if (!isProduction) {
        try {
          const hostname = new URL(origin).hostname;
          if (
            hostname === 'localhost' ||
            /^10\./.test(hostname) ||
            /^192\.168\./.test(hostname) ||
            /^172\.(1[6-9]|2[0-9]|3[01])\./.test(hostname)
          ) {
            callback(null, true);
            return;
          }
        } catch {
          // Malformed origins fall through to rejection.
        }
      }
      callback(null, false);
    },
    // Credentialed CORS for customer browser sessions: the origin callback
    // above already restricts browsers to the configured storefront/admin
    // origins (never `*`, which browsers reject with credentials anyway).
    credentials: true,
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
      'x-csrf-token',
    ],
    exposedHeaders: ['x-correlation-id'],
  });

  app.useGlobalFilters(new ApiExceptionFilter());

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
}

void bootstrap();
