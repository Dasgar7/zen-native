/**
 * The image providers behind POST /api/image.
 *
 * The app never calls a provider. It calls our own route, and this file decides
 * who makes the picture. GNX Image 1.0 is the real provider. Until it is
 * ready, Pollinations may stand in as a free, keyless fallback.
 *
 * TO SWAP THE PROVIDER, CHANGE THIS ONE LINE:
 *   export const PROVIDER_ORDER: ProviderId[] = ['gnx', 'pollinations'];
 * Put 'gnx' first when GNX_IMAGE_URL is set. Use ['pollinations'] to turn the
 * stand-in on alone, or [] to turn image generation off.
 */

export type ProviderId = 'gnx' | 'pollinations';

/** Tried left to right. A provider that is not ready is skipped silently. */
export const PROVIDER_ORDER: ProviderId[] = ['gnx', 'pollinations'];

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
  /** What the app shows on the card. Never "GNX Image" for a stand-in. */
  label: string;
  model: string;
};

/** The provider is up but has no free slot right now. */
export class ProviderBusyError extends Error {
  constructor(readonly retryAfterSeconds: number, message: string) {
    super(message);
  }
}

/** No provider planned for this request right now. */
export class ProviderOfflineError extends Error {}

type Provider = {
  id: ProviderId;
  label: string;
  /** False when the server has no address or key for it. */
  ready: () => boolean;
  generate: (request: GenerationRequest, signal: AbortSignal) => Promise<GenerationResult>;
};

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** GNX Image 1.0: our own model, served at GNX_IMAGE_URL. */
const gnx: Provider = {
  id: 'gnx',
  label: 'GNX Image 1.0',
  ready: () => Boolean(gnxBaseUrl()),
  async generate(request, signal) {
    const base = gnxBaseUrl();
    if (!base) throw new ProviderOfflineError('GNX Image is not running yet.');
    const res = await fetch(`${base}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'image/*' },
      body: JSON.stringify({
        prompt: request.prompt,
        width: request.width,
        height: request.height,
        ...(request.seed !== undefined ? { seed: request.seed } : {}),
      }),
      signal,
    });
    if (res.status === 429 || res.status === 503) {
      throw new ProviderBusyError(readRetryAfter(res), 'GNX Image is busy.');
    }
    const bytes = await readBytes(res, 'GNX Image');
    return { bytes, mime: mimeOf(res, bytes), provider: 'gnx', label: 'GNX Image 1.0', model: 'gnx-image-1.0' };
  },
};

/**
 * Temporary stand-in: Pollinations, free and keyless. It allows one picture per
 * 45 seconds per IP, so the server reports the wait instead of hanging. Its
 * pictures are never labelled as GNX Image.
 */
const pollinations: Provider = {
  id: 'pollinations',
  label: 'Pollinations',
  ready: () => true,
  async generate(request, signal) {
    const url = new URL(`https://image.pollinations.ai/prompt/${encodeURIComponent(request.prompt)}`);
    url.searchParams.set('width', String(request.width));
    url.searchParams.set('height', String(request.height));
    url.searchParams.set('nologo', 'true');
    url.searchParams.set('seed', String(request.seed ?? Math.floor(Math.random() * 1_000_000)));
    const res = await fetch(url, {
      headers: { Accept: 'image/jpeg,image/png', 'User-Agent': 'Zen/1.0 (ai.zen.app)' },
      signal,
    });
    if (res.status === 402 || res.status === 429) {
      throw new ProviderBusyError(readRetryAfter(res, 50), 'The free image slot is busy.');
    }
    const bytes = await readBytes(res, 'Pollinations');
    return {
      bytes,
      mime: mimeOf(res, bytes),
      provider: 'pollinations',
      label: 'Pollinations',
      model: 'pollinations-free',
    };
  },
};

const ALL: Record<ProviderId, Provider> = { gnx, pollinations };

function gnxBaseUrl(): string {
  return (process.env.GNX_IMAGE_URL || '').trim().replace(/\/+$/, '');
}

function readRetryAfter(res: Response, fallback = 45): number {
  const header = res.headers.get('retry-after');
  const asNumber = header ? Number(header) : NaN;
  if (Number.isFinite(asNumber) && asNumber > 0) return Math.min(Math.ceil(asNumber), 300);
  if (header) {
    const asDate = Date.parse(header);
    if (Number.isFinite(asDate)) {
      const seconds = Math.ceil((asDate - Date.now()) / 1000);
      if (seconds > 0) return Math.min(seconds, 300);
    }
  }
  return fallback;
}

function mimeOf(res: Response, bytes: Buffer): 'image/jpeg' | 'image/png' {
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (type.includes('png')) return 'image/png';
  if (type.includes('jpeg') || type.includes('jpg')) return 'image/jpeg';
  // Fall back to the file signature: a PNG starts with 89 50 4E 47.
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return 'image/png';
  return 'image/jpeg';
}

async function readBytes(res: Response, name: string): Promise<Buffer> {
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new ProviderOfflineError(`${name} answered HTTP ${res.status}${detail ? `: ${detail.slice(0, 160)}` : ''}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new ProviderOfflineError(`${name} sent an empty picture.`);
  if (bytes.length > 12_000_000) throw new ProviderOfflineError(`${name} sent a picture that is too large.`);
  return bytes;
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
 * Make one picture. Tries each provider in PROVIDER_ORDER and returns the first
 * answer. A busy provider is remembered so the app can wait for that slot.
 */
export async function generateImage(request: GenerationRequest): Promise<GenerationResult> {
  const prompt = request.prompt.trim().slice(0, 500);
  if (prompt.length < 2) throw new ProviderOfflineError('Send a longer prompt.');
  const width = clamp(Math.round(request.width), 256, 1536);
  const height = clamp(Math.round(request.height), 256, 1536);
  const wanted: GenerationRequest = { prompt, width, height, seed: request.seed };

  let busy: ProviderBusyError | undefined;
  let lastError: Error | undefined;
  for (const id of PROVIDER_ORDER) {
    const provider = ALL[id];
    if (!provider.ready()) continue;
    try {
      return await provider.generate(wanted, AbortSignal.timeout(90_000));
    } catch (err) {
      if (err instanceof ProviderBusyError) busy = err;
      else lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  if (busy) throw busy;
  if (lastError) throw lastError;
  throw new ProviderOfflineError('Image generation is not set up yet.');
}
