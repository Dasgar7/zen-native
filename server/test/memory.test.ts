import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { UserStore } from '../src/store.js';
import { signSession } from '../src/token.js';
import { ChatStore } from '../src/chats.js';
import { MemoryStore } from '../src/memorystore.js';
import {
  classifyTopic, isOneOff, memoryFromCorrection, memoryFromFeedback, memoryGuidance, memoryLine,
  TOPIC_APP, TOPIC_GAME_LOOK, TOPIC_OWN_EDITS, TOPIC_WORDING, type MemoryView,
} from '../src/memory.js';
import { FAKE_SMITH_URL, smithShim } from './smith-shim.js';

process.env.SMITH_URL = FAKE_SMITH_URL;

const QUIET = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** A small in-memory stand-in for the Supabase memories table. */
function fakeMemoryRest() {
  const rows: Array<Record<string, any>> = [];
  const calls: string[] = [];
  let seq = 0;
  const now = () => new Date(Date.UTC(2026, 11, 16, 10, 0, seq++)).toISOString();
  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const table = url.pathname.split('/').pop();
    const method = (init.method || 'GET').toUpperCase();
    const prefer = String(init.headers?.Prefer || '');
    const eq = (key: string) => url.searchParams.get(key)?.replace(/^eq\./, '');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const json = (data: unknown, status = 200) => new Response(data === undefined || data === null ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (table !== 'memories') return json([], 200);
    calls.push(`${method} ${url.search}`);
    if (method === 'GET') {
      let found = rows.filter(row => (!eq('user_id') || row.user_id === eq('user_id')) && (!eq('id') || row.id === eq('id')) && (!eq('topic') || row.topic === eq('topic')));
      found = [...found].sort((a, b) => (b.weight - a.weight) || String(b.updated_at).localeCompare(String(a.updated_at)));
      const limit = Number(url.searchParams.get('limit') || 0);
      if (limit) found = found.slice(0, limit);
      return json(found);
    }
    if (method === 'POST') {
      const row = { id: crypto.randomUUID(), weight: 1, count: 1, created_at: now(), updated_at: now(), ...body };
      rows.push(row);
      return json(prefer.includes('return=minimal') ? undefined : [row], 201);
    }
    if (method === 'PATCH') {
      const found = rows.filter(row => (!eq('id') || row.id === eq('id')) && (!eq('user_id') || row.user_id === eq('user_id')));
      for (const row of found) Object.assign(row, body);
      return json(found);
    }
    if (method === 'DELETE') {
      const found = rows.filter(row => (!eq('id') || row.id === eq('id')) && (!eq('user_id') || row.user_id === eq('user_id')));
      for (const row of found) rows.splice(rows.indexOf(row), 1);
      return json(found);
    }
    return json([], 200);
  }) as unknown as typeof fetch;
  return { fetchImpl, rows, calls };
}

const sseAnswer = (text: string) => new ReadableStream<Uint8Array>({
  start(controller) {
    controller.enqueue(new TextEncoder().encode(`data: {"candidates":[{"content":{"parts":[{"text":${JSON.stringify(text)}}]}}]}\n\n`));
    controller.close();
  },
});

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'zen-memory-'));
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'service-key' } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [], geminiApiKey: 'test-key' },
  );
  const store = new UserStore(dir);
  const rest = fakeMemoryRest();
  const memory = new MemoryStore({ url: 'https://sb.test', serviceRoleKey: 'service-key' }, () => undefined, 2000, rest.fetchImpl);
  const prompts: string[] = [];
  const geminiFetch = (async (_url: any, init: any) => {
    const body = JSON.parse(String(init.body));
    prompts.push(String(body.systemInstruction?.parts?.[0]?.text || ''));
    return new Response(sseAnswer('Here is the result.'), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const app = buildApp({ env, store, chats: new ChatStore(null), memory, geminiFetch: smithShim(geminiFetch), log: QUIET });
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  const userA = await store.create({ providers: ['phone'], phone: '+14155550201', name: 'Ada' });
  const userB = await store.create({ providers: ['phone'], phone: '+14155550202', name: 'Bob' });
  const a = (await signSession(env, userA)).token;
  const b = (await signSession(env, userB)).token;
  return { app, base, a, b, rest, prompts, userA, userB };
}

const auth = (token: string) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });

