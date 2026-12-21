import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { UserStore } from '../src/store.js';
import { signSession } from '../src/token.js';
import { ChatStore, isChatId, titleFromText } from '../src/chats.js';
import { MemoryStore } from '../src/memorystore.js';
import { FAKE_SMITH_URL, smithShim } from './smith-shim.js';

process.env.SMITH_URL = FAKE_SMITH_URL;

const QUIET = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** A tiny in-memory stand-in for Supabase's REST API, with the same filters. */
function fakeSupabase() {
  const users: Array<Record<string, any>> = [];
  const chats: Array<Record<string, any>> = [];
  const messages: Array<Record<string, any>> = [];
  const calls: string[] = [];
  let seq = 0;
  const now = () => new Date(Date.UTC(2026, 11, 15, 12, 0, seq++)).toISOString();

  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const table = url.pathname.split('/').pop()!;
    const method = (init.method || 'GET').toUpperCase();
    const prefer = String(init.headers?.Prefer || '');
    calls.push(`${method} ${table}${url.search}`);
    const eq = (key: string) => url.searchParams.get(key)?.replace(/^eq\./, '');
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const json = (data: unknown, status = 200) => new Response(data === undefined ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    const rows = table === 'users' ? users : table === 'chats' ? chats : messages;

    if (method === 'POST') {
      const list = Array.isArray(body) ? body : [body];
      const out: Array<Record<string, any>> = [];
      for (const item of list) {
        const key = table === 'users' ? 'id' : table === 'chats' ? 'id' : 'id';
        const existing = rows.find(row => row[key] === item[key] && item[key] !== undefined);
        if (existing) {
          if (prefer.includes('merge-duplicates')) Object.assign(existing, item);
          out.push(existing);
        } else {
          const row: Record<string, any> = { ...item };
          if (table === 'chats') { row.id = row.id || crypto.randomUUID(); row.archived = row.archived ?? false; row.created_at = row.created_at || now(); row.updated_at = row.updated_at || row.created_at; }
          if (table === 'messages') { row.id = row.id || crypto.randomUUID(); row.created_at = row.created_at || now(); row.meta = row.meta || {}; }
          if (table === 'users') { row.created_at = row.created_at || now(); row.updated_at = row.updated_at || row.created_at; }
          rows.push(row);
          out.push(row);
        }
      }
      return prefer.includes('return=minimal') ? json(undefined, 201) : json(out, 201);
    }
    if (method === 'GET') {
      let found = rows.filter(row => {
        if (eq('id') && row.id !== eq('id')) return false;
        if (eq('user_id') && row.user_id !== eq('user_id')) return false;
        if (eq('chat_id') && row.chat_id !== eq('chat_id')) return false;
        if (eq('archived') && String(Boolean(row.archived)) !== eq('archived')) return false;
        return true;
      });
      if ((url.searchParams.get('order') || '').startsWith('updated_at.desc')) {
        found = [...found].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
      }
      if ((url.searchParams.get('order') || '').startsWith('created_at.asc')) {
        found = [...found].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      }
      if (url.searchParams.get('limit')) found = found.slice(0, Number(url.searchParams.get('limit')));
      return json(found);
    }
    if (method === 'PATCH') {
      const found = rows.filter(row => {
        if (eq('id') && row.id !== eq('id')) return false;
        if (eq('user_id') && row.user_id !== eq('user_id')) return false;
        return true;
      });
      for (const row of found) Object.assign(row, body);
      return prefer.includes('return=minimal') ? json(undefined) : json(found);
    }
    if (method === 'DELETE') {
      const keep = rows.filter(row => !((!eq('id') || row.id === eq('id')) && (!eq('user_id') || row.user_id === eq('user_id'))));
      rows.length = 0;
      rows.push(...keep);
      if (table === 'chats') {
        for (let i = messages.length - 1; i >= 0; i--) if (!chats.some(c => c.id === messages[i]!.chat_id)) messages.splice(i, 1);
      }
      return json(undefined, 204);
    }
    return json({ message: 'not found' }, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl, users, chats, messages, calls };
}

const sse = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    const encoder = new TextEncoder();
    for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
    controller.close();
  },
});

