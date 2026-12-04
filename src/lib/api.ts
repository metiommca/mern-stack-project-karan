import type { Organization, UserRecord } from '../types';

export type SafeUser = Omit<UserRecord, 'passwordHash' | 'passwordSalt' | 'createdAt'>;

const PRODUCTION_BACKEND_URL = 'https://mern-stack-project-karan-1.onrender.com';

const rawEnvBase = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.PROD ? PRODUCTION_BACKEND_URL : '')
).trim();

/**
 * Normalized backend origin (never ends with `/` or `/api` so paths like `/api/auth/login`
 * never produce duplicate `/api/api/...` prefixes).
 */
export const API_BASE_URL = rawEnvBase.replace(/\/+$/, '').replace(/\/api$/i, '');

export function buildApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(buildApiUrl(path), {
    credentials: 'include',
    ...options,
    headers,
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;

  if (!res.ok) {
    const msg =
      (data && (typeof data.error === 'string' ? data.error : typeof data.message === 'string' ? data.message : '')) ||
      `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export interface AuthSessionState {
  user: SafeUser | null;
  organization: Organization | null;
  unreadAlerts: number;
}
