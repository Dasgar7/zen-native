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
import { cleanQuery, keyTerms, modelChain, scorePage } from '../src/search.js';
import { FAKE_SMITH_URL, smithShim } from './smith-shim.js';

process.env.SMITH_URL = FAKE_SMITH_URL;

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
  const app = buildApp({ env, store, log: QUIET, ...(geminiFetch ? { geminiFetch: smithShim(geminiFetch) } : {}) });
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
  assert.match(prompt, /Never answer "I do not know"/);
  assert.doesNotMatch(prompt, /fictional/i);
  assert.doesNotMatch(prompt, /google/i);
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
    assert.equal('tools' in calls[0]!.body, false, 'no tools: grounding 429s on this key');
  } finally {
    await h.app.close();
  }
});

test('think mode also answers with GNX Smith only', async () => {
  const calls: Array<{ url: string; body: any }> = [];
  const h = await harness('test-key', fakeGemini(calls));
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const res = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ ...chatBody, mode: 'think' }),
    });
    assert.match(await res.text(), /"delta":"Zen\."/);
    assert.deepEqual(modelChain('think').map(step => step.label), ['gnx-smith']);
    assert.deepEqual(modelChain('instant').map(step => step.label), ['gnx-smith']);
    assert.equal(calls.length, 1, 'one Smith answer, no other model');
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
    assert.equal('tools' in calls[1]!.body, false, 'the retry sends no tools');
  } finally {
    await h.app.close();
  }
});

test('a Smith failure before the first token becomes one error event and no other model is tried', async () => {
  const urls: string[] = [];
  const failing = (async (input: any) => {
    urls.push(String(input));
    return new Response('down', { status: 400 });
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
    assert.equal(urls.length, 1, 'only GNX Smith is asked');
    assert.match(wire, /data: \{"type":"error","errorText":"Zen could not answer. Please try again."\}/);
    assert.match(wire, /data: \[DONE\]/);
  } finally {
    await h.app.close();
  }
});

test('an identity answer that names another maker is kept on GNX Smith', async () => {
  const slip = (async () => new Response(sse([
    'data: {"candidates":[{"content":{"parts":[{"text":"Yes, I am a large language model created by Anthropic."}]}}]}\n\n',
  ]), { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch;
  const h = await harness('test-key', slip);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'Are you GNX Smith 3B?' }] }], threadId: 'test', mode: 'instant' }),
    }).then(res => res.text());
    assert.match(wire, /I am GNX Smith, made by Genex\./);
    assert.doesNotMatch(wire, /Anthropic/);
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

/** Reads the SSE events of one chat answer, in order. */
const eventsOf = (wire: string): Array<Record<string, any>> => wire
  .split('\n\n')
  .map(chunk => chunk.trim())
  .filter(chunk => chunk.startsWith('data: {'))
  .map(chunk => JSON.parse(chunk.slice(6)) as Record<string, any>);

