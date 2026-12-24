import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { UserStore } from '../src/store.js';
import { signSession } from '../src/token.js';
import { AdminCommandService, parseAdminCommand } from '../src/adminCommands.js';
import { FAKE_SMITH_URL, smithShim } from './smith-shim.js';

process.env.SMITH_URL = FAKE_SMITH_URL;

const QUIET = { info: () => undefined, warn: () => undefined, error: () => undefined };

const ADMIN_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const USER_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const OTHER_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
const SUPER_ID = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

type Profile = {
  id: string;
  email: string | null;
  full_name: string | null;
  username: string | null;
  role: 'user' | 'admin' | 'super_admin';
  is_blocked: boolean;
  blocked_at: string | null;
  created_at: string;
};

function fakeGenex() {
  const profiles: Profile[] = [
    { id: ADMIN_ID, email: 'dasgar@example.com', full_name: 'Dasgar', username: 'dasgar', role: 'admin', is_blocked: false, blocked_at: null, created_at: '2026-12-01T00:00:00.000Z' },
    { id: USER_ID, email: 'ada@example.com', full_name: 'Ada Lovelace', username: 'ada', role: 'user', is_blocked: false, blocked_at: null, created_at: '2026-12-02T00:00:00.000Z' },
    { id: OTHER_ID, email: 'ada2@example.com', full_name: 'Ada Lovelace', username: 'ada2', role: 'user', is_blocked: false, blocked_at: null, created_at: '2026-12-03T00:00:00.000Z' },
    { id: SUPER_ID, email: 'root@example.com', full_name: 'Root', username: 'root', role: 'super_admin', is_blocked: false, blocked_at: null, created_at: '2026-12-04T00:00:00.000Z' },
  ];
  const memberships = [
    { user_id: ADMIN_ID, app_slug: 'zen' },
    { user_id: USER_ID, app_slug: 'zen' },
    { user_id: USER_ID, app_slug: 'genex' },
  ];
  const users = [
    { id: USER_ID, email: 'ada@example.com', name: 'Ada Lovelace' },
    { id: 'local-ada', email: 'ada@example.com', name: 'Ada' },
  ];
  const authUsers = profiles.map(profile => ({
    id: profile.id,
    email: profile.email,
    created_at: profile.created_at,
    banned_until: null as string | null,
    user_metadata: { full_name: profile.full_name, name: profile.full_name },
    app_metadata: { role: profile.role },
  }));
  const calls: Array<{ method: string; url: string; body?: any }> = [];

  const json = (data: unknown, status = 200) => new Response(data === undefined ? null : JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });

  const fetchImpl = (async (input: any, init: any = {}) => {
    const url = new URL(String(input));
    const method = String(init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url: url.pathname + url.search, body });

    if (url.pathname === '/auth/v1/admin/users' && method === 'GET') {
      return json({ users: authUsers });
    }
    const authOne = url.pathname.match(/^\/auth\/v1\/admin\/users\/([^/]+)$/);
    if (authOne) {
      const id = decodeURIComponent(authOne[1]!);
      const user = authUsers.find(row => row.id === id);
      if (method === 'GET') return user ? json(user) : json({ message: 'not found' }, 404);
      if (method === 'PUT' && user) {
        if (body?.ban_duration === '876000h') user.banned_until = '2099-01-01T00:00:00.000Z';
        if (body?.ban_duration === 'none') user.banned_until = null;
        if (body?.user_metadata) user.user_metadata = { ...user.user_metadata, ...body.user_metadata };
        if (body?.app_metadata) user.app_metadata = { ...user.app_metadata, ...body.app_metadata };
        return json(user);
      }
      if (method === 'DELETE') {
        const index = authUsers.findIndex(row => row.id === id);
        if (index >= 0) authUsers.splice(index, 1);
        const p = profiles.findIndex(row => row.id === id);
        if (p >= 0) profiles.splice(p, 1);
        return json({});
      }
    }

    const table = url.pathname.replace('/rest/v1/', '');
    const eq = (key: string) => {
      const raw = url.searchParams.get(key);
      return raw?.startsWith('eq.') ? decodeURIComponent(raw.slice(3)) : undefined;
    };
    const ilike = (key: string) => {
      const raw = url.searchParams.get(key);
      return raw?.startsWith('ilike.') ? decodeURIComponent(raw.slice(6)).toLowerCase() : undefined;
    };

    if (table.startsWith('genex_profiles')) {
      if (method === 'GET') {
        let rows = [...profiles];
        if (eq('id')) rows = rows.filter(row => row.id === eq('id'));
        if (ilike('email')) rows = rows.filter(row => (row.email || '').toLowerCase() === ilike('email'));
        return json(rows);
      }
      if (method === 'PATCH') {
        const rows = profiles.filter(row => !eq('id') || row.id === eq('id'));
        for (const row of rows) Object.assign(row, body);
        return json(rows);
      }
      if (method === 'POST') {
        profiles.push(body);
        return json([body], 201);
      }
    }
    if (table.startsWith('genex_app_memberships') && method === 'GET') return json(memberships);
    if (table.startsWith('users')) {
      if (method === 'GET') {
        let rows = [...users];
        if (eq('id')) rows = rows.filter(row => row.id === eq('id'));
        if (ilike('email')) rows = rows.filter(row => (row.email || '').toLowerCase() === ilike('email'));
        return json(rows);
      }
      if (method === 'PATCH') {
        const rows = users.filter(row => !eq('id') || row.id === eq('id'));
        for (const row of rows) Object.assign(row, body);
        return json(rows);
      }
      if (method === 'DELETE') {
        for (let i = users.length - 1; i >= 0; i--) {
          const row = users[i]!;
          if (eq('id') && row.id !== eq('id')) continue;
          if (ilike('email') && (row.email || '').toLowerCase() !== ilike('email')) continue;
          users.splice(i, 1);
        }
        return json(undefined, 204);
      }
    }
    return json({ message: `unhandled ${method} ${url.pathname}` }, 404);
  }) as unknown as typeof fetch;

  return { fetchImpl, profiles, users, authUsers, calls };
}

