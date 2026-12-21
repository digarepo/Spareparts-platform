import { access } from 'fs/promises';
import { constants } from 'fs';

import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import { PrismaService } from '../prisma/prisma.service';

export interface DependencyHealthView {
  ok: boolean;
  dependencies: {
    postgres: 'ok' | 'unavailable';
    redis: 'ok' | 'unavailable';
    storage: 'ok' | 'unavailable' | 'not-applicable';
  };
}

/**
 * Checks whether the filesystem media adapter's storage root is writable
 * by the runtime user.
 *
 * @remarks Deliberately write-free: readiness is polled every few seconds
 * by the image healthcheck, so continuous monitoring must not create and
 * delete probe files on disk. `access(W_OK)` catches the deployment-critical
 * failure mode (root-owned or missing volume mountpoint) with zero writes;
 * real create/read/delete verification belongs to the deployment preflight
 * (`tooling/verify-media-storage.mjs`), not the continuous probe. S3-backed
 * deployments report `not-applicable` because object-storage health is not
 * a filesystem property and network probes do not belong in a hot path.
 */
async function checkStorageWritable(): Promise<'ok' | 'unavailable' | 'not-applicable'> {
  const provider = (process.env.MEDIA_STORAGE_PROVIDER ?? '').trim().toLowerCase();
  const useS3 = provider ? provider === 's3' : Boolean(process.env.MEDIA_S3_BUCKET);
  if (useS3) return 'not-applicable';
  const root = process.env.MEDIA_STORAGE_ROOT ?? '.data/media';
  try {
    await access(root, constants.W_OK);
    return 'ok';
  } catch {
    return 'unavailable';
  }
}

@Injectable()
export class HealthService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject('REDIS_CLIENT') private readonly redis: Redis,
  ) {}

  async readiness(): Promise<DependencyHealthView> {
    const [postgres, redis, storage] = await Promise.allSettled([
      this.prisma.checkConnectivity(),
      this.redis.ping(),
      checkStorageWritable(),
    ]);
    const postgresOk = postgres.status === 'fulfilled';
    const redisOk = redis.status === 'fulfilled' && redis.value === 'PONG';
    const storageState =
      storage.status === 'fulfilled' && storage.value ? storage.value : 'unavailable';
    return {
      ok: postgresOk && redisOk && storageState !== 'unavailable',
      dependencies: {
        postgres: postgresOk ? 'ok' : 'unavailable',
        redis: redisOk ? 'ok' : 'unavailable',
        storage: storageState,
      },
    };
  }
}
