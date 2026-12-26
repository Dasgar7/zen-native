import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { UserStore } from '../src/store.js';
import { signSession } from '../src/token.js';
import {
  PHOTO_UNREADABLE_REPLY,
  UNREADABLE_PHOTO_MARKER,
  buildContents,
  buildSmithMessages,
  ocrImage,
  systemPrompt,
} from '../src/chat.js';
import { cleanPhotoText, decodeGray, isSolveRequest, looksLikeSchoolwork, preprocessPhoto } from '../src/ocr.js';

process.env.SMITH_URL = 'https://smith.test';

const QUIET = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** A simple synthetic page photo: white paper with dark "ink" marks. */
function pagePng(width = 360, height = 480): string {
  const png = new PNG({ width, height });
  const px = (x: number, y: number, v: number) => {
    const i = (y * width + x) * 4;
    png.data[i] = v;
    png.data[i + 1] = v;
    png.data[i + 2] = v;
    png.data[i + 3] = 255;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = 248;
      // A dark desk border all around the page.
      if (x < 24 || y < 24 || x >= width - 24 || y >= height - 24) v = 40;
      // Three lines of "writing" in the middle of the page.
      const line = Math.floor((y - 150) / 45);
      if (y >= 150 && y < 280 && line >= 0 && line < 3 && x >= 90 && x < 270 && ((x + line * 7) % 23) > 5) v = 25;
      px(x, y, v);
    }
  }
  return PNG.sync.write(png).toString('base64');
}

const ocrJson = (text: string) =>
  new Response(JSON.stringify({ ParsedResults: [{ ParsedText: text }] }), { status: 200, headers: { 'content-type': 'application/json' } });

test('cleanPhotoText fixes powers and math symbols but keeps normal words', () => {
  assert.equal(cleanPhotoText('Solve for x:\n3x + 7 = 22\nx22-5x+6=0'), 'Solve for x:\n3x + 7 = 22\nx^2 - 5x + 6 = 0');
  assert.equal(cleanPhotoText('2x² − 8 ÷ 4 = 0'), '2x^2 - 8 / 4 = 0');
  assert.equal(
    cleanPhotoText('The meeting is moved to Monday at 10 AM in room 204. Please bring the quarterly report.'),
    'The meeting is moved to Monday at 10 AM in room 204. Please bring the quarterly report.',
  );
});

test('schoolwork and Solve detection separate math from normal notes', () => {
  assert.equal(looksLikeSchoolwork('Solve for x:\n3x + 7 = 22'), true);
  assert.equal(looksLikeSchoolwork('x^2 - 5x + 6 = 0'), true);
  assert.equal(looksLikeSchoolwork('Simplify 12 / 4 + 3'), true);
  assert.equal(looksLikeSchoolwork('The meeting is moved to Monday at 10 AM in room 204.'), false);
  assert.equal(isSolveRequest('[Photo: page.jpg] [Solve]'), true);
  assert.equal(isSolveRequest('Solve this.'), true);
  assert.equal(isSolveRequest('Look at this.'), false);
});

test('preprocessPhoto crops the page, boosts contrast and upscales the image', () => {
  const original = pagePng();
  const prepared = preprocessPhoto('image/png', original);
  assert.ok(prepared, 'the page photo is prepared for OCR');
  assert.equal(prepared.mimeType, 'image/jpeg');
  assert.notEqual(prepared.data, original);
  const gray = decodeGray('image/jpeg', prepared.data);
  assert.ok(gray);
  assert.ok(gray.width * gray.height > 360 * 480, 'the image is upscaled');
  let dark = 0;
  let light = 0;
  for (const v of gray.gray) {
    if (v < 40) dark++;
    if (v > 220) light++;
  }
  assert.ok(dark > 50, 'ink stays near black');
  assert.ok(light > 1000, 'paper stays near white');
});