const fakeGemini = (async () => new Response(sse([
  'data: {"candidates":[{"content":{"parts":[{"text":"Paris is the capital of France."}]}}]}\n\n',
]), { status: 200, headers: { 'content-type': 'text/event-stream' } })) as unknown as typeof fetch;

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'zen-chats-'));
  const sb = fakeSupabase();
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'service-key' } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [], geminiApiKey: 'test-key' },
  );
  const store = new UserStore(dir);
  const chats = new ChatStore({ url: 'https://sb.test', serviceRoleKey: 'service-key' }, () => undefined, 2000, sb.fetchImpl);
  const app = buildApp({ env, store, chats, memory: new MemoryStore(null), geminiFetch: smithShim(fakeGemini), log: QUIET });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const userA = await store.create({ providers: ['phone'], phone: '+14155550101', name: 'Ada' });
  const userB = await store.create({ providers: ['phone'], phone: '+14155550102', name: 'Bob' });
  const a = (await signSession(env, userA)).token;
  const b = (await signSession(env, userB)).token;
  return { app, base: address, a, b, sb, userA, userB };
}

const auth = (token: string) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });

test('SUPABASE_URL and SUPABASE_KEY make /health report supabaseConfigured true', async () => {
  const h = await harness();
  try {
    const health = await (await fetch(`${h.base}/health`)).json() as { supabaseConfigured: boolean };
    assert.equal(health.supabaseConfigured, true);
    const offEnv = readEnv({ SESSION_SECRET: 'x', SUPABASE_URL: 'https://sb.test' } as NodeJS.ProcessEnv);
    assert.equal(offEnv.supabaseServiceRoleKey, undefined);
    assert.equal(readEnv({ SESSION_SECRET: 'x', SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'k' } as NodeJS.ProcessEnv).supabaseServiceRoleKey, 'k');
  } finally {
    await h.app.close();
  }
});

