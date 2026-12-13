/**
 * Images made in Zen: one route in, one picture out, plus the versions the
 * editor keeps.
 *
 * The app only ever calls these routes. Who makes the picture is decided in
 * imageproviders.ts, so the app has no provider and no key in it.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Env } from './env.js';
import { verifySession } from './token.js';
import { ProviderBusyError, ProviderOfflineError, generateImage, providerStatus } from './imageproviders.js';

export type BotLog = { info: (m: string) => void; warn: (m: string) => void; error: (m: string) => void };

type Mime = 'image/jpeg' | 'image/png';

type ImageVersion = {
  n: number;
  w: number;
  h: number;
  mime: Mime;
  bytes: number;
  /** "generate", "edit", "remove-bg". */
  op: string;
  createdAt: string;
};

type ImageRecord = {
  id: string;
  userId: string;
  prompt: string;
  provider: string;
  label: string;
  model: string;
  createdAt: string;
  updatedAt: string;
  versions: ImageVersion[];
};

/** The shape the app reads. */
type PublicImage = {
  id: string;
  prompt: string;
  provider: string;
  label: string;
  model: string;
  version: number;
  versions: number;
  width: number;
  height: number;
  path: string;
  createdAt: string;
};

const MAX_UPLOAD_BYTES = 8_000_000;
const DEFAULT_SIZE = 1024;

const fail = (reply: FastifyReply, status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  reply.status(status).send({ error: { code, message, ...extra } });

const safeId = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, '');

function imageDir(env: Env, userId: string, id: string): string {
  return join(env.dataDir, 'images', safeId(userId), safeId(id));
}

function versionFile(env: Env, userId: string, id: string, version: ImageVersion): string {
  return join(imageDir(env, userId, id), `v${version.n}.${version.mime === 'image/png' ? 'png' : 'jpg'}`);
}

async function readRecord(env: Env, userId: string, id: string): Promise<ImageRecord | undefined> {
  try {
    const raw = await readFile(join(imageDir(env, userId, id), 'meta.json'), 'utf8');
    const parsed = JSON.parse(raw) as ImageRecord;
    if (!parsed || parsed.userId !== userId || !Array.isArray(parsed.versions) || !parsed.versions.length) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

async function writeRecord(env: Env, record: ImageRecord): Promise<void> {
  const dir = imageDir(env, record.userId, record.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'meta.json'), JSON.stringify(record, null, 2), 'utf8');
}

const latest = (record: ImageRecord) => record.versions[record.versions.length - 1]!;

const publicImage = (record: ImageRecord): PublicImage => {
  const last = latest(record);
  return {
    id: record.id,
    prompt: record.prompt,
    provider: record.provider,
    label: record.label,
    model: record.model,
    version: last.n,
    versions: record.versions.length,
    width: last.w,
    height: last.h,
    path: `/api/image/${record.id}/file?v=${last.n}`,
    createdAt: record.createdAt,
  };
};

/** A JPEG or PNG from the app, as a data URL or bare base64. */
function decodeUpload(input: string): { bytes: Buffer; mime: Mime } {
  const raw = input.startsWith('data:') ? input.slice(input.indexOf(',') + 1) : input;
  if (!raw || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw new Error('The picture is not valid image data.');
  const bytes = Buffer.from(raw, 'base64');
  if (!bytes.length) throw new Error('The picture is empty.');
  if (bytes.length > MAX_UPLOAD_BYTES) throw new Error('The picture is too large. Use one under 8 MB.');
  const png = bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50;
  const jpeg = bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!png && !jpeg) throw new Error('Save the picture as a JPEG or PNG.');
  return { bytes, mime: png ? 'image/png' : 'image/jpeg' };
}

/** The signed in user id, from the header or from ?token= on a picture link. */
async function userIdOf(env: Env, request: FastifyRequest): Promise<string> {
  const header = request.headers.authorization || '';
  const fromHeader = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const query = (request.query as { token?: string } | undefined)?.token || '';
  const token = fromHeader || query;
  if (!token) throw new Error('Sign in first.');
  const claims = await verifySession(env, token);
  if (!claims) throw new Error('Your session expired. Sign in again.');
  return claims.sub;
}

/**
 * Cut the subject out with a free, keyless service, so nothing has to be paid
 * for or signed up to. When it is down the app offers the Eraser instead.
 */
async function removeBackground(bytes: Buffer, mime: Mime): Promise<Buffer> {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), mime === 'image/png' ? 'in.png' : 'in.jpg');
  const res = await fetch('https://bgninja.com/api/remove', {
    method: 'POST',
    body: form,
    headers: { Accept: 'image/png', 'User-Agent': 'Zen/1.0 (ai.zen.app)' },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`The cutout service answered HTTP ${res.status}.`);
  const out = Buffer.from(await res.arrayBuffer());
  if (out.length < 64 || out[0] !== 0x89 || out[1] !== 0x50) throw new Error('The cutout service sent no picture.');
  return out;
}