const sseText = (wire: string) => wire.split('\n\n')
  .map(chunk => chunk.trim())
  .filter(chunk => chunk.startsWith('data: {'))
  .map(chunk => JSON.parse(chunk.slice(6)) as { type?: string; delta?: string })
  .filter(event => event.type === 'text-delta')
  .map(event => event.delta || '')
  .join('');

async function harness(options: { now?: () => number; emails?: string } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'zen-admin-'));
  const sb = fakeGenex();
  let clock = Date.UTC(2026, 11, 24, 12, 0, 0);
  const env = readEnv(
    {
      SESSION_SECRET: 'test-secret-please-change',
      DATA_DIR: dir,
      SUPABASE_URL: 'https://sb.test',
      SUPABASE_KEY: 'service-key',
      GENEX_ADMIN_EMAILS: options.emails || '',
    } as NodeJS.ProcessEnv,
    {
      dataDir: dir,
      sessionSecret: 'test-secret-please-change',
      telegramMode: 'dev',
      googleClientIds: [],
      geminiApiKey: 'test-key',
      supabaseUrl: 'https://sb.test',
      supabaseServiceRoleKey: 'service-key',
      genexAdminEmails: (options.emails || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    },
  );
  const store = new UserStore(dir);
  const now = options.now ?? (() => clock);
  const adminCommands = new AdminCommandService(env, { warn: () => undefined }, sb.fetchImpl, now);
  const geminiCalls: string[] = [];
  const geminiFetch = (async (input: any) => {
    geminiCalls.push(String(input));
    return new Response('data: {"candidates":[{"content":{"parts":[{"text":"normal chat"}]},"finishReason":"STOP"}]}\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  }) as unknown as typeof fetch;
  const app = buildApp({
    env,
    store,
    log: QUIET,
    now,
    adminCommands,
    adminFetch: sb.fetchImpl,
    geminiFetch: smithShim(geminiFetch),
  });
  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  return {
    app, store, env, sb, geminiCalls, base: address,
    tick: (ms: number) => { clock += ms; },
  };
}

async function sign(store: UserStore, env: ReturnType<typeof readEnv>, input: { id: string; email: string; name: string }) {
  const user = await store.create({ id: input.id, providers: ['google'], email: input.email, name: input.name });
  return (await signSession(env, user)).token;
}

async function chat(base: string, token: string, text: string) {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      userMessage: text,
      messages: [{ id: '1', role: 'user', parts: [{ type: 'text', text }] }],
    }),
  });
  return { status: res.status, wire: await res.text(), json: res.headers.get('content-type')?.includes('json') };
}

