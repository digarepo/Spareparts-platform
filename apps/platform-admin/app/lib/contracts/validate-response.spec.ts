import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import { ContractValidationError } from '../api/errors';
import { setContractValidationReporter, type ContractValidationDiagnostic } from './diagnostics';
import { validateResponseContract } from './validate-response';

describe('validateResponseContract', () => {
  it('returns parsed data when the payload satisfies the contract', () => {
    const schema = z.object({ ok: z.literal(true), count: z.number().int().default(0) });

    expect(
      validateResponseContract(schema, { ok: true }, { method: 'GET', path: '/example' }),
    ).toEqual({ ok: true, count: 0 });
  });

  it('throws a contract error with operation, correlation, and sanitized issue metadata', () => {
    const diagnostics: ContractValidationDiagnostic[] = [];
    const restoreReporter = setContractValidationReporter((diagnostic) => {
      diagnostics.push(diagnostic);
    });
    const schema = z.object({ nested: z.object({ required: z.string() }) });

    try {
      expect(() =>
        validateResponseContract(
          schema,
          { nested: { required: 42 }, secretValue: 'do-not-log-me' },
          { method: 'POST', path: '/example', correlationId: 'corr-contract-1' },
        ),
      ).toThrow(ContractValidationError);
    } finally {
      restoreReporter();
    }

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      operation: 'POST /example',
      correlationId: 'corr-contract-1',
      issueCount: 1,
    });
    expect(diagnostics[0]?.issuePaths[0]).toContain('nested.required');
    expect(JSON.stringify(diagnostics[0])).not.toContain('do-not-log-me');
  });

  it('does not include query-string data in diagnostics or thrown errors', () => {
    const diagnostics: ContractValidationDiagnostic[] = [];
    const restoreReporter = setContractValidationReporter((diagnostic) => {
      diagnostics.push(diagnostic);
    });
    const schema = z.object({ ok: z.literal(true) });

    try {
      expect(() =>
        validateResponseContract(
          schema,
          { ok: false },
          { method: 'GET', path: '/audit?q=sensitive-query', correlationId: 'corr-contract-2' },
        ),
      ).toThrow(ContractValidationError);
    } finally {
      restoreReporter();
    }

    expect(diagnostics[0]?.operation).toBe('GET /audit');
    expect(JSON.stringify(diagnostics[0])).not.toContain('sensitive-query');
  });

  it('exposes sanitized issue paths on the thrown error', () => {
    const schema = z.object({ ok: z.literal(true) });

    try {
      validateResponseContract(schema, { ok: false }, { method: 'GET', path: '/example' });
      expect.unreachable('validation should fail');
    } catch (error) {
      expect(error).toBeInstanceOf(ContractValidationError);
      expect(error).toMatchObject({
        operation: 'GET /example',
        issuePaths: expect.arrayContaining([expect.stringContaining('ok')]),
      });
    }
  });
});
