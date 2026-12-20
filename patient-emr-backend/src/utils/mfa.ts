import crypto from 'crypto';

// RFC 6238 TOTP (SHA-1, 30 s step, 6 digits) implemented on Node's crypto so no
// extra auth dependency is needed. Secrets are stored encrypted with AES-256-GCM.
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1; // accept the previous/next step for clock drift
export const RECOVERY_CODE_COUNT = 10;

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// Crockford-style alphabet for human-typed recovery codes (no I, L, O, U).
const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

const b64urlToBuf = (s: string): Buffer => Buffer.from(s, 'base64url');

export const base32Encode = (buf: Buffer): string => {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
};

export const base32Decode = (input: string): Buffer => {
  const clean = input.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
};

export const generateTotpSecret = (): string => base32Encode(crypto.randomBytes(20));

export const generateTotp = (secret: string, forTime: number = Date.now()): string => {
  const counter = Math.floor(forTime / 1000 / TOTP_STEP_SECONDS);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
};

export const verifyTotp = (secret: string | null | undefined, token: string, forTime: number = Date.now()): boolean => {
  const code = (token || '').replace(/\s+/g, '');
  if (!secret || !/^\d{6}$/.test(code)) return false;
  let valid = false;
  for (let i = -TOTP_WINDOW; i <= TOTP_WINDOW; i++) {
    const expected = generateTotp(secret, forTime + i * TOTP_STEP_SECONDS * 1000);
    // Constant-time compare; loop over all offsets so timing does not reveal which matched.
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))) valid = true;
  }
  return valid;
};

// Key for encrypting TOTP secrets at rest: dedicated MFA secret when provided, else derived from JWT_SECRET.
const encryptionKey = (): Buffer => {
  const material = process.env.MFA_ENCRYPTION_KEY || process.env.JWT_SECRET || 'fallback-secret-change-in-production';
  return crypto.createHash('sha256').update(material).digest();
};

export const encryptSecret = (plain: string): string => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${ct.toString('base64url')}`;
};

export const decryptSecret = (stored: string | null | undefined): string | null => {
  if (!stored) return null;
  if (!stored.startsWith('v1:')) return stored; // legacy/plain value (not written by this code)
  try {
    const [, ivPart, tagPart, ctPart] = stored.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), b64urlToBuf(ivPart));
    decipher.setAuthTag(b64urlToBuf(tagPart));
    return Buffer.concat([decipher.update(b64urlToBuf(ctPart)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
};

export const buildOtpauthUrl = (accountEmail: string, secret: string, issuer = 'MediCore EMR'): string => {
  const label = encodeURIComponent(`${issuer}:${accountEmail}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
};

export const normalizeRecoveryCode = (code: string): string =>
  (code || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

export const hashRecoveryCode = (code: string): string =>
  crypto.createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');

export const generateRecoveryCodes = (count: number = RECOVERY_CODE_COUNT): string[] => {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (const b of bytes) raw += RECOVERY_ALPHABET[b & 31];
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
};