test('chat routes need a signed in user', async () => {
  const h = await harness();
  try {
    assert.equal((await fetch(`${h.base}/chats`)).status, 401);
    assert.equal((await fetch(`${h.base}/chats`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await fetch(`${h.base}/chats/${crypto.randomUUID()}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  } finally {
    await h.app.close();
  }
});

test('create, rename, delete and list chats for one account', async () => {
  const h = await harness();
  try {
    const created = await fetch(`${h.base}/chats`, { method: 'POST', headers: auth(h.a), body: JSON.stringify({ title: 'France trip' }) });
    assert.equal(created.status, 201);
    const { chat } = await created.json() as { chat: { id: string; title: string } };
    assert.ok(isChatId(chat.id));
    assert.equal(chat.title, 'France trip');

    const listA = await (await fetch(`${h.base}/chats`, { headers: auth(h.a) })).json() as { chats: Array<{ id: string }> };
    assert.deepEqual(listA.chats.map(c => c.id), [chat.id]);

    const renamed = await (await fetch(`${h.base}/chats/${chat.id}`, { method: 'PATCH', headers: auth(h.a), body: JSON.stringify({ title: 'France 2026' }) })).json() as { chat: { title: string } };
    assert.equal(renamed.chat.title, 'France 2026');

    const removed = await fetch(`${h.base}/chats/${chat.id}`, { method: 'DELETE', headers: auth(h.a) });
    assert.equal(removed.status, 200);
    const after = await (await fetch(`${h.base}/chats`, { headers: auth(h.a) })).json() as { chats: unknown[] };
    assert.equal(after.chats.length, 0);
  } finally {
    await h.app.close();
  }
});

test('one account cannot read, rename or delete another account chat', async () => {
  const h = await harness();
  try {
    const { chat } = await (await fetch(`${h.base}/chats`, { method: 'POST', headers: auth(h.a), body: JSON.stringify({ title: 'Private' }) })).json() as { chat: { id: string } };
    await fetch(`${h.base}/chats/${chat.id}/messages`, { method: 'POST', headers: auth(h.a), body: JSON.stringify({ id: 'm1', role: 'user', content: 'secret text' }) });

    const readB = await fetch(`${h.base}/chats/${chat.id}`, { headers: auth(h.b) });
    assert.equal(readB.status, 404);
    const listB = await (await fetch(`${h.base}/chats`, { headers: auth(h.b) })).json() as { chats: unknown[] };
    assert.equal(listB.chats.length, 0);
    const renameB = await fetch(`${h.base}/chats/${chat.id}`, { method: 'PATCH', headers: auth(h.b), body: JSON.stringify({ title: 'mine now' }) });
    assert.equal(renameB.status, 404);
    const appendB = await fetch(`${h.base}/chats/${chat.id}/messages`, { method: 'POST', headers: auth(h.b), body: JSON.stringify({ role: 'user', content: 'intrude' }) });
    assert.equal(appendB.status, 404);
    const deleteB = await fetch(`${h.base}/chats/${chat.id}`, { method: 'DELETE', headers: auth(h.b) });
    assert.equal(deleteB.status, 404);

    // The owner still sees the chat and its message.
    const own = await (await fetch(`${h.base}/chats/${chat.id}`, { headers: auth(h.a) })).json() as { messages: Array<{ content: string; meta: unknown }> };
    assert.equal(own.messages.length, 1);
    assert.equal(own.messages[0]!.content, 'secret text');

    // Every chat and message query is filtered by the owner id.
    assert.ok(h.sb.calls.filter(c => c.includes('/chats') || c.startsWith('GET chats') || c.includes('chats?')).every(c => c.includes('user_id=eq.') || c.startsWith('POST chats')), 'chat queries carry the user id');
  } finally {
    await h.app.close();
  }
});

test('/api/chat saves the user turn and the answer with the process block', async () => {
  const h = await harness();
  try {
    const { chat } = await (await fetch(`${h.base}/chats`, { method: 'POST', headers: auth(h.a), body: JSON.stringify({}) })).json() as { chat: { id: string; title: string } };
    assert.equal(chat.title, 'New chat');

    const wire = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { ...auth(h.a), Accept: 'text/event-stream' },
      body: JSON.stringify({
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'What is the capital of France?' }] }],
        chatId: chat.id,
        userMessageId: 'u1',
        assistantMessageId: 'a1',
        mode: 'instant',
      }),
    }).then(res => res.text());
    assert.match(wire, /"type":"text-delta","delta":"Paris is the capital of France\."/);
    assert.match(wire, /"type":"saved","chatId":"[0-9a-f-]+","saved":true/);

    const opened = await (await fetch(`${h.base}/chats/${chat.id}`, { headers: auth(h.a) })).json() as {
      chat: { title: string }; messages: Array<{ id: string; role: string; content: string; meta: Record<string, unknown> }>;
    };
    assert.equal(opened.chat.title, 'What is the capital of France?');
    assert.deepEqual(opened.messages.map(m => [m.id, m.role, m.content]), [
      ['u1', 'user', 'What is the capital of France?'],
      ['a1', 'assistant', 'Paris is the capital of France.'],
    ]);
    assert.equal(typeof opened.messages[1]!.meta.thoughtSeconds, 'number');

    // A second answer on the same chat appends, and the same ids do not duplicate.
    await fetch(`${h.base}/chats/${chat.id}/messages`, { method: 'POST', headers: auth(h.a), body: JSON.stringify({ id: 'u1', role: 'user', content: 'What is the capital of France?' }) });
    const again = await (await fetch(`${h.base}/chats/${chat.id}`, { headers: auth(h.a) })).json() as { messages: unknown[] };
    assert.equal(again.messages.length, 2);
  } finally {
    await h.app.close();
  }
});

test('a chat request with a broken store still answers and reports saved false', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zen-chats-'));
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, SUPABASE_URL: 'https://sb.test', SUPABASE_KEY: 'service-key' } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [], geminiApiKey: 'test-key' },
  );
  const store = new UserStore(dir);
  const down = (async () => { throw new Error('network down'); }) as unknown as typeof fetch;
  const chats = new ChatStore({ url: 'https://sb.test', serviceRoleKey: 'service-key' }, () => undefined, 500, down);
  const app = buildApp({ env, store, chats, memory: new MemoryStore(null), geminiFetch: smithShim(fakeGemini), log: QUIET });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  try {
    const user = await store.create({ providers: ['phone'], phone: '+14155550103', name: 'Ada' });
    const token = (await signSession(env, user)).token;
    const wire = await fetch(`${address}/api/chat`, {
      method: 'POST',
      headers: { ...auth(token), Accept: 'text/event-stream' },
      body: JSON.stringify({
        messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Say hello' }] }],
        chatId: crypto.randomUUID(), userMessageId: 'u1', assistantMessageId: 'a1',
      }),
    }).then(res => res.text());
    assert.match(wire, /Paris is the capital of France\./);
    assert.match(wire, /"type":"saved".*"saved":false/);
  } finally {
    await app.close();
  }
});

test('titles come from the first line of the message', () => {
  assert.equal(titleFromText('   '), 'New chat');
  assert.equal(titleFromText('Who is the president of France?'), 'Who is the president of France?');
  assert.ok(titleFromText('a '.repeat(80)).length <= 60);
});
