import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { UserStore } from '../src/store.js';
import { signSession } from '../src/token.js';
import { buildContents, CONTINUE_INSTRUCTION, systemPrompt } from '../src/chat.js';

const QUIET = { info: () => undefined, warn: () => undefined, error: () => undefined };

const sse = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    const encoder = new TextEncoder();
    for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    controller.close();
  },
});

/** A fake Gemini that streams two text pieces and one thought piece. */
const fakeGemini = (calls: Array<{ url: string; body: any }>): typeof fetch => (async (input: any, init: any) => {
  calls.push({ url: String(input), body: JSON.parse(String(init.body)) });
  return new Response(sse([
    'data: {"candidates":[{"content":{"parts":[{"text":"I am ","thought":false}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"secret thought","thought":true}]}}]}\n\n',
    'data: {"candidates":[{"content":{"parts":[{"text":"Zen."}]},"finishReason":"STOP"}]}\n\n',
  ]), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}) as unknown as typeof fetch;

/** A fake Gemini whose first stream sends 100 tokens and then dies, then continues. */
const dyingGemini = (calls: Array<{ url: string; body: any }>): typeof fetch => (async (input: any, init: any) => {
  calls.push({ url: String(input), body: JSON.parse(String(init.body)) });
  if (calls.length === 1) {
    const encoder = new TextEncoder();
    let count = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (count < 100) {
          count++;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: `word${count} ` }] } }] })}\n\n`));
          return;
        }
        // The socket dies after 100 tokens, mid-answer.
        throw new Error('network died');
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }
  return new Response(sse([
    `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'and the essay ends here.' }] }, finishReason: 'STOP' }] })}\n\n`,
  ]), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}) as unknown as typeof fetch;

async function harness(key: string | undefined, geminiFetch?: typeof fetch) {
  const dir = await mkdtemp(join(tmpdir(), 'zen-chat-'));
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [], geminiApiKey: key ?? '' },
  );
  const store = new UserStore(dir);
  const app = buildApp({ env, store, log: QUIET, ...(geminiFetch ? { geminiFetch } : {}) });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  return { app, store, env, base: address };
}

const userWith = (store: UserStore) => store.create({ providers: ['phone'], phone: '+14155550123', name: 'Ada' });

const chatBody = {
  messages: [
    { id: '1', role: 'user', parts: [{ type: 'text', text: 'Hi, who are you?' }] },
    { id: '2', role: 'assistant', parts: [{ type: 'text', text: 'I am Zen.' }] },
    { id: '3', role: 'user', parts: [{ type: 'text', text: '   ' }] },
    { id: '4', role: 'user', parts: [{ type: 'text', text: 'Say it again.' }] },
  ],
  threadId: 'test',
  mode: 'instant',
};

test('buildContents maps roles, merges turns and drops empty text', () => {
  const contents = buildContents(chatBody.messages);
  assert.deepEqual(contents, [
    { role: 'user', parts: [{ text: 'Hi, who are you?' }] },
    { role: 'model', parts: [{ text: 'I am Zen.' }] },
    { role: 'user', parts: [{ text: 'Say it again.' }] },
  ]);
  assert.deepEqual(buildContents([{ role: 'assistant', parts: [{ type: 'text', text: 'orphan' }] }]), []);
});

test('the system prompt uses the name and the Zen voice', () => {
  const prompt = systemPrompt('Ada');
  assert.match(prompt, /You are GNX Smith/);
  assert.match(prompt, /Ada/);
  assert.match(prompt, /short and clear/);
});

test('the prompt says who Dasgar is and forbids invented facts', () => {
  const prompt = systemPrompt();
  assert.match(prompt, /Dasgar/);
  assert.match(prompt, /CEO and founder of Genex/);
  assert.match(prompt, /Never invent facts about Dasgar/);
  assert.match(prompt, /Never argue/);
  assert.doesNotMatch(prompt, /fictional/i);
});

test('POST /api/chat streams text deltas from Gemini', async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const h = await harness('test-key', fakeGemini(calls));
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(chatBody),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    const text = await res.text();

    assert.match(text, /data: \{"type":"text-delta","delta":"I am "\}/);
    assert.match(text, /data: \{"type":"text-delta","delta":"Zen\."\}/);
    assert.doesNotMatch(text, /secret thought/, 'thought parts stay out of the answer');
    assert.match(text, /data: \[DONE\]\n\n$/);

    assert.equal(calls.length, 1);
    assert.match(calls[0]!.url, /models\/gemini-3\.5-flash-lite:streamGenerateContent\?alt=sse/);
    assert.match(calls[0]!.url, /key=test-key/);
    assert.match(calls[0]!.body.systemInstruction.parts[0].text, /Ada/);
    assert.deepEqual(calls[0]!.body.contents, buildContents(chatBody.messages));
    assert.deepEqual(calls[0]!.body.tools, [{ google_search: {} }], 'search grounding is on');
  } finally {
    await h.app.close();
  }
});

test('mode think uses the bigger model', async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const h = await harness('test-key', fakeGemini(calls));
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ ...chatBody, mode: 'think' }),
    }).then(res => res.text());
    assert.match(calls[0]!.url, /models\/gemini-3\.5-flash:stream/);
  } finally {
    await h.app.close();
  }
});

test('a Google failure becomes one error event, not the raw error', async () => {
  const failing = (async () => new Response(JSON.stringify({ error: { status: 'INVALID_ARGUMENT', message: 'bad key' } }), { status: 400 })) as unknown as typeof fetch;
  const h = await harness('test-key', failing);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(chatBody),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /data: \{"type":"error","errorText":"Zen could not answer. Please try again."\}/);
    assert.match(text, /data: \[DONE\]/);
    assert.doesNotMatch(text, /bad key/);
    assert.doesNotMatch(text, /INVALID_ARGUMENT/);
  } finally {
    await h.app.close();
  }
});

test('a stream that dies after 100 tokens continues and ends complete, with no error event', async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const h = await harness('test-key', dyingGemini(calls));
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(chatBody),
    });
    assert.equal(res.status, 200);
    const wire = await res.text();

    // The answer goes out as deltas and the rest follows the break.
    const deltas = wire.split('\n\n')
      .map(chunk => chunk.trim())
      .filter(chunk => chunk.startsWith('data: {'))
      .map(chunk => JSON.parse(chunk.slice(6)) as Record<string, any>)
      .filter(event => event.type === 'text-delta')
      .map(event => event.delta as string);
    const answer = deltas.join('');
    assert.match(answer, /word100 /, 'the first 100 tokens reached the app');
    assert.match(answer, /and the essay ends here\.$/, 'the answer ends complete');
    assert.doesNotMatch(wire, /"type":"error"/, 'no error event after text was sent');
    assert.doesNotMatch(wire, /Zen could not answer/);
    assert.match(wire, /data: \[DONE\]\n\n$/);

    // The second call continues from the partial answer, without a repeat.
    assert.equal(calls.length, 2, 'one retry after the break');
    const resumed = calls[1]!.body.contents;
    const last = resumed[resumed.length - 1];
    const partial = resumed[resumed.length - 2];
    assert.equal(partial.role, 'model');
    assert.match(partial.parts[0].text, /word100 $/);
    assert.equal(last.role, 'user');
    assert.equal(last.parts[0].text, CONTINUE_INSTRUCTION);
    assert.deepEqual(calls[1]!.body.tools, [{ google_search: {} }], 'the retry keeps search grounding');
  } finally {
    await h.app.close();
  }
});

test('a key without search permission still answers, without the tool', async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const noSearch = (async (input: any, init: any) => {
    calls.push({ url: String(input), body: JSON.parse(String(init.body)) });
    if (calls.length === 1) {
      return new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED' } }), { status: 429 });
    }
    return new Response(sse([
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'I am GNX Smith, made by Genex.' }] }, finishReason: 'STOP' }] })}\n\n`,
    ]), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const h = await harness('test-key', noSearch);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(chatBody),
    });
    const wire = await res.text();
    assert.equal(calls.length, 2, 'search first, then plain');
    assert.deepEqual(calls[0]!.body.tools, [{ google_search: {} }]);
    assert.equal(calls[1]!.body.tools, undefined, 'the second try drops the tool');
    assert.match(wire, /made by Genex/);
    assert.doesNotMatch(wire, /"type":"error"/);
  } finally {
    await h.app.close();
  }
});