test('parseAdminCommand accepts natural phrasing and explicit /admin commands', () => {
  assert.deepEqual(parseAdminCommand('send me my users').command, { kind: 'list' });
  assert.deepEqual(parseAdminCommand('show all users').command, { kind: 'list' });
  assert.deepEqual(parseAdminCommand('list users').command, { kind: 'list' });
  assert.deepEqual(parseAdminCommand('/admin users'), { explicit: true, command: { kind: 'list' } });
  assert.deepEqual(parseAdminCommand('block user@example.com').command, { kind: 'block', target: 'user@example.com' });
  assert.deepEqual(parseAdminCommand('unblock user@example.com').command, { kind: 'unblock', target: 'user@example.com' });
  assert.deepEqual(parseAdminCommand('rename user@example.com to Alex').command, { kind: 'rename', target: 'user@example.com', name: 'Alex' });
  assert.deepEqual(parseAdminCommand('delete user user@example.com').command, { kind: 'delete', target: 'user@example.com' });
  assert.deepEqual(parseAdminCommand('make user@example.com admin').command, { kind: 'promote', target: 'user@example.com' });
  assert.deepEqual(parseAdminCommand('remove admin from user@example.com').command, { kind: 'demote', target: 'user@example.com' });
  assert.deepEqual(parseAdminCommand('confirm delete user@example.com').command, { kind: 'confirm-delete', email: 'user@example.com' });
  assert.equal(parseAdminCommand('can you list users in postgres?').command, null);
  assert.equal(parseAdminCommand('/admin nope').command?.kind, 'unknown');
});

test('a non-admin normal message still goes to chat, and /admin is refused', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: USER_ID, email: 'ada@example.com', name: 'Ada' });
    const normal = await chat(h.base, token, 'list users');
    assert.equal(normal.status, 200);
    assert.match(sseText(normal.wire), /normal chat/);
    assert.equal(h.geminiCalls.length, 1);

    const denied = await chat(h.base, token, '/admin list users');
    assert.equal(denied.status, 200);
    assert.match(sseText(denied.wire), /Admin access is required/);
    assert.equal(h.geminiCalls.length, 1, 'explicit admin commands never reach the model');
    assert.equal(h.sb.calls.some(call => call.method === 'PATCH'), false);
  } finally {
    await h.app.close();
  }
});

test('an admin can list users from chat', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: ADMIN_ID, email: 'dasgar@example.com', name: 'Dasgar' });
    const res = await chat(h.base, token, 'send me my users');
    const text = sseText(res.wire);
    assert.match(text, /Genex users/);
    assert.match(text, /ada@example.com/);
    assert.match(text, /Role: admin/);
    assert.match(text, /Projects: zen, genex/);
    assert.equal(h.geminiCalls.length, 0);
  } finally {
    await h.app.close();
  }
});

test('GENEX_ADMIN_EMAILS grants admin even when the profile role is user', async () => {
  const h = await harness({ emails: 'ada@example.com' });
  try {
    const token = await sign(h.store, h.env, { id: USER_ID, email: 'ada@example.com', name: 'Ada' });
    const res = await chat(h.base, token, '/admin list');
    assert.match(sseText(res.wire), /Genex users/);
  } finally {
    await h.app.close();
  }
});

