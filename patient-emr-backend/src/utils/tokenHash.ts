import crypto from 'crypto';

/**
 * One-way digest for bearer secrets (session tokens, password-reset tokens) before they are
 * stored. SHA-256 is appropriate here because the inputs are high-entropy random/PASETO-grade
 * tokens, not human passwords: a fast hash is sufficient and keeps per-request lookups cheap.
 */
export const hashOpaqueToken = (token: string): string =>
  crypto.createHash('sha256').update(token).digest('hex');
