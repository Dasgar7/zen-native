import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { PhoneCodeService } from '../src/codes.js';
import { BotHandler, type BotApi, type BotProfileApi, type ReplyKeyboard, type TelegramUpdate } from '../src/bot.js';
import { UserStore } from '../src/store.js';
import { signSession } from '../src/token.js';

class FakeBot implements BotApi {
  sent: Array<{ chatId: number; text: string }> = [];
  files = new Map<string, Uint8Array>();
  async sendMessage(chatId: number, text: string, _keyboard?: ReplyKeyboard | { remove_keyboard: true }) {
    this.sent.push({ chatId, text });
  }
  async getFile(fileId: string) {
    return { file_path: `photos/${fileId}.jpg` };
  }
  async downloadFile(filePath: string) {
    const bytes = this.files.get(filePath);
    if (!bytes) throw new Error('no file');
    return bytes;
  }
  last() {
    return this.sent[this.sent.length - 1];
  }
}

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'zen-profile-'));
  let clock = Date.UTC(2026, 0, 1, 12, 0, 0);
  const bot = new FakeBot();
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, TELEGRAM_MODE: 'bot' } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'bot', googleClientIds: [] },
  );
  const codes = new PhoneCodeService({ mode: 'bot', botUsername: 'ZenVerifyBot', secret: env.sessionSecret, now: () => clock });
  const store = new UserStore(dir);
  const app = buildApp({ env, codes, bot, store, now: () => clock, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  return { app, bot, codes, store, dir, env };
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);

const sessionFor = (user: { id: string }) => signSession(
  { sessionSecret: 'test-secret-please-change', sessionTtlDays: 30 } as never,
  user as never,
);

test('PATCH /auth/me saves a name and keeps the rest', async () => {
  const h = await harness();
  const user = await h.store.create({ providers: ['google'], email: 'ada@example.com', name: 'Ada' });
  const session = await sessionFor(user);

  const patched = await h.app.inject({
    method: 'PATCH',
    url: '/auth/me',
    headers: { authorization: `Bearer ${session.token}` },
    payload: { name: 'Grace' },
  });
  assert.equal(patched.statusCode, 200, patched.body);
  const body = patched.json() as { user: { name?: string; email?: string } };
  assert.equal(body.user.name, 'Grace');
  assert.equal(body.user.email, 'ada@example.com');

  const me = await h.app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } });
  assert.equal((me.json() as { user: { name: string } }).user.name, 'Grace');
});

