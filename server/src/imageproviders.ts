/**
 * The image provider behind POST /api/image.
 *
 * The app never calls a provider. It calls our own route, and this file asks
 * GNX Image 1.0, our own model, at GNX_IMAGE_URL. There is no other model and
 * no fallback: if GNX Image cannot answer, the route says so and sends no
 * picture.
 */

export type ProviderId = 'gnx';

/** Tried left to right. Only GNX Image 1.0 is in line. */
export const PROVIDER_ORDER: ProviderId[] = ['gnx'];

/** The message the user sees when our model is not ready or not reachable. */
export const IMAGE_OFFLINE_MESSAGE = 'GNX Image is still learning this one';

export type GenerationRequest = {
  prompt: string;
  width: number;
  height: number;
  seed?: number;
};

export type GenerationResult = {
  bytes: Buffer;
  mime: 'image/jpeg' | 'image/png';
  provider: ProviderId;
  /** What the app shows on the card. */
  label: string;
  model: string;
};

/** GNX Image is up but has no free slot right now. */
export class ProviderBusyError extends Error {
  constructor(readonly retryAfterSeconds: number, message: string) {
    super(message);
  }
}

/** GNX Image did not answer, or is not set up. No picture is made. */
export class ProviderOfflineError extends Error {}

type Provider = {
  id: ProviderId;
  label: string;
  /** False when the server has no address for it. */
  ready: () => boolean;
  generate: (request: GenerationRequest, signal: AbortSignal) => Promise<GenerationResult>;
};

/** A small helper: keep a number inside a range. */
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** The largest side we ask for. The free model server takes about a minute. */
const MAX_SIZE = 384;
const STEPS = 20;

/** GNX Image 1.0: our own model, served at GNX_IMAGE_URL. */
const gnx: Provider = {
  id: 'gnx',
  label: 'GNX Image 1.0',
  ready: () => Boolean(gnxBaseUrl()),
  async generate(request, signal) {
    const base = gnxBaseUrl();
    if (!base) throw new ProviderOfflineError(IMAGE_OFFLINE_MESSAGE);
    const size = clamp(Math.round(Math.max(request.width, request.height)), 256, MAX_SIZE);
    const url = new URL(`${base}/v1/image.jpg`);
    url.searchParams.set('prompt', request.prompt);
    url.searchParams.set('steps', String(STEPS));
    url.searchParams.set('size', String(size));
    const res = await fetch(url, {
      headers: { Accept: 'image/jpeg,image/png', 'User-Agent': 'Zen/1.0 (ai.zen.app)' },
      signal,
    });
    if (res.status === 429 || res.status === 503) {
      throw new ProviderBusyError(readRetryAfter(res), 'GNX Image is busy.');
    }
    const type = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok) throw new ProviderOfflineError(`${IMAGE_OFFLINE_MESSAGE} (HTTP ${res.status})`);
    const bytes = Buffer.from(await res.arrayBuffer());
    // A page of HTML or JSON is not a picture, even when the status is 200.
    const looksImage = type.startsWith('image/') || (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) || (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50);
    if (!looksImage) throw new ProviderOfflineError(`${IMAGE_OFFLINE_MESSAGE} (no picture)`);
    if (!bytes.length) throw new ProviderOfflineError(`${IMAGE_OFFLINE_MESSAGE} (empty picture)`);
    if (bytes.length > 12_000_000) throw new ProviderOfflineError(`${IMAGE_OFFLINE_MESSAGE} (picture too large)`);
    return {
      bytes,
      mime: mimeOf(type, bytes),
      provider: 'gnx',
      label: 'GNX Image 1.0',
      model: 'gnx-image-1.0',
    };
  },
};

const ALL: Record<ProviderId, Provider> = { gnx };

function gnxBaseUrl(): string {
  return (process.env.GNX_IMAGE_URL || '').trim().replace(/\/+$/, '');
}

function readRetryAfter(res: Response, fallback = 20): number {
  const header = res.headers.get('retry-after');
  const asNumber = header ? Number(header) : NaN;
  if (Number.isFinite(asNumber) && asNumber > 0) return Math.min(Math.ceil(asNumber), 300);
  return fallback;
}

function mimeOf(type: string, bytes: Buffer): 'image/jpeg' | 'image/png' {
  if (type.includes('png')) return 'image/png';
  if (type.includes('jpeg') || type.includes('jpg')) return 'image/jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  return 'image/jpeg';
}

/** Which provider is first in line right now, for /api/image/health. */
export function providerStatus() {
  return PROVIDER_ORDER.map(id => ({
    id,
    label: ALL[id].label,
    ready: ALL[id].ready(),
  }));
}

/**
 * Make one picture with GNX Image 1.0. When our model does not answer, the
 * call fails with a clear message. No other model is tried.
 */
export async function generateImage(request: GenerationRequest): Promise<GenerationResult> {
  const prompt = request.prompt.trim().slice(0, 500);
  if (prompt.length < 2) throw new ProviderOfflineError('Send a longer prompt.');
  const width = clamp(Math.round(request.width), 256, MAX_SIZE);
  const height = clamp(Math.round(request.height), 256, MAX_SIZE);
  const wanted: GenerationRequest = { prompt, width, height, seed: request.seed };

  const provider = ALL.gnx;
  if (!provider.ready()) throw new ProviderOfflineError(IMAGE_OFFLINE_MESSAGE);
  try {
    return await provider.generate(wanted, AbortSignal.timeout(110_000));
  } catch (err) {
    if (err instanceof ProviderBusyError) throw err;
    // Keep the detail in the server log; the user gets the short line.
    if (err instanceof ProviderOfflineError) throw err;
    throw new ProviderOfflineError(`${IMAGE_OFFLINE_MESSAGE} (${err instanceof Error ? err.message : String(err)})`);
  }
}
