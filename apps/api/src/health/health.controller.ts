import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from './health.service';

/**
 * Health endpoint for liveness checks.
 *
 * @remarks
 * This endpoint must remain non-authoritative and side-effect free.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}
  /**
   * Liveness check.
   *
   * @returns an object indicating that the service is responding.
   */
  @Get()
  getHealth(): { ok: true } {
    return { ok: true };
  }

  @Get('ready')
  async getReadiness() {
    const readiness = await this.health.readiness();
    if (!readiness.ok) throw new ServiceUnavailableException(readiness);
    return readiness;
  }
}
