import { Global, Module } from '@nestjs/common';

import { MetricsHooks } from './observability';

/**
 * Global metrics facade. A single process-wide instance so operational
 * instrumentation aggregates into one descriptive registry regardless of
 * which feature module emits it (OBS15-003).
 */
@Global()
@Module({
  providers: [MetricsHooks],
  exports: [MetricsHooks],
})
export class ObservabilityModule {}
