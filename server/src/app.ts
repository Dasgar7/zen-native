/** The auth API: Google, phone via our Telegram bot, and session tokens. */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Env } from './env.js';
import { PhoneCodeService, RateLimitedError } from './codes.js';
import { CodeDeliveryError, TelegramGatewaySender, type CodeSender } from './telegram.js';
import { BotHandler, shareNumberKeyboard, type BotApi, type BotLogger } from './bot.js';
import { InvalidPhoneError, normalizeE164, toE164 } from './phone.js';
import { UserStore, type UserRecord } from './store.js';
import { signSession, verifySession } from './token.js';
import { GoogleNotConfiguredError, InvalidGoogleTokenError, verifyGoogleIdToken, hasGoogleConfig } from './google.js';
import { ensureSupabaseUser } from './supabase.js';

export type BuildOptions = {
  env: Env;
  sender?: CodeSender;
  /** The bot transport. Tests pass a fake; production passes a real one when a token is set. */
  bot?: BotApi;
  /** Share the service with the polling loop in index.ts. */
  codes?: PhoneCodeService;
  store?: UserStore;
  now?: () => number;
  log?: BotLogger;
};

type PublicUser = {
  id: string;
  phone?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  provider: 'phone' | 'google';
};

const publicUser = (user: UserRecord, provider: 'phone' | 'google'): PublicUser => ({
  id: user.id,
  ...(user.phone ? { phone: user.phone } : {}),
  ...(user.email ? { email: user.email } : {}),
  ...(user.name ? { name: user.name } : {}),
  ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  provider,
});

class ApiError extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const bad = (code: string, message: string) => new ApiError(400, code, message);
const objectBody = (request: FastifyRequest): Record<string, unknown> => {
  const body = request.body;
  if (!body || typeof body !== 'object') throw bad('invalid_request', 'Send a JSON object.');
  return body as Record<string, unknown>;
};
const stringField = (body: Record<string, unknown>, name: string): string => {
  const value = body[name];
  if (typeof value !== 'string' || !value.trim()) throw bad('invalid_request', `"${name}" is required.`);
  return value.trim();
};

