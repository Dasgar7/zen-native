/**
 * One person, one user: a phone and a Google account must end up on the same
 * user id, so the chats never split. A number or an email that already belongs
 * to someone else is refused, and nothing changes.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import { PhoneCodeService } from '../src/codes.js';
import { BotHandler, type BotApi, type ReplyKeyboard, type TelegramUpdate } from '../src/bot.js';
import { InvalidGoogleTokenError } from '../src/google.js';

class FakeBot implements BotApi {
  sent: Array<{ chatId: number; text: string; keyboard?: ReplyKeyboard | { remove_keyboard: true } }> = [];
  async sendMessage(chatId: number, text: string, keyboard?: ReplyKeyboard | { remove_keyboard: true }) {
    this.sent.push({ chatId, text, keyboard });
  }
  last() {
    return this.sent[this.sent.length - 1];
  }
}

const CHAT_ID = 777000111;

const startUpdate = (token: string): TelegramUpdate => ({
  update_id: 1,
  message: { message_id: 1, from: { id: CHAT_ID, first_name: 'Zen' }, chat: { id: CHAT_ID, type: 'private' }, text: `/start ${token}` },
});

const contactUpdate = (phone: string): TelegramUpdate => ({
  update_id: 2,
  message: {
    message_id: 2,
    from: { id: CHAT_ID, first_name: 'Zen' },
    chat: { id: CHAT_ID, type: 'private' },
    contact: { phone_number: phone, first_name: 'Zen', user_id: CHAT_ID },
  },
});

/** A fake Google check: "test|<sub>|<email>|<name>". No network. */
const verifyGoogle = async (idToken: string) => {
  const [prefix, sub, email, name] = idToken.split('|');
  if (prefix !== 'test' || !sub) throw new InvalidGoogleTokenError('Bad test token.');
  return { sub, email, name };
};

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'zen-link-'));
  let clock = Date.UTC(2026, 0, 1, 12, 0, 0);
  const bot = new FakeBot();
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', TELEGRAM_MODE: 'bot' } as NodeJS.ProcessEnv,
    {
      dataDir: dir,
      sessionSecret: 'test-secret-please-change',
      telegramMode: 'bot',
      telegramBotUsername: 'ZenVerifyBot',
      googleClientIds: ['test-client'],
    },
  );
  const codes = new PhoneCodeService({ mode: 'bot', botUsername: 'ZenVerifyBot', secret: env.sessionSecret, now: () => clock });
  const handler = new BotHandler(bot, codes);
  const app = buildApp({
    env, codes, bot, verifyGoogle, now: () => clock,
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
  return { app, bot, handler, advance: (s: number) => { clock += s * 1000; } };
}

type Harness = Awaited<ReturnType<typeof harness>>;
type Json = { token: string; user: { id: string; phone?: string; email?: string; name?: string; provider: string } };

async function startLink(h: Harness, phone = '4155550123') {
  const res = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone } });
  assert.equal(res.statusCode, 200, res.body);
  return res.json() as { token: string; phone: string };
}

/** The whole phone flow, ending with a code in the bot chat. */
async function sentCode(h: Harness, phone = '4155550123') {
  const started = await startLink(h, phone);
  await h.handler.handle(startUpdate(started.token));
  await h.handler.handle(contactUpdate(`+1${phone}`));
  const match = /Your Zen code is (\d{6})/.exec(h.bot.last()?.text || '');
  assert.ok(match, `no code in the bot message: ${h.bot.last()?.text}`);
  return { started, code: match[1] as string };
}

/** Phone sign in. With a token the verified number is added to that account. */
async function phoneSignIn(h: Harness, phone = '4155550123', token?: string) {
  const { started, code } = await sentCode(h, phone);
  return h.app.inject({
    method: 'POST',
    url: '/auth/phone/verify',
    payload: { phone: started.phone, code },
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  });
}

async function googleSignIn(h: Harness, sub: string, email: string, name: string, token?: string) {
  return h.app.inject({
    method: 'POST',
    url: '/auth/google',
    payload: { idToken: `test|${sub}|${email}|${name}` },
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  });
}