test('admins cannot block, delete, or demote themselves', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: ADMIN_ID, email: 'dasgar@example.com', name: 'Dasgar' });
    assert.match(sseText((await chat(h.base, token, 'block dasgar@example.com')).wire), /cannot block your own account/);
    assert.match(sseText((await chat(h.base, token, 'delete user dasgar@example.com')).wire), /cannot delete your own account/);
    assert.match(sseText((await chat(h.base, token, 'remove admin from dasgar@example.com')).wire), /cannot remove your own admin role/);
    assert.equal(h.sb.profiles.find(row => row.id === ADMIN_ID)?.is_blocked, false);
    assert.equal(h.sb.profiles.find(row => row.id === ADMIN_ID)?.role, 'admin');
  } finally {
    await h.app.close();
  }
});

test('an admin cannot change a super admin', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: ADMIN_ID, email: 'dasgar@example.com', name: 'Dasgar' });
    assert.match(sseText((await chat(h.base, token, 'remove admin from root@example.com')).wire), /super admin/);
    assert.equal(h.sb.profiles.find(row => row.id === SUPER_ID)?.role, 'super_admin');
  } finally {
    await h.app.close();
  }
});

test('delete needs a matching confirm within 5 minutes', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: ADMIN_ID, email: 'dasgar@example.com', name: 'Dasgar' });
    const first = sseText((await chat(h.base, token, 'delete user ada2@example.com')).wire);
    assert.match(first, /confirm delete ada2@example.com/);
    assert.equal(h.sb.authUsers.some(row => row.id === OTHER_ID), true);

    const wrong = sseText((await chat(h.base, token, 'confirm delete ada@example.com')).wire);
    assert.match(wrong, /does not match/);
    assert.equal(h.sb.authUsers.some(row => row.id === OTHER_ID), true);

    h.tick(5 * 60 * 1000 + 1);
    const expired = sseText((await chat(h.base, token, 'confirm delete ada2@example.com')).wire);
    assert.match(expired, /no pending delete/);
    assert.equal(h.sb.authUsers.some(row => row.id === OTHER_ID), true);

    await chat(h.base, token, 'delete user ada2@example.com');
    const done = sseText((await chat(h.base, token, 'confirm delete ada2@example.com')).wire);
    assert.match(done, /Deleted/);
    assert.equal(h.sb.authUsers.some(row => row.id === OTHER_ID), false);
  } finally {
    await h.app.close();
  }
});

test('block and rename update profile, auth, and public.users', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: ADMIN_ID, email: 'dasgar@example.com', name: 'Dasgar' });
    assert.match(sseText((await chat(h.base, token, 'block ada@example.com')).wire), /Blocked/);
    assert.equal(h.sb.profiles.find(row => row.id === USER_ID)?.is_blocked, true);
    assert.equal(h.sb.calls.some(call => call.method === 'PUT' && call.body?.ban_duration === '876000h'), true);

    assert.match(sseText((await chat(h.base, token, 'rename ada@example.com to Ada L')).wire), /Renamed/);
    assert.equal(h.sb.profiles.find(row => row.id === USER_ID)?.full_name, 'Ada L');
    assert.equal(h.sb.users.find(row => row.id === USER_ID)?.name, 'Ada L');
  } finally {
    await h.app.close();
  }
});

test('several name matches ask for an email', async () => {
  const h = await harness();
  try {
    const token = await sign(h.store, h.env, { id: ADMIN_ID, email: 'dasgar@example.com', name: 'Dasgar' });
    const text = sseText((await chat(h.base, token, 'block Ada Lovelace')).wire);
    assert.match(text, /Several users match/);
    assert.match(text, /specify the email/);
  } finally {
    await h.app.close();
  }
});

test('a blocked account is refused on chat and /auth/me', async () => {
  const h = await harness();
  try {
    h.sb.profiles.find(row => row.id === USER_ID)!.is_blocked = true;
    const token = await sign(h.store, h.env, { id: USER_ID, email: 'ada@example.com', name: 'Ada' });
    const chatRes = await fetch(`${h.base}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] }),
    });
    assert.equal(chatRes.status, 403);
    assert.equal(((await chatRes.json()) as { error: string }).error, 'Account is blocked');

    const me = await fetch(`${h.base}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(me.status, 403);
    const body = await me.json() as { error: { message: string } };
    assert.equal(body.error.message, 'Account is blocked');
  } finally {
    await h.app.close();
  }
});