export function buildApp(options: BuildOptions): FastifyInstance {
  const { env } = options;
  const sender = options.sender ?? (env.telegramMode === 'gateway' && env.telegramGatewayToken
    ? new TelegramGatewaySender(env.telegramGatewayToken)
    : undefined);
  const store = options.store ?? new UserStore(env.dataDir);
  const codes = options.codes ?? new PhoneCodeService({
    mode: env.telegramMode,
    botUsername: env.telegramBotUsername,
    secret: env.sessionSecret,
    now: options.now,
    sender,
  });
  const app = Fastify({ logger: false, bodyLimit: 16 * 1024 });
  const log: BotLogger = options.log ?? {
    info: (m: string) => console.log(m),
    warn: (m: string) => console.warn(m),
    error: (m: string) => console.error(m),
  };
  const botHandler = options.bot ? new BotHandler(options.bot, codes, log) : undefined;

  app.addHook('onRequest', async (request, reply) => {
    if (!env.corsOrigins.length) return;
    const origin = request.headers.origin;
    if (origin && env.corsOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    }
    if (request.method === 'OPTIONS') return reply.status(204).send();
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({ error: { code: error.code, message: error.message, ...error.extra } });
    }
    if (error instanceof RateLimitedError) {
      return reply.status(429).send({ error: { code: 'rate_limited', message: error.message, retryAfterSeconds: Math.ceil(error.retryAfterSeconds) } });
    }
    if (error instanceof InvalidPhoneError) {
      return reply.status(400).send({ error: { code: 'invalid_phone', message: error.message } });
    }
    if (error instanceof CodeDeliveryError) {
      return reply.status(502).send({ error: { code: 'send_failed', message: error.message, providerError: error.providerError } });
    }
    if (error instanceof GoogleNotConfiguredError) {
      return reply.status(501).send({ error: { code: 'google_not_configured', message: error.message } });
    }
    if (error instanceof InvalidGoogleTokenError) {
      return reply.status(401).send({ error: { code: 'invalid_google_token', message: error.message } });
    }
    log.error(`Unhandled auth error: ${error instanceof Error ? error.message : String(error)}`);
    return reply.status(500).send({ error: { code: 'server_error', message: 'Something went wrong. Please try again.' } });
  });

  const withSession = async (reply: FastifyReply, user: UserRecord, provider: 'phone' | 'google') => {
    const { token, expiresAt } = await signSession(env, user);
    return reply.send({ token, tokenType: 'Bearer', expiresAt, user: publicUser(user, provider) });
  };

  const resolvePhoneUser = async (phone: string): Promise<UserRecord> => {
    const existing = await store.byPhone(phone);
    if (existing) return store.touch(existing);
    const supabaseId = await ensureSupabaseUser(env, { phone }, log.warn);
    return store.create({ id: supabaseId ?? undefined, providers: ['phone'], phone });
  };

  const resolveGoogleUser = async (identity: { sub: string; email?: string; name?: string; picture?: string }): Promise<UserRecord> => {
    const existing = (await store.byGoogleSub(identity.sub)) || (identity.email ? await store.byEmail(identity.email) : undefined);
    if (existing) {
      return store.touch(await store.update(existing.id, {
        googleSub: existing.googleSub || identity.sub,
        email: existing.email || identity.email,
        name: existing.name || identity.name,
        avatarUrl: existing.avatarUrl || identity.picture,
        providers: existing.providers.includes('google') ? existing.providers : [...existing.providers, 'google'],
      }) || existing);
    }
    const supabaseId = await ensureSupabaseUser(env, { email: identity.email }, log.warn);
    return store.create({
      id: supabaseId ?? undefined,
      providers: ['google'],
      googleSub: identity.sub,
      email: identity.email,
      name: identity.name,
      avatarUrl: identity.picture,
    });
  };

  const bearer = async (request: FastifyRequest) => {
    const header = request.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new ApiError(401, 'unauthorized', 'Sign in first.');
    const claims = await verifySession(env, token);
    if (!claims) throw new ApiError(401, 'invalid_session', 'Your session expired. Sign in again.');
    return claims;
  };

  /** Test and local helper: feed one bot update through the real handler. */
  app.post('/bot/update', async (request, reply) => {
    if (!botHandler) throw new ApiError(503, 'bot_disabled', 'The bot is not running.');
    // Telegram echoes the secret we gave setWebhook. Without a secret we accept as before.
    if (env.telegramWebhookSecret) {
      const header = request.headers['x-telegram-bot-api-secret-token'];
      const given = Array.isArray(header) ? header[0] : header;
      if (given !== env.telegramWebhookSecret) {
        throw new ApiError(401, 'unauthorized', 'Bad Telegram webhook secret.');
      }
    }
    const body = objectBody(request);
    await botHandler.handle(body as never);
    return reply.send({ ok: true });
  });

  app.get('/health', async () => ({
    ok: true,
    telegramMode: env.telegramMode,
    botUsername: env.telegramBotUsername,
    keypad: shareNumberKeyboard().keyboard.length,
    googleConfigured: hasGoogleConfig(env.googleClientIds),
    supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseServiceRoleKey && env.supabaseJwtSecret),
  }));

  app.post('/auth/phone/start', async (request, reply) => {
    const body = objectBody(request);
    const countryCode = typeof body.countryCode === 'string' ? body.countryCode : '';
    const rawNumber = typeof body.phone === 'string' ? body.phone : stringField(body, 'phone');
    const phone = rawNumber.startsWith('+') && !countryCode ? normalizeE164(rawNumber) : toE164(countryCode, rawNumber);
    const result = await codes.start(phone);
    log.info(`Started a phone sign in for ${result.phone} (${env.telegramMode}).`);
    return reply.send(result);
  });

  app.get('/auth/phone/status/:token', async (request, reply) => {
    const { token } = request.params as { token: string };
    return reply.send({ status: codes.status(token) });
  });

  app.post('/auth/phone/verify', async (request, reply) => {
    const body = objectBody(request);
    // The app sends the number; the old request id still works.
    const subject = typeof body.phone === 'string' && body.phone.trim()
      ? normalizeE164(body.phone)
      : stringField(body, 'requestId');
    const code = stringField(body, 'code');
    if (!/^\d{4,8}$/.test(code)) throw bad('code_invalid', 'Enter the 6-digit code.');

    const result = codes.verify(subject, code);
    switch (result.status) {
      case 'ok': {
        if (!result.phone) throw bad('code_not_found', 'That code is no longer valid. Send a new one.');
        const user = await resolvePhoneUser(result.phone);
        return withSession(reply, user, 'phone');
      }
      case 'invalid':
        throw bad('code_invalid', 'That code is not correct. Check it and try again.');
      case 'expired':
        throw new ApiError(410, 'code_expired', 'That code expired. Send a new one.');
      case 'max_attempts':
        throw new ApiError(429, 'code_max_attempts', 'Too many tries. Send a new code.');
      case 'not_found':
        throw new ApiError(410, 'code_not_found', 'That code is no longer valid. Send a new one.');
    }
  });

  app.post('/auth/google', async (request, reply) => {
    const body = objectBody(request);
    const idToken = stringField(body, 'idToken');
    const identity = await verifyGoogleIdToken(idToken, env.googleClientIds);
    const user = await resolveGoogleUser(identity);
    return withSession(reply, user, 'google');
  });

  app.get('/auth/me', async (request, reply) => {
    const claims = await bearer(request);
    const user = await store.get(claims.sub);
    if (!user) throw new ApiError(401, 'unknown_user', 'This account no longer exists.');
    const provider = claims.providers?.includes('google') ? 'google' : 'phone';
    return reply.send({ user: publicUser(user, provider) });
  });

  return app;
}
