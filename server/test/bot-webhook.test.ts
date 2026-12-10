import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { shouldPollBot, type BotApi, type ReplyKeyboard } from '../src/bot.js';

const WEBHOOK_URL = 'https://zen-auth-r6tc.onrender.com/bot/update';

/** Records every message the bot would send. No network. */
class FakeBot implements BotApi {
  sent: string[] = [];
  async sendMessage(_chatId: number, text: string, _keyboard?: ReplyKeyboard | { remove_keyboard: true }) {
    this.sent.push(text);
  }
}

const botSource = {
  SESSION_SECRET: 'test-secret-please-change',
  TELEGRAM_MODE: 'bot',
  TELEGRAM_BOT_TOKEN: '123456:test-token',
} as NodeJS.ProcessEnv;

test('a bot with a webhook URL does not start polling', () => {
  const env = readEnv(botSource);
  assert.equal(shouldPollBot(env), true, 'no webhook URL: long polling runs');

  const withWebhook = readEnv({ ...botSource, TELEGRAM_WEBHOOK_URL: WEBHOOK_URL });
  assert.equal(withWebhook.telegramWebhookUrl, WEBHOOK_URL);
  assert.equal(shouldPollBot(withWebhook), false, 'webhook URL set: getUpdates must not run');
});

test('TELEGRAM_WEBHOOK_URL and TELEGRAM_WEBHOOK_SECRET are optional and read when set', () => {
  const plain = readEnv(botSource);
  assert.equal(plain.telegramWebhookUrl, undefined);
  assert.equal(plain.telegramWebhookSecret, undefined);

  const set = readEnv({ ...botSource, TELEGRAM_WEBHOOK_URL: WEBHOOK_URL, TELEGRAM_WEBHOOK_SECRET: 'hook-secret' });
  assert.equal(set.telegramWebhookUrl, WEBHOOK_URL);
  assert.equal(set.telegramWebhookSecret, 'hook-secret');
});

async function appWithSecret(secret?: string) {
  const dir = await mkdtemp(join(tmpdir(), 'zen-hook-'));
  const bot = new FakeBot();
  const env = readEnv(
    { ...botSource, DATA_DIR: dir } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramWebhookSecret: secret },
  );
  const app = buildApp({
    env,
    bot,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
  return { app, env };
}

const update = {
  update_id: 1,
  message: {
    message_id: 1,
    from: { id: 42, first_name: 'Zen' },
    chat: { id: 42, type: 'private' },
    text: 'hello',
  },
};

test('/bot/update checks the secret header only when a secret is set', async () => {
  const open = await appWithSecret();
  const noSecret = await open.app.inject({ method: 'POST', url: '/bot/update', payload: update });
  assert.equal(noSecret.statusCode, 200, noSecret.body);
  await open.app.close();

  const guarded = await appWithSecret('hook-secret');
  const wrong = await guarded.app.inject({
    method: 'POST',
    url: '/bot/update',
    payload: update,
    headers: { 'x-telegram-bot-api-secret-token': 'nope' },
  });
  assert.equal(wrong.statusCode, 401);
  assert.equal((wrong.json() as { error: { code: string } }).error.code, 'unauthorized');

  const missing = await guarded.app.inject({ method: 'POST', url: '/bot/update', payload: update });
  assert.equal(missing.statusCode, 401);

  const good = await guarded.app.inject({
    method: 'POST',
    url: '/bot/update',
    payload: update,
    headers: { 'x-telegram-bot-api-secret-token': 'hook-secret' },
  });
  assert.equal(good.statusCode, 200, good.body);
  await guarded.app.close();
});