const me = async (h: Harness, token: string) => {
  const res = await h.app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${token}` } });
  assert.equal(res.statusCode, 200, res.body);
  return (res.json() as { user: Json['user'] }).user;
};

test('phone first, then Google: the same user and the same chats', async () => {
  const h = await harness();

  const first = await phoneSignIn(h);
  assert.equal(first.statusCode, 200, first.body);
  const phoneSession = first.json() as Json;
  const id = phoneSession.user.id;

  // The Google account is added to the phone user that is already signed in.
  const linked = await googleSignIn(h, 'g-1', 'dasgar@example.com', 'Dasgar', phoneSession.token);
  assert.equal(linked.statusCode, 200, linked.body);
  const googleSession = linked.json() as Json;
  assert.equal(googleSession.user.id, id, 'Google must keep the phone user id');
  assert.equal(googleSession.user.phone, '+14155550123');
  assert.equal(googleSession.user.email, 'dasgar@example.com');

  // Sign in with Google alone now returns the same user, without a token.
  const again = await googleSignIn(h, 'g-1', 'dasgar@example.com', 'Dasgar');
  assert.equal(again.statusCode, 200, again.body);
  assert.equal((again.json() as Json).user.id, id);

  // A new phone sign in also returns the same user.
  h.advance(61);
  const phoneAgain = await phoneSignIn(h);
  assert.equal(phoneAgain.statusCode, 200, phoneAgain.body);
  assert.equal((phoneAgain.json() as Json).user.id, id);

  const profile = await me(h, phoneSession.token);
  assert.equal(profile.id, id);
  assert.equal(profile.phone, '+14155550123');
  assert.equal(profile.email, 'dasgar@example.com');
});

test('Google first, then phone: the same user and the same chats', async () => {
  const h = await harness();

  const first = await googleSignIn(h, 'g-2', 'second@example.com', 'Second');
  assert.equal(first.statusCode, 200, first.body);
  const googleSession = first.json() as Json;
  const id = googleSession.user.id;

  // The signed in Google user adds the verified number.
  const linked = await phoneSignIn(h, '4155550222', googleSession.token);
  assert.equal(linked.statusCode, 200, linked.body);
  const phoneSession = linked.json() as Json;
  assert.equal(phoneSession.user.id, id, 'the phone must join the Google user');
  assert.equal(phoneSession.user.phone, '+14155550222');
  assert.equal(phoneSession.user.email, 'second@example.com');

  // Both routes now answer with one user id, every time.
  h.advance(61);
  const phoneAgain = await phoneSignIn(h, '4155550222');
  assert.equal((phoneAgain.json() as Json).user.id, id);

  const googleAgain = await googleSignIn(h, 'g-2', 'second@example.com', 'Second');
  assert.equal((googleAgain.json() as Json).user.id, id);

  const profile = await me(h, googleSession.token);
  assert.equal(profile.id, id);
  assert.equal(profile.phone, '+14155550222');
  assert.equal(profile.email, 'second@example.com');
});

test('a phone that belongs to another user is refused and nothing changes', async () => {
  const h = await harness();

  // Person A owns the number.
  const a = await phoneSignIn(h, '4155550333');
  assert.equal(a.statusCode, 200, a.body);
  const aSession = a.json() as Json;
  const aId = aSession.user.id;

  // Person B signs in with Google, then tries to add the same number.
  const b = await googleSignIn(h, 'g-3', 'third@example.com', 'Third');
  const bSession = b.json() as Json;
  const bId = bSession.user.id;
  assert.notEqual(aId, bId);

  h.advance(61);
  const clash = await phoneSignIn(h, '4155550333', bSession.token);
  assert.equal(clash.statusCode, 409, clash.body);
  const error = (clash.json() as { error: { code: string; message: string } }).error;
  assert.equal(error.code, 'phone_taken');
  assert.equal(error.message, 'This phone is already used by another Zen account.');

  // Nothing moved: A keeps the number, B still has no number.
  assert.equal((await me(h, aSession.token)).phone, '+14155550333');
  const bAfter = await me(h, bSession.token);
  assert.equal(bAfter.id, bId);
  assert.equal(bAfter.phone, undefined);
});

test('a Google account or an email that belongs to another user is refused', async () => {
  const h = await harness();

  // Person A signs in with Google.
  const a = await googleSignIn(h, 'g-4', 'fourth@example.com', 'Fourth');
  assert.equal(a.statusCode, 200, a.body);
  const aSession = a.json() as Json;

  // Person B signs in by phone.
  const b = await phoneSignIn(h, '4155550444');
  assert.equal(b.statusCode, 200, b.body);
  const bSession = b.json() as Json;
  assert.notEqual(bSession.user.id, aSession.user.id);

  // B tries the same Google account: refused, with the app's clear words.
  const clash = await googleSignIn(h, 'g-4', 'fourth@example.com', 'Fourth', bSession.token);
  assert.equal(clash.statusCode, 409, clash.body);
  const error = (clash.json() as { error: { code: string; message: string } }).error;
  assert.equal(error.code, 'google_taken');
  assert.equal(error.message, 'This Google account is already used by another Zen account.');

  // Neither user changed.
  const aAfter = (await h.app.inject({
    method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${aSession.token}` },
  })).json() as { user: Json['user'] };
  assert.equal(aAfter.user.id, aSession.user.id);
  assert.equal(aAfter.user.email, 'fourth@example.com');

  const bAfter = (await h.app.inject({
    method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${bSession.token}` },
  })).json() as { user: Json['user'] };
  assert.equal(bAfter.user.id, bSession.user.id);
  assert.equal(bAfter.user.email, undefined);
  assert.equal(bAfter.user.phone, '+14155550444');
});