async function chat(base: string, token: string, text: string, mode = 'instant'): Promise<string> {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { ...auth(token), Accept: 'text/event-stream' },
    body: JSON.stringify({ messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text }] }], mode }),
  });
  return res.text();
}

test('feedback with a clear preference becomes one short memory; one-off notes are ignored', () => {
  const dislike = memoryFromFeedback({ verdict: 'dislike', feedback: 'not blocky green games' });
  assert.deepEqual(dislike, { topic: TOPIC_GAME_LOOK, text: 'Dasgar does not want blocky green games.', source: 'dislike' });
  assert.equal(memoryLine(dislike!.topic), 'Updating memory… your game graphics taste');

  const like = memoryFromFeedback({ verdict: 'like', feedback: 'I love dark glass app UI' });
  assert.equal(like?.topic, TOPIC_APP);
  assert.equal(like?.source, 'like');
  assert.match(like!.text, /^Dasgar (likes|loves)/);

  const wording = memoryFromFeedback({ verdict: 'dislike', feedback: 'I prefer shorter answers' });
  assert.equal(wording?.topic, TOPIC_WORDING);

  // No text, questions and one-off notes give no memory.
  assert.equal(memoryFromFeedback({ verdict: 'dislike', feedback: '' }), null);
  assert.equal(memoryFromFeedback({ verdict: 'dislike' }), null);
  assert.equal(memoryFromFeedback({ verdict: 'dislike', feedback: 'the code has a bug on line 4' }), null);
  assert.equal(memoryFromFeedback({ verdict: 'dislike', feedback: 'this answer is wrong' }), null);
  assert.equal(memoryFromFeedback({ verdict: 'like', feedback: 'what is the capital of France?' }), null);
  assert.equal(memoryFromFeedback({ verdict: 'dislike', feedback: 'the date is wrong' }), null);
});

