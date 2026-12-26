/**
 * Fail fast in production when security-critical configuration is missing, instead of silently
 * falling back to development defaults (a predictable JWT secret, a localhost frontend URL).
 */
const REQUIRED_IN_PRODUCTION = ['JWT_SECRET', 'FRONTEND_URL', 'DATABASE_URL'] as const;

export const validateStartupEnv = (env: NodeJS.ProcessEnv = process.env): void => {
  if (env.NODE_ENV !== 'production') return;
  const missing = REQUIRED_IN_PRODUCTION.filter((name) => !env[name] || !env[name]!.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required production environment variable(s): ${missing.join(', ')}`);
  }
  if (env.JWT_SECRET && env.JWT_SECRET.trim().length < 32) {
    console.warn('⚠️  JWT_SECRET is shorter than 32 characters. Use a long random value in production.');
  }
};