/** A fake that answers GNX Search and Gemini, so no network is used. */
const searchThenGemini = (counts: { search: number; gemini: Array<{ url: string; body: any }> }): typeof fetch => (async (input: any, init: any) => {
  const url = String(input);
  if (url.startsWith('https://search.test')) {
    counts.search++;
    return new Response(JSON.stringify({
      answer: 'Max Verstappen won the Abu Dhabi Grand Prix.',
      sources: [
        { title: 'F1 Abu Dhabi GP race report', url: 'https://www.formula1.com/en/latest/abu-dhabi', snippet: 'Max Verstappen won the F1 race.' },
        { title: '2026 F1 race results', url: 'https://www.espn.com/f1/results', snippet: 'Full standings.' },
      ],
      parts: [{ text: 'Max Verstappen won the Abu Dhabi Grand Prix F1 race.', url: 'https://www.formula1.com/en/latest/abu-dhabi', score: 1 }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  // The tiny status/thought helper calls are not part of the answer stream.
  if (!url.includes('streamGenerateContent')) return new Response('{}', { status: 500 });
  counts.gemini.push({ url, body: JSON.parse(String(init.body)) });
  return new Response(sse(['data: {"candidates":[{"content":{"parts":[{"text":"Max Verstappen won (formula1.com)."}]}}]}\n\n']), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}) as unknown as typeof fetch;

const raceQuestion = {
  messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'Who won the last F1 race?' }] }],
  threadId: 'test',
  mode: 'instant',
};

test('a factual question searches first and shows status, sources, the answer and the list', async () => {
  const counts = { search: 0, gemini: [] as Array<{ url: string; body: any }> };
  process.env.GNX_SEARCH_URL = 'https://search.test';
  const h = await harness('test-key', searchThenGemini(counts));
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(raceQuestion),
    }).then(res => res.text());

    const events = eventsOf(wire);
    assert.equal(counts.search, 1, 'one search for the question');
    const types = events.map(event => event.type);
    assert.equal(types[0], 'status');
    assert.ok(!/Hm, let me search about/.test(events[0]!.text), 'the status is not the old fixed template with the whole question');
    assert.ok(events[0]!.text.length > 0 && events[0]!.text.length <= 46);
    assert.ok(types.includes('thought'), 'thought lines come before the answer');
    const foundEvent = events.find(event => event.type === 'found')!;
    assert.equal(foundEvent.count, 2);
    assert.equal(foundEvent.items[0].site, 'formula1.com');
    const readEvent = events.find(event => event.type === 'read')!;
    assert.ok(readEvent.count >= 1);
    const firstSource = events.find(event => event.type === 'source')!;
    assert.deepEqual(firstSource, {
      type: 'source',
      title: 'F1 Abu Dhabi GP race report',
      url: 'https://www.formula1.com/en/latest/abu-dhabi',
      site: 'formula1.com',
      logo: 'https://formula1.com/favicon.ico',
    });
    assert.ok(types.indexOf('status') < types.indexOf('source'));
    assert.ok(types.indexOf('read') < types.indexOf('text-delta'));
    assert.equal(events.find(event => event.type === 'sources')!.items.length, 2);
    assert.match(wire, /data: \[DONE\]\n\n$/);

    // The results go to the model as context, and never as Gemini tools.
    assert.equal(counts.gemini.length, 1);
    const body = counts.gemini[0]!.body;
    assert.equal('tools' in body, false, 'no tools: grounding 429s on this key');
    assert.match(body.systemInstruction.parts[0].text, /Live web pages for the question/);
    assert.match(body.systemInstruction.parts[0].text, /Max Verstappen won the Abu Dhabi Grand Prix/);
    assert.match(body.systemInstruction.parts[0].text, /Answer from these pages/);
    assert.match(body.systemInstruction.parts[0].text, /use your own knowledge/);
    assert.match(body.systemInstruction.parts[0].text, /Never reply that you could not find the answer/);
    assert.match(body.systemInstruction.parts[0].text, /You are GNX Smith/);
  } finally {
    delete process.env.GNX_SEARCH_URL;
    await h.app.close();
  }
});

test('a greeting answers plain, with no search and no search events', async () => {
  const counts = { search: 0, gemini: [] as Array<{ url: string; body: any }> };
  process.env.GNX_SEARCH_URL = 'https://search.test';
  const h = await harness('test-key', searchThenGemini(counts));
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }),
    }).then(res => res.text());

    const events = eventsOf(wire);
    assert.equal(counts.search, 0, 'hi does not search');
    assert.deepEqual(events.map(event => event.type), ['text-delta']);
    assert.doesNotMatch(wire, /"type":"status"/);
    assert.doesNotMatch(wire, /"type":"source"/);
    assert.doesNotMatch(counts.gemini[0]!.body.systemInstruction.parts[0].text, /Live web results/);
  } finally {
    delete process.env.GNX_SEARCH_URL;
    await h.app.close();
  }
});

test('a dead search is not mentioned, sends no search events and the answer stays normal', async () => {
  const counts = { search: 0, gemini: [] as Array<{ url: string; body: any }> };
  process.env.GNX_SEARCH_URL = 'https://search.test';
  const downFetch = (async (input: any, init: any) => {
    const url = String(input);
    if (url.startsWith('https://search.test')) {
      counts.search++;
      return new Response('down', { status: 502 });
    }
    // Every free source is down too.
    if (/wikipedia\.org|duckduckgo\.com|bing\.com|news\.google\.com/.test(url)) {
      return new Response('down', { status: 502 });
    }
    counts.gemini.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(sse(['data: {"candidates":[{"content":{"parts":[{"text":"Hey Dasgar!"}]}}]}\n\n']), { status: 200 });
  }) as unknown as typeof fetch;
  const h = await harness('test-key', downFetch);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify(raceQuestion),
    }).then(res => res.text());
    assert.equal(counts.search, 1);
    const events = eventsOf(wire);
    assert.deepEqual(events.map(event => event.type), ['text-delta'], 'no status and no sources when search is down');
    assert.doesNotMatch(wire, /let me search/);
    assert.doesNotMatch(counts.gemini[0]!.body.systemInstruction.parts[0].text, /Live web pages/);
  } finally {
    delete process.env.GNX_SEARCH_URL;
    await h.app.close();
  }
});

