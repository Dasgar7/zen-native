/**
 * The image routes on the Zen server. The app never talks to an image service
 * itself: one route makes the picture, and the server decides who makes it.
 */
import { API_BASE } from './env';

/** One picture, as the server describes it. */
export type ZenImage = {
  id: string;
  prompt: string;
  /** Which provider made it: "gnx" or the temporary stand-in. */
  provider: string;
  /** What the card shows, for example "GNX Image 1.0". */
  label: string;
  model: string;
  /** The newest version number, and how many there are. */
  version: number;
  versions: number;
  width: number;
  height: number;
  /** Route on our server: /api/image/<id>/file?v=<n> */
  path: string;
  createdAt: string;
};

export class ImageApiError extends Error {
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

async function call<T>(path: string, token: string, body?: Record<string, unknown>, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
  } catch {
    throw new ImageApiError('network', 'No connection. Check your network and try again.', 0);
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!res.ok) {
    const error = json?.error;
    throw new ImageApiError(
      error?.code || 'server_error',
      error?.message || 'Zen could not do that. Try again.',
      res.status,
      error?.retryAfterSeconds,
    );
  }
  if (!json) throw new ImageApiError('server_error', 'The server sent an empty answer. Try again.', res.status);
  return json;
}

/** Ask Zen for a picture. One route, whatever provider is behind it. */
export const generateImage = (token: string, prompt: string, size?: { width: number; height: number }) =>
  call<{ image: ZenImage }>('/api/image', token, {
    prompt,
    ...(size ? { width: size.width, height: size.height } : {}),
  }, 120_000).then(r => r.image);

export const fetchImage = (token: string, id: string) =>
  call<{ image: ZenImage }>(`/api/image/${encodeURIComponent(id)}`, token).then(r => r.image);

/** Save the finished picture as a new version. The old version stays on the server. */
export const saveImageVersion = (
  token: string,
  id: string,
  input: { image: string; width: number; height: number; op?: string },
) =>
  call<{ image: ZenImage }>(`/api/image/${encodeURIComponent(id)}/version`, token, {
    image: input.image,
    width: input.width,
    height: input.height,
    ...(input.op ? { op: input.op } : {}),
  }, 60_000).then(r => r.image);

/** The one free AI edit: cut the subject out. The server calls the free service. */
export const removeImageBackground = (token: string, id: string) =>
  call<{ image: ZenImage }>(`/api/image/${encodeURIComponent(id)}/op`, token, { op: 'remove-bg' }, 90_000).then(
    r => r.image,
  );

/** A link the phone can load. The session token rides in the query string. */
export const imageUri = (image: ZenImage, token: string) => {
  const base = `${API_BASE}${image.path}`;
  return `${base}${base.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
};
