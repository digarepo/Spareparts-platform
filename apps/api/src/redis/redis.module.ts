import { Module, Global, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { redisOptionsFromEnv } from './redis-config';
import { DistributedLockService } from './distributed-lock.service';

/**
 * Redis Module Configuration.
 *
 * @remarks
 * - **Scope:** Global Redis provider for all modules
 * - **Authority:** Centralized Redis connection management
 * - **Invariants:** Single Redis instance, connection pooling
 * - **Security:** Connection security, error handling
 */
@Global()
@Module({
  providers: [
    DistributedLockService,
    {
      provide: 'REDIS_CLIENT',
      useFactory: () => {
        const logger = new Logger('RedisModule');
        const redis = new Redis(redisOptionsFromEnv());

        redis.on('connect', () => {
          logger.log('Redis connected successfully');
        });

        redis.on('error', (error) => {
          logger.error('Redis connection error', error);
        });

        redis.on('close', () => {
          logger.warn('Redis connection closed');
        });

        return redis;
      },
    },
  ],
  exports: ['REDIS_CLIENT', DistributedLockService],
})
export class RedisModule {}