test('a stream that fails before the first token is tried twice, then one error event', async () => {
  let attempts = 0;
  const failing = (async () => {
    attempts++;
    return new Response(JSON.stringify({ error: { status: 'UNAVAILABLE' } }), { status: 503 });
  }) as unknown as typeof fetch;
  const h = await harness('test-key', failing);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(chatBody),
    });
    const wire = await res.text();
    assert.equal(attempts, 3, 'search try, then two plain tries, then give up');
    assert.match(wire, /data: \{"type":"error","errorText":"Zen could not answer. Please try again."\}/);
    assert.match(wire, /data: \[DONE\]/);
  } finally {
    await h.app.close();
  }
});

test('POST /api/chat needs a session', async () => {
  const h = await harness('test-key', fakeGemini([]));
  try {
    const noToken = await fetch(`${h.base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(chatBody) });
    assert.equal(noToken.status, 401);
    assert.equal(((await noToken.json()) as { error: string }).error, 'Sign in first.');

    const badToken = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer nope' },
      body: JSON.stringify(chatBody),
    });
    assert.equal(badToken.status, 401);
    assert.equal(((await badToken.json()) as { error: string }).error, 'Your session expired. Sign in again.');
  } finally {
    await h.app.close();
  }
});

test('without a key the server still starts and chat says it is not configured', async () => {
  const h = await harness(undefined);
  try {
    const health = await fetch(`${h.base}/health`);
    assert.equal(health.status, 200);
    assert.equal(((await health.json()) as { chatConfigured: boolean }).chatConfigured, false);

    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(chatBody),
    });
    assert.equal(res.status, 503);
    assert.equal(((await res.json()) as { error: string }).error, 'Chat is not configured yet.');
  } finally {
    await h.app.close();
  }
});
