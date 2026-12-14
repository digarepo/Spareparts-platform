import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotpSecret,
  otpauthUri,
  verifyTotp,
} from './totp';

// RFC 6238 test vector: secret "12345678901234567890" ASCII → base32.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('totp', () => {
  it('round-trips base32 encoding', () => {
    const secret = generateTotpSecret();
    expect(base32Encode(base32Decode(secret))).toBe(secret);
  });

  it('verifies the RFC 6238 6-digit vector at T=59s', () => {
    // Step counter 1 → HOTP 94287082 → 6-digit truncation 287082.
    expect(verifyTotp('287082', RFC_SECRET, new Date(59_000))).toBe(true);
  });

  it('accepts adjacent steps for clock skew but rejects distant codes', () => {
    // The step-1 code still verifies one step later (T=89s is step 2).
    expect(verifyTotp('287082', RFC_SECRET, new Date(89_999))).toBe(true);
    // Two steps out it is rejected.
    expect(verifyTotp('287082', RFC_SECRET, new Date(120_000))).toBe(false);
  });

  it('rejects malformed codes', () => {
    expect(verifyTotp('abc123', RFC_SECRET)).toBe(false);
    expect(verifyTotp('1234567', RFC_SECRET)).toBe(false);
    expect(verifyTotp('', RFC_SECRET)).toBe(false);
  });

  it('builds a parseable otpauth URI', () => {
    const uri = otpauthUri({
      issuer: 'Spareparts Platform',
      account: 'a@b.et',
      secret: RFC_SECRET,
    });
    expect(uri.startsWith('otpauth://totp/')).toBe(true);
    expect(uri).toContain(`secret=${RFC_SECRET}`);
    expect(uri).toContain('period=30');
  });

  it('generates distinct recovery codes', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[0-9A-F]{8}-[0-9A-F]{8}$/);
  });
});