test('ocrImage sends OCR.space engine 2 with a preprocessed page and cleans the text', async () => {
  const original = pagePng();
  const calls: URLSearchParams[] = [];
  const fake = (async (input: any, init: any) => {
    assert.match(String(input), /api\.ocr\.space\/parse\/image/);
    const body = new URLSearchParams(String(init.body));
    calls.push(body);
    return ocrJson('Solve for x:\n3x + 7 = 22\nx22-5x+6=0');
  }) as unknown as typeof fetch;
  const text = await ocrImage('image/png', original, fake);
  assert.equal(text, 'Solve for x:\n3x + 7 = 22\nx^2 - 5x + 6 = 0');
  assert.equal(calls.length, 1, 'a good preprocessed read skips the second call');
  const body = calls[0]!;
  assert.equal(body.get('OCREngine'), '2');
  assert.equal(body.get('language'), 'eng');
  assert.equal(body.get('scale'), 'true');
  assert.equal(body.get('detectOrientation'), 'true');
  assert.match(String(body.get('base64Image')), /^data:image\/jpeg;base64,/);
  assert.notEqual(body.get('base64Image'), `data:image/png;base64,${original}`);
});

test('ocrImage falls back to the original photo when the preprocessed page reads nothing', async () => {
  const original = pagePng();
  const calls: string[] = [];
  let count = 0;
  const fake = (async (input: any, init: any) => {
    const body = new URLSearchParams(String(init.body));
    calls.push(String(body.get('base64Image')));
    count++;
    return ocrJson(count === 1 ? '' : 'Room 204 meeting at 10 AM');
  }) as unknown as typeof fetch;
  const text = await ocrImage('image/png', original, fake);
  assert.equal(text, 'Room 204 meeting at 10 AM');
  assert.equal(calls.length, 2);
  assert.match(calls[0]!, /^data:image\/jpeg;base64,/);
  assert.equal(calls[1], `data:image/png;base64,${original}`);
});

test('a Solve photo gives Smith the cleaned exercise and a clear solving task', async () => {
  const fake = (async (input: any) => {
    assert.match(String(input), /api\.ocr\.space/);
    return ocrJson('Solve for x:\n3x + 7 = 22\nx22-5x+6=0');
  }) as unknown as typeof fetch;
  const contents = buildContents([{
    role: 'user',
    parts: [
      { type: 'text', text: 'Solve this.' },
      { type: 'image', mimeType: 'image/png', data: 'not-a-real-image'.repeat(8), text: '[Photo: math.jpg] [Solve]' },
    ],
  }]);
  const messages = await buildSmithMessages(systemPrompt('Dasgar'), contents, fake);
  const user = messages.find(message => message.role === 'user')!;
  assert.match(user.content, /wants you to solve it/);
  assert.match(user.content, /step by step/);
  assert.match(user.content, /Show the steps/);
  assert.match(user.content, /solve each one separately/);
  assert.match(user.content, /Check each answer/);
  assert.match(user.content, /final answer/);
  assert.match(user.content, /x\^2 - 5x \+ 6 = 0/);
  assert.match(user.content, /3x \+ 7 = 22/);
  assert.doesNotMatch(user.content, /No text could be read/i);
});

test('a normal text photo keeps the photo answer message and gets no solving task', async () => {
  const fake = (async () => ocrJson('The meeting is moved to Monday at 10 AM in room 204. Please bring the quarterly report.')) as unknown as typeof fetch;
  const contents = buildContents([{
    role: 'user',
    parts: [{ type: 'image', mimeType: 'image/png', data: 'not-a-real-image'.repeat(8), text: '[Photo: note.jpg]' }],
  }]);
  const messages = await buildSmithMessages(systemPrompt('Dasgar'), contents, fake);
  const user = messages.find(message => message.role === 'user')!;
  assert.match(user.content, /Text read from the photo:/);
  assert.match(user.content, /The meeting is moved to Monday/);
  assert.match(user.content, /Answer Dasgar's request about this photo\./);
  assert.doesNotMatch(user.content, /Work it out step by step/);
});

test('a photo with no readable text becomes the clean fallback marker', async () => {
  const fake = (async () => ocrJson('')) as unknown as typeof fetch;
  const contents = buildContents([{
    role: 'user',
    parts: [{ type: 'image', mimeType: 'image/png', data: 'not-a-real-image'.repeat(8), text: '[Photo: blank.jpg]' }, { type: 'text', text: 'Look at this.' }],
  }]);
  const messages = await buildSmithMessages(systemPrompt('Dasgar'), contents, fake);
  const user = messages.find(message => message.role === 'user')!;
  assert.equal(user.content, UNREADABLE_PHOTO_MARKER);
});

async function harness(fetchImpl: typeof fetch) {
  const dir = await mkdtemp(join(tmpdir(), 'zen-photo-'));
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [], geminiApiKey: 'test' },
  );
  const store = new UserStore(dir);
  const app = buildApp({ env, store, log: QUIET, geminiFetch: fetchImpl });
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const user = await store.create({ providers: ['phone'], phone: '+14155550123', name: 'Dasgar' });
  const session = await signSession(env, user);
  return { app, base, session };
}

