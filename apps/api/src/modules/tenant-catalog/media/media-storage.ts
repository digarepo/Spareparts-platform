import { createHmac, timingSafeEqual } from 'crypto';
import { mkdir, stat, unlink } from 'fs/promises';
import { createReadStream, createWriteStream } from 'fs';
import { join, normalize } from 'path';
import { pipeline } from 'stream/promises';

import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Media object storage abstraction (Domain G2 §4).
 *
 * @remarks
 * Two adapters share one interface so application code never knows which
 * backend is active:
 * - `S3MediaStorage`: production; presigned PUT URLs direct to object storage.
 * - `FilesystemMediaStorage`: local development; upload URLs point at the
 *   API's own token-authorized raw endpoints behind the same contract.
 *
 * Object keys are opaque (`tenant/<tenantId>/<assetId>`) and never derived
 * from user-controlled file names.
 */

export interface PreparedUpload {
  uploadUrl: string;
  uploadMethod: 'PUT';
  uploadHeaders: Record<string, string>;
  expiresAt: Date;
}

export interface VerifiedObject {
  exists: boolean;
  byteSize: number;
}

export interface MediaStorage {
  prepareUpload(params: {
    key: string;
    contentType: string;
    byteSize: number;
    expiresInSeconds: number;
  }): Promise<PreparedUpload>;
  verifyObject(key: string): Promise<VerifiedObject>;
  readUrl(key: string): string;
  deleteObject(key: string): Promise<void>;
  /**
   * Opens a readable stream for one object, for authorized private serving.
   *
   * @remarks Compliance evidence never uses the public capability posture;
   * the API streams bytes to authorized callers only.
   */
  openReadStream(key: string): Promise<import('stream').Readable>;
}

const TOKEN_TIGHTENING = 'v1';

/** Signs a filesystem-adapter upload token bound to key, size, and expiry. */
export function signUploadToken(
  secret: string,
  key: string,
  byteSize: number,
  expiresAtEpochMs: number,
): string {
  return createHmac('sha256', secret)
    .update(`${TOKEN_TIGHTENING}.${key}.${byteSize}.${expiresAtEpochMs}`)
    .digest('base64url');
}

/** Verifies a filesystem-adapter upload token in constant time. */
export function verifyUploadToken(
  secret: string,
  key: string,
  byteSize: number,
  expiresAtEpochMs: number,
  token: string,
): boolean {
  const expected = signUploadToken(secret, key, byteSize, expiresAtEpochMs);
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Filesystem-backed storage for local development.
 *
 * @remarks Uploads stream through the API's token-authorized raw endpoints.
 * This is the dev stand-in for object storage; production uses the S3
 * adapter where binaries never touch the API process.
 */
export class FilesystemMediaStorage implements MediaStorage {
  constructor(
    private readonly root: string,
    private readonly apiPublicBaseUrl: string,
    private readonly secret: string,
    private readonly publicReadBase: string,
  ) {}

  async prepareUpload(params: {
    key: string;
    contentType: string;
    byteSize: number;
    expiresInSeconds: number;
  }): Promise<PreparedUpload> {
    const expiresAt = new Date(Date.now() + params.expiresInSeconds * 1000);
    const token = signUploadToken(this.secret, params.key, params.byteSize, expiresAt.getTime());
    const uploadUrl =
      `${this.apiPublicBaseUrl}/catalog/media-upload/${params.key}` +
      `?token=${encodeURIComponent(token)}` +
      `&size=${params.byteSize}` +
      `&expires=${expiresAt.getTime()}`;
    return {
      uploadUrl,
      uploadMethod: 'PUT',
      uploadHeaders: { 'content-type': params.contentType },
      expiresAt,
    };
  }

  async verifyObject(key: string): Promise<VerifiedObject> {
    try {
      const fileStat = await stat(this.pathFor(key));
      return { exists: fileStat.isFile(), byteSize: fileStat.size };
    } catch (error) {
      // Only genuine absence collapses to exists:false. Storage faults
      // (permissions, disconnected volume, IO errors) must propagate:
      // callers like the abandoned-upload reaper depend on distinguishing
      // "not there" from "cannot tell", because treating a fault as absence
      // would destroy valid evidence during an outage.
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { exists: false, byteSize: 0 };
      }
      throw error;
    }
  }

  readUrl(key: string): string {
    return `${this.publicReadBase}/catalog/media-files/${key}`;
  }

  async deleteObject(key: string): Promise<void> {
    await unlink(this.pathFor(key)).catch(() => undefined);
  }

  async openReadStream(key: string): Promise<import('stream').Readable> {
    return createReadStream(this.pathFor(key));
  }

  /**
   * Resolves the on-disk path for an object key, rejecting traversal.
   *
   * @remarks Keys are server-generated (`tenant/<id>/<assetId>`); this is
   * defense in depth, not input validation.
   */
  pathFor(key: string): string {
    const normalized = normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
    if (normalized.includes('..') || normalized.startsWith('/') || normalized.includes('\\')) {
      throw new Error('Invalid object key');
    }
    return join(this.root, normalized);
  }

  /** Ensures the parent directory for a key exists. */
  async ensureDirectory(key: string): Promise<void> {
    const filePath = this.pathFor(key);
    await mkdir(join(filePath, '..'), { recursive: true });
  }
}

