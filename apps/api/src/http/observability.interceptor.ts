import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { finalize } from 'rxjs';
import type { AuthContext } from '../prisma/auth-context.extension';
import { MetricsHooks, safeObserve, structuredLogFields } from '../infrastructure/observability';
import { classifyApiSurface } from './rate-limit/api-surface';

/** Records descriptive request telemetry without allowing it to alter outcomes. */
@Injectable()
export class ObservabilityInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ObservabilityInterceptor.name);

  constructor(private readonly metrics: MetricsHooks) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const started = performance.now();
    const http = context.switchToHttp();
    const request = http.getRequest<Request & { auth?: AuthContext; context?: never }>();
    const response = http.getResponse<Response>();
    const surface = classifyApiSurface(request.path, request.method);

    return next.handle().pipe(
      finalize(() => {
        safeObserve(
          'http_request_metrics',
          () => {
            const durationMs = performance.now() - started;
            const statusClass = `${Math.floor((response.statusCode || 500) / 100)}xx`;
            this.metrics.incrementCounter('http_requests_total', {
              route_class: surface,
              scope: request.auth?.scope ?? 'anonymous',
              status_class: statusClass,
            });
            this.metrics.observeLatency('http_request_duration_ms', durationMs, {
              route_class: surface,
              scope: request.auth?.scope ?? 'anonymous',
              status_class: statusClass,
            });
            if ((response.statusCode || 500) >= 500) {
              this.logger.error('HTTP request completed with server error', {
                ...structuredLogFields(),
                method: request.method,
                routeClass: surface,
                statusCode: response.statusCode,
              });
            }
          },
          this.logger,
        );
      }),
    );
  }
}