export function registerImageRoutes(app: FastifyInstance, env: Env, log: BotLog): void {
  // Who is in line right now. No secrets here.
  app.get('/api/image/health', async () => ({
    ok: true,
    providers: providerStatus(),
    gnxConfigured: providerStatus().some(p => p.id === 'gnx' && p.ready),
  }));

  // ---- Make one picture ----
  app.post('/api/image', { bodyLimit: 32 * 1024 }, async (request, reply) => {
    let userId: string;
    try {
      userId = await userIdOf(env, request);
    } catch (err) {
      return fail(reply, 401, 'unauthorized', err instanceof Error ? err.message : 'Sign in first.');
    }
    const body = (request.body || {}) as Record<string, unknown>;
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (prompt.length < 2) return fail(reply, 400, 'invalid_prompt', 'Type what you want to see.');
    const width = typeof body.width === 'number' ? body.width : DEFAULT_SIZE;
    const height = typeof body.height === 'number' ? body.height : DEFAULT_SIZE;

    try {
      const result = await generateImage({ prompt, width, height });
      const now = new Date().toISOString();
      const record: ImageRecord = {
        id: randomUUID(),
        userId,
        prompt,
        provider: result.provider,
        label: result.label,
        model: result.model,
        createdAt: now,
        updatedAt: now,
        versions: [{ n: 1, w: Math.round(width), h: Math.round(height), mime: result.mime, bytes: result.bytes.length, op: 'generate', createdAt: now }],
      };
      const dir = imageDir(env, userId, record.id);
      await mkdir(dir, { recursive: true });
      await writeFile(versionFile(env, userId, record.id, record.versions[0]!), result.bytes);
      await writeRecord(env, record);
      log.info(`Made an image with ${result.provider} (${result.bytes.length} bytes).`);
      return reply.send({ image: publicImage(record) });
    } catch (err) {
      if (err instanceof ProviderBusyError) {
        return fail(reply, 503, 'image_busy', 'The free picture slot is busy. Zen is waiting for it.', {
          retryAfterSeconds: err.retryAfterSeconds,
        });
      }
      if (err instanceof ProviderOfflineError) {
        log.warn(`Image generation failed: ${err.message}`);
        return fail(reply, 503, 'image_offline', 'Zen could not make a picture right now.');
      }
      log.warn(`Image generation failed: ${err instanceof Error ? err.message : String(err)}`);
      return fail(reply, 503, 'image_offline', 'Zen could not make a picture right now.');
    }
  });

  // ---- Read one picture ----
  app.get('/api/image/:id', async (request, reply) => {
    let userId: string;
    try {
      userId = await userIdOf(env, request);
    } catch (err) {
      return fail(reply, 401, 'unauthorized', err instanceof Error ? err.message : 'Sign in first.');
    }
    const { id } = request.params as { id: string };
    const record = await readRecord(env, userId, id);
    if (!record) return fail(reply, 404, 'not_found', 'That picture is gone.');
    return reply.send({ image: publicImage(record) });
  });

  app.get('/api/image/:id/file', async (request, reply) => {
    let userId: string;
    try {
      userId = await userIdOf(env, request);
    } catch (err) {
      return fail(reply, 401, 'unauthorized', err instanceof Error ? err.message : 'Sign in first.');
    }
    const { id } = request.params as { id: string };
    const record = await readRecord(env, userId, id);
    if (!record) return fail(reply, 404, 'not_found', 'That picture is gone.');
    const wanted = Number((request.query as { v?: string }).v || '');
    const version = record.versions.find(v => v.n === wanted) || latest(record);
    try {
      const bytes = await readFile(versionFile(env, userId, id, version));
      reply.header('Cache-Control', 'private, max-age=86400');
      return reply.type(version.mime).send(bytes);
    } catch {
      return fail(reply, 404, 'not_found', 'That version is gone.');
    }
  });

  // ---- Save an edited version. The old one is kept. ----
  app.post('/api/image/:id/version', { bodyLimit: 12 * 1024 * 1024 }, async (request, reply) => {
    let userId: string;
    try {
      userId = await userIdOf(env, request);
    } catch (err) {
      return fail(reply, 401, 'unauthorized', err instanceof Error ? err.message : 'Sign in first.');
    }
    const { id } = request.params as { id: string };
    const record = await readRecord(env, userId, id);
    if (!record) return fail(reply, 404, 'not_found', 'That picture is gone.');
    const body = (request.body || {}) as Record<string, unknown>;
    const data = typeof body.image === 'string' ? body.image : '';
    if (!data) return fail(reply, 400, 'invalid_image', 'Send the picture.');
    let upload: { bytes: Buffer; mime: Mime };
    try {
      upload = decodeUpload(data);
    } catch (err) {
      return fail(reply, 400, 'invalid_image', err instanceof Error ? err.message : 'That picture is not valid.');
    }
    const n = latest(record).n + 1;
    const version: ImageVersion = {
      n,
      w: typeof body.width === 'number' ? Math.round(body.width) : latest(record).w,
      h: typeof body.height === 'number' ? Math.round(body.height) : latest(record).h,
      mime: upload.mime,
      bytes: upload.bytes.length,
      op: typeof body.op === 'string' ? body.op.slice(0, 40) : 'edit',
      createdAt: new Date().toISOString(),
    };
    record.versions.push(version);
    record.updatedAt = version.createdAt;
    await writeFile(versionFile(env, userId, id, version), upload.bytes);
    await writeRecord(env, record);
    return reply.send({ image: publicImage(record) });
  });

  // ---- The free AI edit: cut the subject out ----
  app.post('/api/image/:id/op', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    let userId: string;
    try {
      userId = await userIdOf(env, request);
    } catch (err) {
      return fail(reply, 401, 'unauthorized', err instanceof Error ? err.message : 'Sign in first.');
    }
    const { id } = request.params as { id: string };
    const record = await readRecord(env, userId, id);
    if (!record) return fail(reply, 404, 'not_found', 'That picture is gone.');
    const op = String((request.body as { op?: string } | null)?.op || '');
    if (op !== 'remove-bg' && op !== 'upscale') return fail(reply, 400, 'invalid_op', 'Zen does not know that edit.');

    // Upscale runs on the phone, so it never needs the network. Answer clearly.
    if (op === 'upscale') {
      return fail(reply, 501, 'op_local', 'Upscale runs on your phone. Zen does it there.');
    }

    const current = latest(record);
    let source: Buffer;
    try {
      source = await readFile(versionFile(env, userId, id, current));
    } catch {
      return fail(reply, 404, 'not_found', 'That version is gone.');
    }
    let cut: Buffer;
    try {
      cut = await removeBackground(source, current.mime);
    } catch (err) {
      log.warn(`Cutout failed: ${err instanceof Error ? err.message : String(err)}`);
      return fail(reply, 503, 'op_offline', 'The free cutout is busy. Use Eraser to do it by hand.');
    }
    const version: ImageVersion = {
      n: current.n + 1,
      w: current.w,
      h: current.h,
      mime: 'image/png',
      bytes: cut.length,
      op: 'remove-bg',
      createdAt: new Date().toISOString(),
    };
    record.versions.push(version);
    record.updatedAt = version.createdAt;
    await writeFile(versionFile(env, userId, id, version), cut);
    await writeRecord(env, record);
    return reply.send({ image: publicImage(record) });
  });
}
