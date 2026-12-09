/** HTTP client for the Zen auth server. */
import { API_BASE, API_CONFIGURED } from './env';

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

/** What POST /auth/phone/start answers. The app opens verifyLink in Telegram. */
export type StartResult = {
  token: string;
  phone: string;
  verifyLink: string;
  /** Seconds the link and the pending record stay valid. */
  expiresIn: number;
  resendAfterSeconds: number;
  codeLength: number;
  /** Only in server dev mode. */
  devCode?: string;
};

export type LinkStatus = 'waiting' | 'code_sent' | 'number_mismatch' | 'expired';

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

async function request<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<T> {
  if (!API_CONFIGURED) {
    throw new ApiError('config', 'The app has no server address. Set EXPO_PUBLIC_API_BASE_URL and rebuild.', 0);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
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

const post = <T>(path: string, body: Record<string, unknown>) => request<T>('POST', path, body);

export const startPhoneSignIn = (countryCode: string, phone: string) =>
  post<StartResult>('/auth/phone/start', { countryCode, phone });

/** Poll target while the user is in Telegram. */
export const phoneSignInStatus = (token: string) =>
  request<{ status: LinkStatus }>('GET', `/auth/phone/status/${encodeURIComponent(token)}`);

export const verifyPhoneCode = (phone: string, code: string) =>
  post<Session>('/auth/phone/verify', { phone, code });

export const signInWithGoogleIdToken = (idToken: string) =>
  post<Session>('/auth/google', { idToken });
