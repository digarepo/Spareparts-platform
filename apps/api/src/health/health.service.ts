import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { PrismaService } from '../prisma/prisma.service';

export interface DependencyHealthView {
  ok: boolean;
  dependencies: {
    postgres: 'ok' | 'unavailable';
    redis: 'ok' | 'unavailable';
  };
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  async readiness(): Promise<DependencyHealthView> {
    const [postgres, redis] = await Promise.allSettled([
      this.prisma.checkConnectivity(),
      this.redis.ping(),
    ]);
    const postgresOk = postgres.status === 'fulfilled';
    const redisOk = redis.status === 'fulfilled' && redis.value === 'PONG';
    return {
      ok: postgresOk && redisOk,
      dependencies: {
        postgres: postgresOk ? 'ok' : 'unavailable',
        redis: redisOk ? 'ok' : 'unavailable',
      },
    };
  }
}