test('PATCH /auth/me stores a photo and serves it back', async () => {
  const h = await harness();
  const user = await h.store.create({ providers: ['google'], email: 'ada@example.com', name: 'Ada' });
  const session = await sessionFor(user);

  const res = await h.app.inject({
    method: 'PATCH',
    url: '/auth/me',
    headers: { authorization: `Bearer ${session.token}` },
    payload: { photo: `data:image/jpeg;base64,${JPEG.toString('base64')}` },
  });
  assert.equal(res.statusCode, 200, res.body);
  const avatarUrl = (res.json() as { user: { avatarUrl: string } }).user.avatarUrl;
  assert.match(avatarUrl, /\/auth\/avatar\//);

  const image = await h.app.inject({ method: 'GET', url: `/auth/avatar/${user.id}` });
  assert.equal(image.statusCode, 200);
  assert.equal(image.headers['content-type'], 'image/jpeg');
  assert.equal(image.rawPayload.length, JPEG.length);
});

test('PATCH /auth/me rejects text that is not an image', async () => {
  const h = await harness();
  const user = await h.store.create({ providers: ['google'], name: 'Ada' });
  const session = await sessionFor(user);
  const res = await h.app.inject({
    method: 'PATCH',
    url: '/auth/me',
    headers: { authorization: `Bearer ${session.token}` },
    payload: { photo: Buffer.from('not an image at all').toString('base64') },
  });
  assert.equal(res.statusCode, 400);
  assert.equal((res.json() as { error: { code: string } }).error.code, 'invalid_photo');
});

test('connectors: list, pasted key, remove, and OAuth without keys', async () => {
  const h = await harness();
  const user = await h.store.create({ providers: ['phone'], phone: '+14155550123' });
  const session = await sessionFor(user);
  const auth = { authorization: `Bearer ${session.token}` };

  const list = await h.app.inject({ method: 'GET', url: '/connectors', headers: auth });
  assert.equal(list.statusCode, 200);
  const items = (list.json() as { connectors: Array<{ id: string; kind: string; available: boolean; connected: boolean }> }).connectors;
  assert.equal(items.length, 23);
  const github = items.find(c => c.id === 'github');
  assert.equal(github?.kind, 'oauth');
  assert.equal(github?.available, false, 'no GitHub keys in the test env');
  assert.equal(items.find(c => c.id === 'jira')?.kind, 'soon');
  assert.equal(items.find(c => c.id === 'vercel')?.available, true);

  const saved = await h.app.inject({ method: 'POST', url: '/connectors/vercel/key', headers: auth, payload: { key: 'vkey_123' } });
  assert.equal(saved.statusCode, 200);
  const after = await h.app.inject({ method: 'GET', url: '/connectors', headers: auth });
  assert.equal((after.json() as { connectors: Array<{ id: string; connected: boolean }> }).connectors.find(c => c.id === 'vercel')?.connected, true);

  const removed = await h.app.inject({ method: 'DELETE', url: '/connectors/vercel', headers: auth });
  assert.equal(removed.statusCode, 200);

  const soon = await h.app.inject({ method: 'POST', url: '/connectors/jira/key', headers: auth, payload: { key: 'x' } });
  assert.equal(soon.statusCode, 404);

  const start = await h.app.inject({ method: 'POST', url: '/connectors/github/start', headers: auth });
  assert.equal(start.statusCode, 501);
});

test('the bot asks for a name and a photo after the code', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'zen-bot-profile-'));
  const bot = new FakeBot();
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'bot', googleClientIds: [] },
  );
  const codes = new PhoneCodeService({ mode: 'bot', botUsername: 'ZenVerifyBot', secret: env.sessionSecret });
  const store = new UserStore(dir);
  await store.create({ providers: ['phone'], phone: '+14155550123' });
  const saved: Array<{ name?: string; photo?: number }> = [];
  const profile: BotProfileApi = {
    nameFor: async phone => (await store.byPhone(phone))?.name,
    setName: async (phone, name) => {
      const user = await store.byPhone(phone);
      if (user) await store.update(user.id, { name });
      saved.push({ name });
    },
    savePhoto: async (_phone, bytes) => { saved.push({ photo: bytes.length }); },
  };
  const handler = new BotHandler(bot, codes, undefined, profile);

  const started = await codes.start('+14155550123');
  const chatId = 777;
  const update = (id: number, message: Partial<TelegramUpdate['message']>): TelegramUpdate => ({
    update_id: id,
    message: { message_id: id, from: { id: chatId }, chat: { id: chatId, type: 'private' }, ...message },
  });

  await handler.handle(update(1, { text: `/start ${started.token}` }));
  await handler.handle(update(2, { contact: { phone_number: '+14155550123', user_id: chatId } }));
  assert.match(bot.sent.map(s => s.text).join('\n'), /Send \/skip to keep the Google or phone name/);

  await handler.handle(update(3, { text: 'Ada' }));
  assert.equal((await store.byPhone('+14155550123'))?.name, 'Ada');
  assert.match(bot.last()!.text, /send a photo/i);

  bot.files.set('photos/abc.jpg', new Uint8Array(JPEG));
  await handler.handle(update(4, {
    photo: [{ file_id: 'abc', width: 320, height: 320 }, { file_id: 'abc', width: 640, height: 640 }],
  }));
  assert.equal(saved.filter(s => s.photo).length, 1);
  assert.match(bot.last()!.text, /Your photo is only used for your Zen profile/);
});
