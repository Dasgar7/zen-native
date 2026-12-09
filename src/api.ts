/** HTTP client for the Zen auth server. */
import { API_BASE } from './env';

export type SessionUser = {
  id: string;
  phone?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  provider: 'phone' | 'google';
};

export type Session = {
  token: string;
  expiresAt: string;
  user: SessionUser;
};

export type StartResult = {
  requestId: string;
  phone: string;
  expiresAt: string;
  resendAfterSeconds: number;
  codeLength: number;
  devCode?: string;
};

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

type ErrorBody = { error?: { code?: string; message?: string; retryAfterSeconds?: number } };

async function post<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError('network', 'No connection. Check your network and try again.', 0);
  } finally {
    clearTimeout(timer);
  }

  const json = (await res.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!res.ok) {
    const error = json?.error;
    throw new ApiError(
      error?.code || 'server_error',
      error?.message || 'Something went wrong. Please try again.',
      res.status,
      error?.retryAfterSeconds,
    );
  }
  if (!json) throw new ApiError('server_error', 'The server sent an empty answer. Try again.', res.status);
  return json;
}

export const startPhoneSignIn = (countryCode: string, phone: string) =>
  post<StartResult>('/auth/phone/start', { countryCode, phone });

export const verifyPhoneCode = (requestId: string, code: string) =>
  post<Session>('/auth/phone/verify', { requestId, code });

export const signInWithGoogleIdToken = (idToken: string) =>
  post<Session>('/auth/google', { idToken });
