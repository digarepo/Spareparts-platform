/**
 * Startup-configured availability gates.
 *
 * Gates may only control whether a fully designed capability is available.
 * They must never select alternate business semantics or domain truth.
 */
export function isFeatureEnabled(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!/^[A-Z0-9_]+$/.test(name))
    throw new Error('Feature gate names must be uppercase snake case');
  const value = env[`FEATURE_${name}`];
  return value === 'true' || value === '1';
}

export function configuredFeatureGates(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env)
    .filter((key) => key.startsWith('FEATURE_'))
    .map((key) => key.slice('FEATURE_'.length))
    .sort();
}

export function assertValidFeatureGateValues(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of configuredFeatureGates(env)) {
    const value = env[`FEATURE_${name}`];
    if (!['true', 'false', '1', '0', undefined].includes(value)) {
      throw new Error(`FEATURE_${name} must be true, false, 1, or 0`);
    }
  }
}