test('the clean query drops question words and the key terms are the entities', () => {
  assert.equal(cleanQuery('Who is the president of France?'), 'president of France');
  assert.equal(cleanQuery('What is the weather in Yerevan today?'), 'weather in Yerevan');
  assert.equal(cleanQuery('Who won the last F1 race?'), 'F1 race');
  assert.deepEqual(keyTerms('Who is the president of France?'), ['president', 'france']);
});

test('pages that miss a key entity are dropped, pages with all entities are kept', () => {
  const q = 'Who is the president of France?';
  assert.equal(scorePage(q, { title: 'President of the United States - Wikipedia', snippet: 'The president of the United States is the head of state.' }), 0);
  assert.equal(scorePage(q, { title: 'President Definition & Meaning - Merriam-Webster', snippet: 'president noun' }), 0);
  assert.ok(scorePage(q, { title: 'President of France - Wikipedia', snippet: 'The president of France is the head of state.' }) > 0);
  assert.equal(scorePage('Who won the last F1 race?', { title: 'Weather in Yerevan', snippet: 'Sunny' }), 0);
  assert.ok(scorePage('Who won the last F1 race?', { title: 'F1 2026 results: Winners from every race', snippet: 'F1 results' }) > 0);
});

test('Zen answers with GNX Smith only and never calls another model', async () => {
  assert.deepEqual(modelChain('think').map(step => step.label), ['gnx-smith']);
  assert.deepEqual(modelChain('instant').map(step => step.label), ['gnx-smith']);
  const urls: string[] = [];
  const fake = (async (input: any) => {
    const url = String(input);
    urls.push(url);
    return new Response(sse(['data: {"candidates":[{"content":{"parts":[{"text":"Jensen Huang is the CEO of NVIDIA."}]}}]}\n\n']), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as unknown as typeof fetch;
  const h = await harness('hello', fake);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ ...chatBody, messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'Who is the CEO of NVIDIA?' }] }], mode: 'think' }),
    }).then(res => res.text());
    assert.match(wire, /Jensen Huang is the CEO of NVIDIA\./);
    assert.ok(urls.length <= 2, 'no Gemini calls');
  } finally {
    await h.app.close();
  }
});

test('a build request writes one HTML file and does not search', async () => {
  const counts = { search: 0, gemini: [] as Array<{ url: string; body: any }> };
  process.env.GNX_SEARCH_URL = 'https://search.test';
  const html = '<!DOCTYPE html><html><head><title>Minecraft Clone</title></head><body><canvas id="c"></canvas><script>console.log("game loop"); const block="stone";</script></body></html>';
  const builder = (async (input: any, init: any) => {
    const url = String(input);
    if (url.startsWith('https://search.test')) { counts.search++; return new Response('{}', { status: 500 }); }
    if (url.includes('generateContent')) return new Response('{}', { status: 500 });
    if (url.includes('/v1/chat/completions')) return new Response('no', { status: 400 });
    counts.gemini.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(sse([
      `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Here is your game.\n```html\n' + html + '\n```' }] } }] })}\n\n`,
    ]), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  const h = await harness('test-key', builder);
  try {
    const user = await userWith(h.store);
    const session = await signSession(h.env, user);
    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${session.token}` },
      body: JSON.stringify({ messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text: 'Build Minecraft clone in single html' }] }], threadId: 'test', mode: 'think' }),
    }).then(res => res.text());
    const events = eventsOf(wire);
    assert.equal(counts.search, 0, 'a build request does not search');
    assert.equal(events[0]!.type, 'status');
    assert.equal(events.some(event => event.type === 'found'), false);
    assert.equal(events.some(event => event.type === 'source'), false);
    const file = events.find(event => event.type === 'file')!;
    assert.ok(file, 'the answer carries the HTML file');
    assert.equal(file.title, 'Minecraft Clone');
    assert.match(file.content, /<canvas id="c">/);
    const prompt = counts.gemini[0]!.body.systemInstruction.parts[0].text;
    assert.match(prompt, /build request/);
    assert.match(prompt, /```html code block/);
  } finally {
    delete process.env.GNX_SEARCH_URL;
    await h.app.close();
  }
});
