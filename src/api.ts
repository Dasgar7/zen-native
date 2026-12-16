/** HTTP client for the Zen auth server. */
import { API_BASE, API_CONFIGURED } from './env';
import type { Chat as SavedChat, StoredMessage } from './chats';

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

export type ConnectorInfo = {
  id: string;
  name: string;
  kind: 'oauth' | 'key' | 'soon';
  /** True when the server can really serve this connector now. */
  available: boolean;
  connected: boolean;
  method?: 'oauth' | 'key';
  account?: string;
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

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: Record<string, unknown>,
  token?: string,
  timeoutMs = 20_000,
): Promise<T> {
  if (!API_CONFIGURED) {
    throw new ApiError('config', 'The app has no server address. Set EXPO_PUBLIC_API_BASE_URL and rebuild.', 0);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError('network', 'No connection. Check your network and try again.', 0);
  } finally {
    clearTimeout(timer);
  }

  // A 204 answer (for example after a delete) has no body, and that is a success.
  const raw = res.status === 204 ? '' : await res.text();
  let json: (T & ErrorBody) | null = null;
  if (raw) {
    try { json = JSON.parse(raw) as T & ErrorBody; } catch { json = null; }
  }
  if (res.ok && res.status === 204) return undefined as T;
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

/**
 * The code signs in a new user, or adds the number to the account of the
 * token we pass, so both routes end on one user id.
 */
export const verifyPhoneCode = (phone: string, code: string, token?: string) =>
  request<Session>('POST', '/auth/phone/verify', { phone, code }, token);

/** Same for Google: a token links the Google account to that user. */
export const signInWithGoogleIdToken = (idToken: string, token?: string) =>
  request<Session>('POST', '/auth/google', { idToken }, token);

/** The account as the server has it (name and photo may be newer than the session). */
export const fetchMe = (token: string) => request<{ user: SessionUser }>('GET', '/auth/me', undefined, token);

/** Save a name, a photo, or both. A field that is not sent keeps its old value. */
export const saveProfile = (token: string, patch: { name?: string; photo?: string }) =>
  request<{ user: SessionUser }>('PATCH', '/auth/me', patch, token);

export const listConnectors = (token: string) =>
  request<{ connectors: ConnectorInfo[] }>('GET', '/connectors', undefined, token);

export const startConnector = (token: string, id: string) =>
  request<{ url: string }>('POST', `/connectors/${encodeURIComponent(id)}/start`, {}, token);

export const saveConnectorKey = (token: string, id: string, key: string) =>
  request<{ connected: boolean }>('POST', `/connectors/${encodeURIComponent(id)}/key`, { key }, token);

export const removeConnector = (token: string, id: string) =>
  request<{ connected: boolean }>('DELETE', `/connectors/${encodeURIComponent(id)}`, undefined, token);

// ---- Saved chats (the server keeps them in Supabase for this account) ----
export const listChats = (token: string) => request<{ chats: SavedChat[] }>('GET', '/chats', undefined, token, 10_000);

export const createChat = (token: string, title?: string) =>
  request<{ chat: SavedChat }>('POST', '/chats', title ? { title } : {}, token, 6_000);

export const getChat = (token: string, id: string) =>
  request<{ chat: SavedChat; messages: StoredMessage[] }>('GET', `/chats/${encodeURIComponent(id)}`, undefined, token, 12_000);

export const appendMessage = (token: string, chatId: string, message: StoredMessage) =>
  request<{ message: StoredMessage; chat: SavedChat }>('POST', `/chats/${encodeURIComponent(chatId)}/messages`, message as unknown as Record<string, unknown>, token, 12_000);

export const renameChat = (token: string, id: string, title: string) =>
  request<{ chat: SavedChat }>('PATCH', `/chats/${encodeURIComponent(id)}`, { title }, token, 10_000);

export const deleteChat = (token: string, id: string) =>
  request<{ ok: boolean }>('DELETE', `/chats/${encodeURIComponent(id)}`, undefined, token, 10_000);

// ---- Memory (what Zen learns about this account from reactions and corrections) ----
export type FeedbackResult = {
  saved: boolean;
  updated?: boolean;
  topic?: string;
  line?: string;
  reason?: string;
};

/** Send a like or dislike, with the optional feedback text. The server keeps a memory only for a clear preference. */
export const sendFeedback = (
  token: string,
  input: { verdict: 'like' | 'dislike'; feedback?: string; question?: string; answer?: string; chatId?: string; messageId?: string },
) => request<FeedbackResult>('POST', '/memory/feedback', input as unknown as Record<string, unknown>, token, 12_000);