test('clear corrections become a memory; questions and one-off corrections do not', () => {
  const blocky = memoryFromCorrection('not blocky, not all green');
  assert.equal(blocky?.topic, TOPIC_GAME_LOOK);
  assert.equal(blocky?.source, 'correction');
  assert.equal(blocky?.text, 'Dasgar does not want blocky or all green.');

  const buttons = memoryFromCorrection('I said round buttons');
  assert.equal(buttons?.topic, TOPIC_APP);
  assert.equal(buttons?.text, 'Dasgar prefers round buttons.');

  const design = memoryFromCorrection('use my exact design');
  assert.equal(design?.topic, TOPIC_OWN_EDITS);
  assert.match(design!.text, /Never overwrite or change Dasgar's own design/);

  assert.equal(memoryFromCorrection('What is the capital of France?'), null);
  assert.equal(memoryFromCorrection('Build a snake game'), null);
  assert.equal(memoryFromCorrection('make the page background blue'), null);
  assert.equal(memoryFromCorrection('not this file, use index.html'), null);
  assert.equal(memoryFromCorrection('fix the typo on line 3'), null);
  assert.equal(classifyTopic('tell me about the stock market'), null);
  assert.equal(isOneOff('the answer is wrong'), true);
});

test('memory store keeps rows per account, raises weight on the same signal, and filters by owner', async () => {
  const rest = fakeMemoryRest();
  const store = new MemoryStore({ url: 'https://sb.test', serviceRoleKey: 'k' }, () => undefined, 2000, rest.fetchImpl);
  const draft = { topic: TOPIC_GAME_LOOK, text: 'Dasgar does not want blocky green games.', source: 'dislike' as const };
  const first = await store.remember('user-a', draft);
  assert.equal(first.updated, false);
  assert.equal(first.memory.weight, 1);
  const second = await store.remember('user-a', draft);
  assert.equal(second.updated, true);
  assert.equal(second.memory.id, first.memory.id);
  assert.equal(second.memory.weight, 2);
  assert.equal(second.memory.count, 2);
  await store.remember('user-b', { ...draft, topic: TOPIC_APP, text: 'Dasgar likes glass buttons.' });
  assert.equal((await store.list('user-a')).length, 1);
  assert.equal((await store.list('user-b')).length, 1);
  assert.ok(rest.calls.every(call => call.startsWith('POST ') || call.includes('user_id=eq.')), 'every read/change carries the owner id');
  await assert.rejects(() => store.remove('user-b', first.memory.id), /Memory not found/);
  await store.remove('user-a', first.memory.id);
  assert.equal((await store.list('user-a')).length, 0);
});

test('one account cannot see or delete another account memory over HTTP', async () => {
  const h = await harness();
  try {
    assert.equal((await fetch(`${h.base}/memory`)).status, 401);
    assert.equal((await fetch(`${h.base}/memory/feedback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);

    const savedRes = await fetch(`${h.base}/memory/feedback`, {
      method: 'POST', headers: auth(h.a), body: JSON.stringify({ verdict: 'dislike', feedback: 'not blocky green games' }),
    });
    const saved = await savedRes.json() as { saved: boolean; topic: string; line: string; memory: { id: string; text: string; weight: number; source: string } };
    assert.equal(savedRes.status, 200);
    assert.equal(saved.saved, true);
    assert.equal(saved.topic, 'your game graphics taste');
    assert.equal(saved.line, 'Updating memory… your game graphics taste');
    assert.equal(saved.memory.text, 'Dasgar does not want blocky green games.');
    assert.equal(saved.memory.weight, 1);

    const again = await (await fetch(`${h.base}/memory/feedback`, {
      method: 'POST', headers: auth(h.a), body: JSON.stringify({ verdict: 'dislike', feedback: 'not blocky green games' }),
    })).json() as { updated: boolean; memory: { id: string; weight: number } };
    assert.equal(again.updated, true);
    assert.equal(again.memory.id, saved.memory.id);
    assert.equal(again.memory.weight, 2);

    const oneOff = await (await fetch(`${h.base}/memory/feedback`, {
      method: 'POST', headers: auth(h.a), body: JSON.stringify({ verdict: 'dislike', feedback: 'the code has a bug on line 4' }),
    })).json() as { saved: boolean; reason: string };
    assert.deepEqual(oneOff, { saved: false, reason: 'no_clear_preference' });

    const listA = await (await fetch(`${h.base}/memory`, { headers: auth(h.a) })).json() as { memories: Array<{ id: string; topic: string }>; guidance: string };
    assert.equal(listA.memories.length, 1);
    assert.ok(listA.guidance.includes('Dasgar does not want blocky green games.'));

    const listB = await (await fetch(`${h.base}/memory`, { headers: auth(h.b) })).json() as { memories: unknown[]; guidance: string };
    assert.equal(listB.memories.length, 0);
    assert.equal(listB.guidance, '');

    const delB = await fetch(`${h.base}/memory/${saved.memory.id}`, { method: 'DELETE', headers: auth(h.b) });
    assert.equal(delB.status, 404);
    assert.equal(h.rest.rows.length, 1, 'the owner row is still there');
    const delA = await fetch(`${h.base}/memory/${saved.memory.id}`, { method: 'DELETE', headers: auth(h.a) });
    assert.equal(delA.status, 200);
    assert.equal(h.rest.rows.length, 0);
  } finally {
    await h.app.close();
  }
});

test('memory is injected into every answer and every build prompt, only for its own account', async () => {
  const h = await harness();
  try {
    await fetch(`${h.base}/memory/feedback`, {
      method: 'POST', headers: auth(h.a), body: JSON.stringify({ verdict: 'dislike', feedback: 'not blocky green games' }),
    });

    const wire = await chat(h.base, h.a, 'Build a simple snake game');
    const aPrompt = h.prompts[h.prompts.length - 1]!;
    assert.ok(aPrompt.includes('This is a build request.'), 'build prompt is used');
    assert.ok(aPrompt.includes('What you remember about Dasgar from earlier chats'), 'memory block is in the prompt');
    assert.ok(aPrompt.includes('Dasgar does not want blocky green games.'));
    assert.ok(aPrompt.includes('The current request ALWAYS wins'));
    assert.ok(aPrompt.includes('build exactly what the request asks for'), 'build prompt repeats that the request wins');
    assert.ok(aPrompt.includes('offer two short answer options (A and B)'), 'ambiguity rule is present');
    assert.match(wire, /"type":"memory-loaded","count":1,"topics":\["your game graphics taste"\]/);
    assert.match(wire, /"type":"text-delta","delta":"Here is the result\."/);

    // A normal answer also gets the memory.
    await chat(h.base, h.a, 'What should my game look like?');
    const normalPrompt = h.prompts[h.prompts.length - 1]!;
    assert.ok(normalPrompt.includes('Dasgar does not want blocky green games.'));
    assert.ok(!normalPrompt.includes('This is a build request.'));

    // The second account gets no memory in its prompt or stream.
    const wireB = await chat(h.base, h.b, 'Build a simple snake game');
    const bPrompt = h.prompts[h.prompts.length - 1]!;
    assert.ok(!bPrompt.includes('blocky green games'));
    assert.ok(!wireB.includes('memory-loaded'));
  } finally {
    await h.app.close();
  }
});

test('a correction in a chat streams "Updating memory… <topic>" and is saved for the next chat', async () => {
  const h = await harness();
  try {
    // An earlier answer is on screen; the user corrects it in a later message.
    await chat(h.base, h.a, 'Build a snake game');
    const wire = await chat(h.base, h.a, 'not blocky, not all green');
    const memoryEvent = wire.split('\n').find(line => line.includes('"type":"memory"'));
    assert.ok(memoryEvent, 'the memory event is in the stream');
    const event = JSON.parse(memoryEvent!.slice(6)) as { type: string; topic: string; line: string; text: string };
    assert.equal(event.topic, 'your game graphics taste');
    assert.equal(event.line, 'Updating memory… your game graphics taste');
    assert.equal(event.text, 'Dasgar does not want blocky or all green.');
    assert.ok(wire.indexOf(memoryEvent!) < wire.indexOf('"type":"text-delta"'), 'the line appears before the answer text');
    assert.ok(h.prompts[h.prompts.length - 1]!.includes('Dasgar does not want blocky or all green.'), 'the new memory guides this answer too');

    const list = await (await fetch(`${h.base}/memory`, { headers: auth(h.a) })).json() as { memories: Array<{ topic: string; text: string; source: string; weight: number }> };
    assert.equal(list.memories.length, 1);
    assert.equal(list.memories[0]!.source, 'correction');
    assert.equal(list.memories[0]!.weight, 1);

    // The same correction again raises the weight instead of adding a row.
    await chat(h.base, h.a, 'not blocky, not all green');
    const after = await (await fetch(`${h.base}/memory`, { headers: auth(h.a) })).json() as { memories: Array<{ weight: number; count: number }> };
    assert.equal(after.memories.length, 1);
    assert.equal(after.memories[0]!.weight, 2);
    assert.equal(after.memories[0]!.count, 2);

    // A new chat gets the memory.
    await chat(h.base, h.a, 'Build a landing page');
    assert.ok(h.prompts[h.prompts.length - 1]!.includes('Dasgar does not want blocky or all green.'));
  } finally {
    await h.app.close();
  }
});

test('a chat still answers when memory storage is down', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zen-memory-'));
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'service-key' } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [], geminiApiKey: 'test-key' },
  );
  const store = new UserStore(dir);
  const down = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  const memory = new MemoryStore({ url: 'https://sb.test', serviceRoleKey: 'k' }, () => undefined, 300, down);
  const geminiFetch = (async () => new Response(sseAnswer('Still here.'), { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch;
  const app = buildApp({ env, store, chats: new ChatStore(null), memory, geminiFetch: smithShim(geminiFetch), log: QUIET });
  const base = await app.listen({ port: 0, host: '127.0.0.1' });
  try {
    const user = await store.create({ providers: ['phone'], phone: '+14155550203', name: 'Ada' });
    const token = (await signSession(env, user)).token;
    const wire = await chat(base, token, 'not blocky, not all green');
    assert.match(wire, /"type":"text-delta","delta":"Still here\."/);
    assert.ok(!wire.includes('"type":"memory"'));
    assert.ok(!wire.includes('"type":"error"'));
  } finally {
    await app.close();
  }
});

test('guidance lists memories strongest first and includes the hard rules', () => {
  const rows: MemoryView[] = [
    { id: '1', topic: TOPIC_GAME_LOOK, text: 'Dasgar does not want blocky green games.', source: 'dislike', weight: 3, count: 3, createdAt: '', updatedAt: '' },
  ];
  const text = memoryGuidance(rows);
  assert.ok(text.includes('- Dasgar does not want blocky green games. (topic: your game graphics taste)'));
  assert.ok(text.includes('The current request ALWAYS wins'));
  assert.ok(text.includes("Never overwrite, replace or undo Dasgar's own design, files or edits."));
  assert.ok(text.includes('offer two short options (A and B)'));
  assert.equal(memoryGuidance([]), '');
});