const sse = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    const encoder = new TextEncoder();
    for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    controller.close();
  },
});

const answerOf = (wire: string) => wire
  .split('\n\n')
  .map(chunk => chunk.trim())
  .filter(chunk => chunk.startsWith('data: {'))
  .map(chunk => JSON.parse(chunk.slice(6)) as Record<string, any>)
  .filter(event => event.type === 'text-delta')
  .map(event => String(event.delta))
  .join('');

test('end to end: a handwritten math photo reaches Smith with the cleaned problem and the answer streams back', async () => {
  const smithBodies: any[] = [];
  const fake = (async (input: any, init: any) => {
    const url = String(input);
    if (url.includes('api.ocr.space')) {
      return ocrJson('Solve for x:\n3x + 7 = 22\nx22-5x+6=0');
    }
    assert.match(url, /smith\.test\/v1\/chat\/completions/);
    const body = JSON.parse(String(init.body));
    smithBodies.push(body);
    return new Response(sse([
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: 'Steps: 3x = 15, x = 5.\\nFor x^2 - 5x + 6 = 0: (x - 2)(x - 3) = 0, so x = 2 or x = 3.' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n',
    ]), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const h = await harness(fake);
  try {
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${h.session.token}` },
      body: JSON.stringify({
        messages: [{
          id: '1',
          role: 'user',
          parts: [
            { type: 'text', text: 'Solve this.' },
            { type: 'image', mimeType: 'image/png', data: 'not-a-real-image'.repeat(8), text: '[Photo: math.jpg] [Solve]' },
          ],
        }],
        threadId: 'photo-test',
        mode: 'instant',
      }),
    });
    assert.equal(res.status, 200);
    const wire = await res.text();
    const answer = answerOf(wire);
    assert.match(answer, /x = 5/);
    assert.match(answer, /x = 2 or x = 3/);
    assert.equal(smithBodies.length, 1, 'one Smith answer');
    const sent = smithBodies[0].messages;
    const user = sent.find((message: any) => message.role === 'user');
    assert.match(user.content, /x\^2 - 5x \+ 6 = 0/);
    assert.match(user.content, /Show the steps/);
    assert.match(user.content, /final answer/);
  } finally {
    await h.app.close();
  }
});

test('end to end: an unreadable photo gets the short clean reply without asking Smith', async () => {
  let smithCalls = 0;
  const fake = (async (input: any) => {
    if (String(input).includes('api.ocr.space')) return ocrJson('');
    smithCalls++;
    return new Response('should not be called', { status: 500 });
  }) as unknown as typeof fetch;
  const h = await harness(fake);
  try {
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${h.session.token}` },
      body: JSON.stringify({
        messages: [{
          id: '1',
          role: 'user',
          parts: [
            { type: 'image', mimeType: 'image/png', data: 'not-a-real-image'.repeat(8), text: '[Photo: blank.jpg]' },
            { type: 'text', text: 'Look at this.' },
          ],
        }],
        threadId: 'photo-test',
        mode: 'instant',
      }),
    });
    assert.equal(res.status, 200);
    const wire = await res.text();
    assert.equal(answerOf(wire), PHOTO_UNREADABLE_REPLY);
    assert.equal(smithCalls, 0, 'Smith is not asked when the photo has no readable text');
    assert.doesNotMatch(wire, /idk, what's up/i);
  } finally {
    await h.app.close();
  }
});
