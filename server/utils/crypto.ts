import crypto from 'node:crypto';
import { env } from '../config/env';

export function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

export function verifyPassword(password: string, expectedHash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function signSessionToken(userId: string): string {
  const payload = `${userId}.${crypto.randomBytes(24).toString('hex')}`;
  const sig = crypto.createHmac('sha256', env.sessionSecret).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifySessionSignature(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const payload = `${parts[0]}.${parts[1]}`;
  const providedSig = parts[2];
  if (!/^[0-9a-f]{64}$/i.test(providedSig)) return false;
  const expectedSig = crypto.createHmac('sha256', env.sessionSecret).update(payload).digest('hex');
  const a = Buffer.from(providedSig, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function generateCorrelationId(): string {
  return `corr_${crypto.randomBytes(3).toString('hex')}`;
}

export function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(4).toString('hex')}`;
}
