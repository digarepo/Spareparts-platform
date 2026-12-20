/**
 * Format-consistency check for stored compliance evidence.
 *
 * @remarks Size and declared content type are client-supplied metadata; the
 * completion boundary additionally compares the stored object's leading
 * bytes against the declared format's magic signature before evidence may
 * activate. This is a narrow consistency control, not comprehensive file
 * safety validation: magic bytes say nothing about malformed structure,
 * embedded active content, or exploit payloads. Documents remain private,
 * are streamed inline only to authorized reviewers with nosniff headers,
 * and are never executed or rendered as trusted content. Structural
 * validation, scanning and deeper inspection are separate controls outside
 * this boundary.
 */
import type { MediaStorage } from '../tenant-catalog/media/media-storage';

interface Signature {
  readonly offset: number;
  readonly bytes: readonly number[];
}

const SIGNATURES: Record<string, readonly Signature[]> = {
  'application/pdf': [{ offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] }], // %PDF
  'image/jpeg': [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  'image/png': [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }],
  'image/webp': [
    { offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF
    { offset: 8, bytes: [0x57, 0x45, 0x42, 0x50] }, // WEBP
  ],
};

/** Reads at most `length` leading bytes of one stored object. */
async function readPrefix(storage: MediaStorage, key: string, length: number): Promise<Buffer> {
  const stream = await storage.openReadStream(key);
  return await new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;
    stream.on('data', (chunk: Buffer) => {
      if (received < length) {
        chunks.push(chunk.subarray(0, length - received));
        received += chunk.length;
      }
      if (received >= length) {
        stream.destroy();
      }
    });
    stream.on('close', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

/**
 * Verifies the stored object's magic bytes match the declared content type.
 *
 * @param storage - Active media storage adapter.
 * @param key - Object key of the stored upload.
 * @param contentType - Declared document content type.
 * @returns True only when the prefix matches every required signature.
 */
export async function matchesDeclaredContentType(
  storage: MediaStorage,
  key: string,
  contentType: string,
): Promise<boolean> {
  const signatures = SIGNATURES[contentType];
  if (!signatures) return false;
  try {
    const prefix = await readPrefix(storage, key, 16);
    return signatures.every((signature) =>
      signature.bytes.every((byte, index) => prefix[signature.offset + index] === byte),
    );
  } catch {
    return false;
  }
}
