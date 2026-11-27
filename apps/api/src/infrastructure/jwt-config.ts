export interface JwtRuntimeConfig {
  accessSecret: string;
  refreshSecret: string;
  issuer: string;
}

/** Reads JWT capability configuration at the application boundary. */
export function jwtConfigFromEnv(env: NodeJS.ProcessEnv = process.env): JwtRuntimeConfig {
  const accessSecret = env.JWT_ACCESS_SECRET;
  const refreshSecret = env.JWT_REFRESH_SECRET;
  if (!accessSecret || !refreshSecret) {
    throw new Error('JWT access and refresh secrets are required');
  }
  return Object.freeze({
    accessSecret,
    refreshSecret,
    issuer: env.JWT_ISSUER ?? 'spareparts-platform',
  });
}
