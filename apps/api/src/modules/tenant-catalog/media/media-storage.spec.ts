import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createMediaStorage,
  FilesystemMediaStorage,
  S3MediaStorage,
} from './media-storage';

const ENV_KEYS = [
  'MEDIA_STORAGE_PROVIDER',
  'MEDIA_S3_BUCKET',
  'MEDIA_PUBLIC_BASE_URL',
  'MEDIA_S3_REGION',
  'MEDIA_S3_ENDPOINT',
  'MEDIA_STORAGE_ROOT',
  'API_PUBLIC_URL',
  'MEDIA_UPLOAD_SECRET',
] as const;

describe('createMediaStorage provider selection', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });

  it('selects the filesystem adapter when the provider is explicitly filesystem, even with a bucket present', () => {
    process.env.MEDIA_STORAGE_PROVIDER = 'filesystem';
    process.env.MEDIA_S3_BUCKET = 'contradictory-bucket';
    expect(createMediaStorage()).toBeInstanceOf(FilesystemMediaStorage);
  });

  it('selects the s3 adapter when the provider is explicitly s3', () => {
    process.env.MEDIA_STORAGE_PROVIDER = 's3';
    process.env.MEDIA_S3_BUCKET = 'bucket';
    expect(createMediaStorage()).toBeInstanceOf(S3MediaStorage);
  });

  it('keeps legacy bucket detection when the provider is unset', () => {
    process.env.MEDIA_S3_BUCKET = 'legacy-bucket';
    expect(createMediaStorage()).toBeInstanceOf(S3MediaStorage);
  });

  it('selects the filesystem adapter when nothing is configured (development default)', () => {
    expect(createMediaStorage()).toBeInstanceOf(FilesystemMediaStorage);
  });

  it('fails closed when the s3 provider is active without a bucket', () => {
    process.env.MEDIA_STORAGE_PROVIDER = 's3';
    expect(() => createMediaStorage()).toThrow(/MEDIA_S3_BUCKET/);
  });
});