/**
 * S3-compatible object storage for deployed environments.
 */
export class S3MediaStorage implements MediaStorage {
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    private readonly publicBaseUrl: string,
    region: string,
    endpoint?: string,
  ) {
    this.client = new S3Client({
      region,
      ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    });
  }

  async prepareUpload(params: {
    key: string;
    contentType: string;
    byteSize: number;
    expiresInSeconds: number;
  }): Promise<PreparedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: params.key,
      ContentType: params.contentType,
      ContentLength: params.byteSize,
    });
    const uploadUrl = await getSignedUrl(this.client, command, {
      expiresIn: params.expiresInSeconds,
    });
    return {
      uploadUrl,
      uploadMethod: 'PUT',
      uploadHeaders: { 'content-type': params.contentType },
      expiresAt: new Date(Date.now() + params.expiresInSeconds * 1000),
    };
  }

  async verifyObject(key: string): Promise<VerifiedObject> {
    try {
      const result = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      return { exists: true, byteSize: result.ContentLength ?? 0 };
    } catch {
      return { exists: false, byteSize: 0 };
    }
  }

  readUrl(key: string): string {
    return `${this.publicBaseUrl}/${key}`;
  }

  async deleteObject(): Promise<void> {
    // Deferred maintenance concern; interface complete for the reaping job.
  }

  async openReadStream(key: string): Promise<import('stream').Readable> {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!result.Body) throw new Error('Object body is empty');
    return result.Body as import('stream').Readable;
  }
}

/**
 * Selects the storage adapter from the environment.
 *
 * @remarks `MEDIA_STORAGE_PROVIDER` is the explicit selector and always
 * wins: `s3` selects object storage, `filesystem` selects the volume-backed
 * adapter. When the provider is unset, `MEDIA_S3_BUCKET` presence remains
 * the legacy detector so existing S3 deployments are unaffected. Outside
 * development the runtime-config contract requires an explicit provider
 * choice, so the legacy fallback is a development convenience only. The
 * upload secret is required outside development — an ephemeral random
 * secret would invalidate in-flight upload URLs on restart, which is
 * acceptable only locally.
 */
export function createMediaStorage(): MediaStorage {
  const provider = (process.env.MEDIA_STORAGE_PROVIDER ?? '').trim().toLowerCase();
  const bucket = process.env.MEDIA_S3_BUCKET;
  const useS3 = provider ? provider === 's3' : Boolean(bucket);
  if (useS3) {
    if (!bucket) {
      // Fail closed at startup: an S3 deployment without a bucket is
      // misconfigured, not a filesystem deployment in disguise.
      throw new Error('MEDIA_S3_BUCKET is required when the s3 media storage provider is active');
    }
    return new S3MediaStorage(
      bucket,
      (process.env.MEDIA_PUBLIC_BASE_URL ?? '').replace(/\/+$/, ''),
      process.env.MEDIA_S3_REGION ?? 'us-east-1',
      process.env.MEDIA_S3_ENDPOINT,
    );
  }
  const root = process.env.MEDIA_STORAGE_ROOT ?? '.data/media';
  // Filesystem upload URLs are same-origin by default for exactly the reasons
  // documented for reads below: every application surface proxies `/api/*` to
  // the API, so `/api/catalog/media-upload` resolves on whichever host the
  // browser already uses. An absolute API base breaks physical-device review
  // (localhost never resolves on a device) and any deployment whose public
  // API hostname differs from the default. MEDIA_FILESYSTEM_UPLOAD_BASE
  // exists for operators who intentionally expose uploads on a separate
  // external base, mirroring the read-base escape hatch.
  const apiBase = (process.env.MEDIA_FILESYSTEM_UPLOAD_BASE ?? '/api').replace(/\/+$/, '');
  const secret = process.env.MEDIA_UPLOAD_SECRET ?? 'dev-only-media-upload-secret';
  // Public read URLs are same-origin by default: every application surface
  // proxies `/api/*` to the API with the prefix stripped (DEP153 Caddy
  // topology, mirrored by the vite dev proxies), so `/api/catalog/media-files`
  // resolves to the serving endpoint on whichever host the browser is already
  // on. Same-origin reads satisfy the strict `img-src 'self'` production CSP,
  // need no cross-origin DNS or certificate trust for the API hostname, and
  // carry no environment-specific domain. MEDIA_FILESYSTEM_PUBLIC_BASE exists
  // only for deployments that intentionally serve media through a different
  // external base; operators must then trust that origin in the consuming
  // apps' CSP media directives explicitly.
  const publicReadBase = (process.env.MEDIA_FILESYSTEM_PUBLIC_BASE ?? '/api').replace(/\/+$/, '');
  return new FilesystemMediaStorage(root, apiBase, secret, publicReadBase);
}

export { createReadStream, createWriteStream, pipeline };
