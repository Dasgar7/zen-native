import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { PhoneCodeService } from '../src/codes.js';
import { BotHandler, type BotApi, type ReplyKeyboard, type TelegramUpdate } from '../src/bot.js';

/** Records every message the bot would send. No network. */
class FakeBot implements BotApi {
  sent: Array<{ chatId: number; text: string; keyboard?: ReplyKeyboard | { remove_keyboard: true } }> = [];
  async sendMessage(chatId: number, text: string, keyboard?: ReplyKeyboard | { remove_keyboard: true }) {
    this.sent.push({ chatId, text, keyboard });
  }
  last() {
    return this.sent[this.sent.length - 1];
  }
}

const CHAT_ID = 555000111;

function startUpdate(token: string, chatId = CHAT_ID, senderId = CHAT_ID): TelegramUpdate {
  return {
    update_id: 1,
    message: {
      message_id: 1,
      from: { id: senderId, first_name: 'Zen' },
      chat: { id: chatId, type: 'private' },
      text: `/start ${token}`,
    },
  };
}

function contactUpdate(
  phone: string,
  options: { chatId?: number; senderId?: number; contactUserId?: number } = {},
): TelegramUpdate {
  const chatId = options.chatId ?? CHAT_ID;
  const senderId = options.senderId ?? CHAT_ID;
  return {
    update_id: 2,
    message: {
      message_id: 2,
      from: { id: senderId, first_name: 'Zen' },
      chat: { id: chatId, type: 'private' },
      contact: {
        phone_number: phone,
        first_name: 'Zen',
        user_id: options.contactUserId ?? senderId,
      },
    },
  };
}

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'zen-auth-'));
  let clock = Date.UTC(2026, 0, 1, 12, 0, 0);
  const bot = new FakeBot();
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, TELEGRAM_MODE: 'bot' } as NodeJS.ProcessEnv,
    {
      dataDir: dir,
      sessionSecret: 'test-secret-please-change',
      telegramMode: 'bot',
      telegramBotUsername: 'ZenVerifyBot',
      googleClientIds: [],
    },
  );
  const codes = new PhoneCodeService({
    mode: 'bot',
    botUsername: 'ZenVerifyBot',
    secret: env.sessionSecret,
    now: () => clock,
  });
  const handler = new BotHandler(bot, codes);
  const app = buildApp({ env, codes, bot, now: () => clock, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  return {
    app,
    bot,
    handler,
    codes,
    advance: (seconds: number) => { clock += seconds * 1000; },
  };
}

type Harness = Awaited<ReturnType<typeof harness>>;

const startLink = async (h: Harness, countryCode = '1', phone = '4155550123') => {
  const res = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode, phone } });
  assert.equal(res.statusCode, 200, res.body);
  return res.json() as { token: string; phone: string; verifyLink: string; expiresIn: number; resendAfterSeconds: number };
};

/** Full happy path: start, /start in the bot, matching contact, code in the chat. */
async function sentCode(h: Harness, phone = '+14155550123') {
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate(phone));
  const message = h.bot.last();
  const match = /Your Zen code is (\d{6})/.exec(message?.text || '');
  assert.ok(match, `no code in the bot message: ${message?.text}`);
  return { started, code: match[1] as string };
}

test('start makes a link and the status waits for the bot', async () => {
  const h = await harness();
  const started = await startLink(h);
  assert.match(started.verifyLink, /^https:\/\/t\.me\/ZenVerifyBot\?start=[a-z0-9]{8}$/);
  assert.ok(started.expiresIn > 0);

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal(status.statusCode, 200);
  assert.equal((status.json() as { status: string }).status, 'waiting');
});

test('the bot asks for the number with a request_contact button', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));

  const message = h.bot.last();
  assert.ok(message);
  const keyboard = message.keyboard as ReplyKeyboard;
  assert.equal(keyboard.keyboard[0]?.[0]?.request_contact, true);
});

test('a shared number that does not match keeps the sign in waiting', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate('+14155559999'));

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'number_mismatch');
  assert.match(h.bot.last()?.text || '', /does not match/);
});

test('a forwarded contact from another user is refused', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));

  // The contact card belongs to someone else, not the sender.
  await h.handler.handle({
    update_id: 2,
    message: {
      message_id: 2,
      from: { id: CHAT_ID },
      chat: { id: CHAT_ID, type: 'private' },
      contact: { phone_number: '+14155550123', user_id: 999 },
    },
  });

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'number_mismatch');
});

