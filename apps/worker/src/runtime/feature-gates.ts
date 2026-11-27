/** Startup availability gates. Gates never select alternate domain semantics. */
export function isFeatureEnabled(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!/^[A-Z0-9_]+$/.test(name))
    throw new Error('Feature gate names must be uppercase snake case');
  const value = env[`FEATURE_${name}`];
  if (!['true', 'false', '1', '0', undefined].includes(value)) {
    throw new Error(`FEATURE_${name} must be true, false, 1, or 0`);
  }
  return value === 'true' || value === '1';
}

/** Validates every configured worker availability gate at startup. */
export function assertValidFeatureGateValues(env: NodeJS.ProcessEnv = process.env): void {
  for (const key of Object.keys(env).filter((name) => name.startsWith('FEATURE_'))) {
    const value = env[key];
    if (!['true', 'false', '1', '0', undefined].includes(value)) {
      throw new Error(`${key} must be true, false, 1, or 0`);
    }
  }
}
