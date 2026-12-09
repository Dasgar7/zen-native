import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/app.js';
import { readEnv } from '../src/env.js';
import type { CodeSender, SendInput } from '../src/telegram.js';

class CapturingSender implements CodeSender {
  readonly kind = 'dev' as const;
  codes = new Map<string, string>();
  async sendCode(input: SendInput) {
    this.codes.set(input.phone, input.code);
    return {};
  }
}

async function harness() {
  const dir = await mkdtemp(join(tmpdir(), 'zen-auth-'));
  let clock = Date.UTC(2026, 0, 1, 12, 0, 0);
  const sender = new CapturingSender();
  const env = readEnv(
    { SESSION_SECRET: 'test-secret-please-change', DATA_DIR: dir, TELEGRAM_GATEWAY_MODE: 'dev' } as NodeJS.ProcessEnv,
    { dataDir: dir, sessionSecret: 'test-secret-please-change', telegramMode: 'dev', googleClientIds: [] },
  );
  const app = buildApp({ env, sender, now: () => clock, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  return {
    app,
    sender,
    advance: (seconds: number) => { clock += seconds * 1000; },
  };
}

const start = async (app: Awaited<ReturnType<typeof harness>>['app'], phone = '+14155550123') => {
  const res = await app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone: '4155550123' } });
  assert.equal(res.statusCode, 200, res.body);
  const json = res.json() as { requestId: string; expiresAt: string; devCode?: string; resendAfterSeconds: number };
  assert.equal(json.devCode?.length, 6);
  return { ...json, phone };
};

test('phone start sends a 6 digit code and verify signs the user in', async () => {
  const h = await harness();
  const started = await start(h.app);
  assert.equal(started.resendAfterSeconds, 60);

  const verified = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: started.requestId, code: started.devCode } });
  assert.equal(verified.statusCode, 200, verified.body);
  const session = verified.json() as { token: string; user: { id: string; phone: string } };
  assert.equal(session.user.phone, '+14155550123');
  assert.ok(session.token.split('.').length === 3);

  const me = await h.app.inject({ method: 'GET', url: '/auth/me', headers: { authorization: `Bearer ${session.token}` } });
  assert.equal(me.statusCode, 200, me.body);
  assert.equal((me.json() as { user: { phone: string } }).user.phone, '+14155550123');

  // The same phone signs in again as the same user.
  await h.advance(61);
  const again = await start(h.app);
  const second = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: again.requestId, code: again.devCode } });
  assert.equal((second.json() as { user: { id: string } }).user.id, session.user.id);
});

test('a wrong code is rejected and the code can still be used', async () => {
  const h = await harness();
  const started = await start(h.app);
  const wrong = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: started.requestId, code: '000000' } });
  assert.equal(wrong.statusCode, 400);
  assert.equal((wrong.json() as { error: { code: string } }).error.code, 'code_invalid');

  const good = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: started.requestId, code: started.devCode } });
  assert.equal(good.statusCode, 200, good.body);
});

test('five wrong codes close the request', async () => {
  const h = await harness();
  const started = await start(h.app);
  for (let i = 0; i < 5; i++) {
    await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: started.requestId, code: '000000' } });
  }
  const blocked = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: started.requestId, code: started.devCode } });
  assert.equal(blocked.statusCode, 429);
  assert.equal((blocked.json() as { error: { code: string } }).error.code, 'code_max_attempts');
});

test('a code expires after 5 minutes', async () => {
  const h = await harness();
  const started = await start(h.app);
  h.advance(301);
  const res = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: started.requestId, code: started.devCode } });
  assert.equal(res.statusCode, 410);
  assert.equal((res.json() as { error: { code: string } }).error.code, 'code_expired');
});

test('resend is rate limited per number, then allowed', async () => {
  const h = await harness();
  await start(h.app);
  const tooSoon = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone: '4155550123' } });
  assert.equal(tooSoon.statusCode, 429);
  const body = tooSoon.json() as { error: { code: string; retryAfterSeconds: number } };
  assert.equal(body.error.code, 'rate_limited');
  assert.ok(body.error.retryAfterSeconds > 0 && body.error.retryAfterSeconds <= 60);

  h.advance(61);
  const ok = await h.app.inject({ method: 'POST', url: '/auth/phone/start', payload: { countryCode: '1', phone: '4155550123' } });
  assert.equal(ok.statusCode, 200);
});

test('an unknown request id is a clean error, not a crash', async () => {
  const h = await harness();
  const res = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: 'req_missing', code: '123456' } });
  assert.equal(res.statusCode, 410);
  assert.equal((res.json() as { error: { code: string } }).error.code, 'code_not_found');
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

test('a new code replaces the previous one for the same number', async () => {
  const h = await harness();
  const first = await start(h.app);
  h.advance(61);
  const second = await start(h.app);
  const oldCode = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: first.requestId, code: first.devCode } });
  assert.equal(oldCode.statusCode, 410);
  const newCode = await h.app.inject({ method: 'POST', url: '/auth/phone/verify', payload: { requestId: second.requestId, code: second.devCode } });
  assert.equal(newCode.statusCode, 200);
});