test('a matching contact sends the code in the chat', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate('+1 415 555 0123'));

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'code_sent');
  assert.match(h.bot.last()?.text || '', /Your Zen code is \d{6}/);

  // The code message also drops the share button.
  assert.deepEqual(h.bot.last()?.keyboard, { remove_keyboard: true });
});

test('a number shared without a + still matches', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate('14155550123'));

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'code_sent');
  assert.match(h.bot.last()?.text || '', /Your Zen code is \d{6}/);
});

test('a number shared with spaces or dashes still matches', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate('+1 (415) 555-0123'));

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'code_sent');
});

test('a different number shared without a + still mismatches', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate('14155559999'));

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'number_mismatch');
});

test('a number shared as 00... also matches', async () => {
  const h = await harness();
  const started = await startLink(h);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate('0014155550123'));

  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'code_sent');
});

test('a wrong code is 400, the right code signs in, a reused code is 410', async () => {
  const h = await harness();
  const { started, code } = await sentCode(h);

  const wrong = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { phone: started.phone, code: '000000' } });
  assert.equal(wrong.statusCode, 400);
  assert.equal((wrong.json() as { error: { code: string } }).error.code, 'code_invalid');

  const good = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { phone: started.phone, code } });
  assert.equal(good.statusCode, 200, good.body);
  const session = good.json() as { token: string; user: { id: string; phone: string } };
  assert.equal(session.user.phone, '+14155550123');
  assert.equal(session.token.split('.').length, 3);

  const me = await h.app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } });
  assert.equal(me.statusCode, 200, me.body);

  const reused = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { phone: started.phone, code } });
  assert.equal(reused.statusCode, 410);
  assert.equal((reused.json() as { error: { code: string } }).error.code, 'code_not_found');
});

test('the code stops after 5 wrong tries', async () => {
  const h = await harness();
  const { started, code } = await sentCode(h);
  for (let i = 0; i < 5; i++) {
    await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { phone: started.phone, code: '000000' } });
  }
  const blocked = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { phone: started.phone, code } });
  assert.equal(blocked.statusCode, 429);
  assert.equal((blocked.json() as { error: { code: string } }).error.code, 'code_max_attempts');
});

test('the code expires after 5 minutes', async () => {
  const h = await harness();
  const { started, code } = await sentCode(h);
  h.advance(301);
  const res = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { phone: started.phone, code } });
  assert.equal(res.statusCode, 410);
});

test('the start link expires after 10 minutes', async () => {
  const h = await harness();
  const started = await startLink(h);
  h.advance(601);
  const status = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${started.token}` });
  assert.equal((status.json() as { status: string }).status, 'expired');

  await h.handler.handle(startUpdate(started.token));
  assert.match(h.bot.last()?.text || '', /expired/);
});

test('one start per 60 s and 5 per hour per number', async () => {
  const h = await harness();
  await startLink(h);
  const tooSoon = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone: '4155550123' } });
  assert.equal(tooSoon.statusCode, 429);
  assert.equal((tooSoon.json() as { error: { code: string } }).error.code, 'rate_limited');

  // Four more starts inside the hour, then the sixth is refused.
  for (let i = 0; i < 4; i++) {
    h.advance(61);
    await startLink(h);
  }
  h.advance(61);
  const overLimit = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone: '4155550123' } });
  assert.equal(overLimit.statusCode, 429);
});

test('invalid input and missing Google config give clear errors', async () => {
  const h = await harness();
  const shortNumber = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone: '12' } });
  assert.equal(shortNumber.statusCode, 400);
  assert.equal((shortNumber.json() as { error: { code: string } }).error.code, 'invalid_phone');

  const google = await h.app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: 'not-a-token' } });
  assert.equal(google.statusCode, 501);

  const unauthorized = await h.app.inject({ method: 'GET', url: '/auth/me' });
  assert.equal(unauthorized.statusCode, 401);
});

test('a new start replaces the previous link for the same number', async () => {
  const h = await harness();
  const first = await startLink(h);
  h.advance(61);
  const second = await startLink(h);

  const oldStatus = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${first.token}` });
  assert.equal((oldStatus.json() as { status: string }).status, 'expired');

  const newStatus = await h.app.inject({ method: 'GET', url: `/auth/phone/status/${second.token}` });
  assert.equal((newStatus.json() as { status: string }).status, 'waiting');
});
