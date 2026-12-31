/** The auth API: Google, phone via our Telegram bot, and session tokens. */
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { Env } from './env.js';
import { PhoneCodeService, RateLimitedError } from './codes.js';
import { CodeDeliveryError, TelegramGatewaySender, type CodeSender } from './telegram.js';
import { BotHandler, shareNumberKeyboard, type BotApi, type BotLogger, type BotProfileApi } from './bot.js';
import { InvalidPhoneError, normalizeE164, toE164 } from './phone.js';
import { UserStore, type UserRecord } from './store.js';
import { signSession, verifySession } from './token.js';
import { GoogleNotConfiguredError, InvalidGoogleTokenError, verifyGoogleIdToken, hasGoogleConfig, type GoogleIdentity } from './google.js';
import { ensureSupabaseUser } from './supabase.js';
import { BadImageError, decodeImage, readAvatar, writeAvatar } from './avatar.js';
import { CONNECTORS, ConnectorStore, connectorById } from './connectors.js';
import { authorizeUrl, exchangeCode, pkcePair, providerConfig, signState, verifyState } from './oauth.js';
import { buildContents, type ChatMessageInput, type ChatMode } from './chat.js';
import { answerWithSearch, lastUserQuestion } from './search.js';
import { ChatStore, ChatStoreError, isChatId } from './chats.js';
import { MemoryStore, MemoryError } from './memorystore.js';
import { memoryFromCorrection, memoryFromFeedback, memoryGuidance, memoryLine } from './memory.js';
import { ADMIN_REQUIRED, AdminCommandService, parseAdminCommand } from './adminCommands.js';

export type BuildOptions = {
  env: Env;
  sender?: CodeSender;
  /** The bot transport. Tests pass a fake; production passes a real one when a token is set. */
  bot?: BotApi;
  /** Share the service with the polling loop in index.ts. */
  codes?: PhoneCodeService;
  store?: UserStore;
  connectors?: ConnectorStore;
  /** Chats and messages in Supabase. Tests pass a fake; production uses the env values. */
  chats?: ChatStore;
  /** Per-account memories in Supabase. Tests pass a fake; production uses the env values. */
  memory?: MemoryStore;
  /** Lets the webhook path ask for a name and a photo too. */
  profile?: BotProfileApi;
  now?: () => number;
  log?: BotLogger;
  /** The Gemini call. Tests pass a fake; production uses the global fetch. */
  geminiFetch?: typeof fetch;
  /** Google ID token check. Tests pass a fake; production verifies against Google. */
  verifyGoogle?: (idToken: string, clientIds: string[]) => Promise<GoogleIdentity>;
  /** Supabase REST and Auth Admin calls for Genex admin chat commands. */
  adminFetch?: typeof fetch;
  /** Shared admin command service. Tests may pass one with a fake clock. */
  adminCommands?: AdminCommandService;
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
const conflict = (code: string, message: string) => new ApiError(409, code, message);

/** The exact words the app shows when a number or an email belongs to someone else. */
const PHONE_TAKEN = 'This phone is already used by another Zen account.';
const EMAIL_TAKEN = 'This email is already used by another Zen account.';
const GOOGLE_TAKEN = 'This Google account is already used by another Zen account.';

/** A tiny page shown in the browser when an OAuth flow returns. */
const htmlPage = (message: string) => {
  const safe = message.replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[ch] as string));
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Zen</title></head><body style="margin:0;background:#0B0B0B;color:#F4F4F5;font-family:-apple-system,system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;text-align:center;padding:32px"><p style="font-size:18px;line-height:1.5;max-width:340px">${safe}</p></body></html>`;
};

/** Public base URL: the configured one, or the host this request came in on. */
const baseUrl = (request: FastifyRequest, env: Env) => {
  const host = request.headers.host;
  const forwarded = request.headers['x-forwarded-proto'];
  const proto = (Array.isArray(forwarded) ? forwarded[0] : forwarded) || request.protocol || 'https';
  const fromRequest = host ? `${proto}://${host}` : env.publicBaseUrl;
  const configured = env.publicBaseUrl && !/localhost|127\.0\.0\.1/.test(env.publicBaseUrl);
  return (configured ? env.publicBaseUrl : fromRequest).replace(/\/+$/, '');
};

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
  const connectors = options.connectors ?? new ConnectorStore(env.dataDir);
  const chats = options.chats ?? new ChatStore(
    env.supabaseUrl && env.supabaseServiceRoleKey ? { url: env.supabaseUrl, serviceRoleKey: env.supabaseServiceRoleKey } : null,
    (message: string) => log.warn(message),
  );
  const memory = options.memory ?? new MemoryStore(
    env.supabaseUrl && env.supabaseServiceRoleKey ? { url: env.supabaseUrl, serviceRoleKey: env.supabaseServiceRoleKey } : null,
    (message: string) => log.warn(message),
  );
  const adminCommands = options.adminCommands ?? new AdminCommandService(
    env,
    { warn: (message: string) => log.warn(message) },
    options.adminFetch ?? fetch,
    options.now ?? (() => Date.now()),
  );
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
  const botHandler = options.bot ? new BotHandler(options.bot, codes, log, options.profile) : undefined;

  app.addHook('onRequest', async (request, reply) => {
    if (!env.corsOrigins.length) return;
    const origin = request.headers.origin;
    if (origin && env.corsOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    }
    if (request.method === 'OPTIONS') return reply.status(204).send();
  });

  // An empty body with a JSON content type (for example DELETE sent with headers) is not an error.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body : String(body ?? '');
    if (!text.trim()) return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      const err = new Error('Invalid JSON body.') as Error & { statusCode?: number };
      err.statusCode = 400;
      done(err, undefined);
    }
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
    if (error instanceof ChatStoreError) {
      if (error.status === 404) return reply.status(404).send({ error: { code: 'not_found', message: 'Chat not found.' } });
      if (error.status !== 503) log.warn(`Chat storage error: ${error.message}`);
      const unavailable = error.status === 503 || error.status === 502 || error.status === 500 || error.status === 429;
      return reply.status(unavailable ? 503 : error.status).send({
        error: { code: unavailable ? 'chat_store_unavailable' : 'invalid_request', message: unavailable ? 'Chat history is not available right now.' : error.message },
      });
    }
    if (error instanceof MemoryError) {
      if (error.status === 404) return reply.status(404).send({ error: { code: 'not_found', message: 'Memory not found.' } });
      log.warn(`Memory storage error: ${error.message}`);
      return reply.status(503).send({ error: { code: 'memory_unavailable', message: 'Memory is not available right now.' } });
    }
    // Fastify's own client errors (for example an empty body with a JSON type) keep their 4xx status.
    const fastifyStatus = (error as { statusCode?: number }).statusCode;
    if (typeof fastifyStatus === 'number' && fastifyStatus >= 400 && fastifyStatus < 500) {
      return reply.status(fastifyStatus).send({ error: { code: 'invalid_request', message: fastifyStatus === 400 ? 'Send a valid JSON body.' : (error instanceof Error ? error.message : 'Bad request.') } });
    }
    log.error(`Unhandled auth error: ${error instanceof Error ? error.message : String(error)}`);
    return reply.status(500).send({ error: { code: 'server_error', message: 'Something went wrong. Please try again.' } });
  });

  /** Keep the users table in step with the account record. A failure never blocks sign in. */
  const syncUserRecord = async (user: UserRecord, provider?: 'phone' | 'google'): Promise<void> => {
    if (!chats.configured) return;
    try {
      await chats.ensureUser({
        id: user.id,
        phone: user.phone,
        email: user.email,
        name: user.name,
        avatarUrl: user.avatarUrl,
        avatarData: user.avatarData,
        providers: user.providers,
        ...(provider ? { provider } : {}),
      });
    } catch (err) {
      log.warn(`Supabase user sync failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const actorOf = (user: UserRecord, email?: string) => ({
    id: user.id,
    email: user.email || email,
    name: user.name,
  });

  const assertNotBlocked = async (user: UserRecord, email?: string) => {
    if (await adminCommands.isBlocked(actorOf(user, email))) {
      throw new ApiError(403, 'account_blocked', 'Account is blocked');
    }
  };

  const withSession = async (reply: FastifyReply, user: UserRecord, provider: 'phone' | 'google') => {
    await assertNotBlocked(user);
    const { token, expiresAt } = await signSession(env, user);
    return reply.send({ token, tokenType: 'Bearer', expiresAt, user: publicUser(user, provider) });
  };

  /** A valid session, when the request has one. A bad token is simply no session. */
  const optionalUser = async (request: FastifyRequest): Promise<UserRecord | undefined> => {
    const header = request.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return undefined;
    const claims = await verifySession(env, token);
    if (!claims) return undefined;
    return store.get(claims.sub);
  };

  /**
   * The phone is the key. A signed in user keeps their id, so the chats stay
   * in one place. A number that already belongs to another user is refused.
   */
  const resolvePhoneUser = async (phone: string, link?: UserRecord): Promise<UserRecord> => {
    if (link) {
      if (link.phone && link.phone !== phone) {
        throw conflict('phone_taken', 'This account already has another phone number.');
      }
      const owner = await store.byPhone(phone);
      if (owner && owner.id !== link.id) throw conflict('phone_taken', PHONE_TAKEN);
      const updated = await store.update(link.id, {
        phone,
        providers: link.providers.includes('phone') ? link.providers : [...link.providers, 'phone'],
      });
      return store.touch(updated || link);
    }
    const existing = await store.byPhone(phone);
    if (existing) return store.touch(existing);
    const supabaseId = await ensureSupabaseUser(env, { phone }, log.warn);
    return store.create({ id: supabaseId ?? undefined, providers: ['phone'], phone });
  };

  /**
   * The Google subject is the key, with the verified email as a second key for a
   * phone account that already gave that email. Names are never used to match.
   * Linking keeps the user id, so the chats do not split. Nothing that already
   * belongs to another user is moved.
   */
  const resolveGoogleUser = async (identity: GoogleIdentity, link?: UserRecord): Promise<UserRecord> => {
    const email = identity.email?.trim().toLowerCase();
    const bySub = await store.byGoogleSub(identity.sub);
    const byEmail = email ? await store.byEmail(email) : undefined;

    if (link) {
      if (bySub && bySub.id !== link.id) throw conflict('google_taken', GOOGLE_TAKEN);
      if (byEmail && byEmail.id !== link.id) throw conflict('email_taken', EMAIL_TAKEN);
      if (link.googleSub && link.googleSub !== identity.sub) {
        throw conflict('google_taken', 'This account is already linked to another Google account.');
      }
      if (link.email && email && link.email.toLowerCase() !== email) {
        throw conflict('email_taken', 'This account already has another email.');
      }
      const updated = await store.update(link.id, {
        googleSub: link.googleSub || identity.sub,
        email: link.email || identity.email,
        name: link.name || identity.name,
        avatarUrl: link.avatarUrl || identity.picture,
        providers: link.providers.includes('google') ? link.providers : [...link.providers, 'google'],
      });
      return store.touch(updated || link);
    }

    const existing = bySub || byEmail;
    if (existing) {
      // Another Google account already owns this user: do not take it over.
      if (existing.googleSub && existing.googleSub !== identity.sub) throw conflict('google_taken', GOOGLE_TAKEN);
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

  const verifyGoogle = options.verifyGoogle ?? verifyGoogleIdToken;

  const bearer = async (request: FastifyRequest) => {
    const header = request.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) throw new ApiError(401, 'unauthorized', 'Sign in first.');
    const claims = await verifySession(env, token);
    if (!claims) throw new ApiError(401, 'invalid_session', 'Your session expired. Sign in again.');
    return claims;
  };

  /**
   * The free server keeps accounts in a file that a restart wipes, so a valid
   * session could outlive its account. Rebuild the account from the token.
   */
  const restoreUser = async (claims: NonNullable<Awaited<ReturnType<typeof verifySession>>>) => {
    const existing = await store.get(claims.sub);
    if (existing) return existing;
    const meta = ((claims as unknown as { user_metadata?: { full_name?: string; avatar_url?: string } }).user_metadata) || {};
    const providers = (claims.providers && claims.providers.length ? claims.providers : ['phone']) as Array<'phone' | 'google'>;
    return store.create({
      id: claims.sub,
      providers,
      ...(claims.phone ? { phone: claims.phone } : {}),
      ...(claims.email ? { email: claims.email } : {}),
      ...(meta.full_name ? { name: meta.full_name } : {}),
      ...(meta.avatar_url ? { avatarUrl: meta.avatar_url } : {}),
    });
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
    supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseServiceRoleKey),
    chatConfigured: Boolean(env.geminiApiKey),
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
        // A signed in user adds this number to the account they already have.
        const link = await optionalUser(request);
        const user = await resolvePhoneUser(result.phone, link);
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
    const identity = await verifyGoogle(idToken, env.googleClientIds);
    // A signed in phone user links this Google account to the same user id.
    const link = await optionalUser(request);
    const user = await resolveGoogleUser(identity, link);
    return withSession(reply, user, 'google');
  });

  app.get('/auth/me', async (request, reply) => {
    const claims = await bearer(request);
    const healed = await restoreUser(claims);
    const user = healed;
    await assertNotBlocked(user, claims.email);
    const provider = claims.providers?.includes('google') ? 'google' : 'phone';
    await syncUserRecord(user, provider);
    return reply.send({ user: publicUser(user, provider) });
  });

  // Save a new name, a new photo, or both. A missing field keeps the old value.
  app.patch('/auth/me', { bodyLimit: 3 * 1024 * 1024 }, async (request, reply) => {
    const claims = await bearer(request);
    const user = await restoreUser(claims);
    await assertNotBlocked(user, claims.email);
    request.log.info({ event: 'chat_user', id: user.id, providers: user.providers });
    const body = objectBody(request);
    const patch: Partial<UserRecord> = {};
    if (typeof body.name === 'string') {
      const name = body.name.trim().slice(0, 60);
      if (!name) throw bad('invalid_name', 'Send a name.');
      patch.name = name;
    }
    if (typeof body.photo === 'string' && body.photo.trim()) {
      let bytes: Buffer;
      try {
        bytes = decodeImage(body.photo);
      } catch (err) {
        throw bad('invalid_photo', err instanceof BadImageError ? err.message : 'The photo is not valid image data.');
      }
      await writeAvatar(env.dataDir, user.id, bytes);
      patch.avatarUrl = `${baseUrl(request, env)}/auth/avatar/${user.id}?v=${Date.now()}`;
      // Keep a copy inside the account record too, so the photo comes back
      // with the profile even when the avatar file is gone.
      patch.avatarData = bytes.toString('base64');
    }
    if (!Object.keys(patch).length) throw bad('nothing_to_change', 'Send a name or a photo.');
    const updated = (await store.update(user.id, patch)) ?? user;
    const provider = claims.providers?.includes('google') ? 'google' : 'phone';
    await syncUserRecord(updated, provider);
    return reply.send({ user: publicUser(updated, provider) });
  });

  app.get('/auth/avatar/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    let bytes = await readAvatar(env.dataDir, id);
    if (!bytes) {
      // The file may be gone after a restart; the account record keeps a copy.
      const user = await store.get(id);
      if (user?.avatarData) bytes = Buffer.from(user.avatarData, 'base64');
    }
    if (!bytes) return reply.status(404).send({ error: { code: 'not_found', message: 'No photo for this account.' } });
    reply.header('Cache-Control', 'public, max-age=300');
    return reply.type('image/jpeg').send(bytes);
  });

  // ---- Chat ----
  // The app posts its message and reads one SSE stream of text deltas.
  app.post('/api/chat', { bodyLimit: 18 * 1024 * 1024 }, async (request, reply) => {
    // The app shows the plain "error" string, so these answers skip the shared
    // error handler and send a flat message.
    const header = request.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) {
      request.log.warn({ event: 'chat_no_token' });
      return reply.status(401).send({ error: 'Sign in first.' });
    }
    const claims = await verifySession(env, token);
    if (!claims) {
      request.log.warn({ event: 'chat_bad_session', tokenLength: token.length, tokenHead: token.slice(0, 12) });
      return reply.status(401).send({ error: 'Your session expired. Sign in again.' });
    }
    const user = await restoreUser(claims);
    request.log.info({ event: 'chat_user', id: user.id, providers: user.providers });
    if (await adminCommands.isBlocked(actorOf(user, claims.email))) {
      return reply.status(403).send({ error: 'Account is blocked' });
    }

    const body = request.body;
    if (!body || typeof body !== 'object') return reply.status(400).send({ error: 'Send a JSON object.' });
    const input = body as Record<string, unknown>;
    const messages = Array.isArray(input.messages) ? (input.messages as ChatMessageInput[]) : [];
    const contents = buildContents(messages);
    if (!contents.length) return reply.status(400).send({ error: 'Send a message first.' });
    const mode: ChatMode = input.mode === 'think' ? 'think' : input.mode === 'build' ? 'build' : 'instant';
    const threadId = typeof input.threadId === 'string' ? input.threadId.slice(0, 200) : '';
    const chatId = typeof input.chatId === 'string' && isChatId(input.chatId) ? input.chatId : undefined;
    const userText = typeof input.userMessage === 'string' && input.userMessage.trim() ? input.userMessage.trim() : lastUserQuestion(messages);
    const userMessageId = typeof input.userMessageId === 'string' && input.userMessageId.trim() ? input.userMessageId.trim().slice(0, 80) : undefined;
    const assistantMessageId = typeof input.assistantMessageId === 'string' && input.assistantMessageId.trim() ? input.assistantMessageId.trim().slice(0, 80) : undefined;
    const startedAt = Date.now();
    if (chatId && chats.configured) {
      // The users row must exist before a chat can point at it.
      await syncUserRecord(user, claims.providers?.includes('google') ? 'google' : 'phone');
    }

    const parsedAdmin = parseAdminCommand(userText);
    const actor = actorOf(user, claims.email);
    let handleAdmin = parsedAdmin.explicit;
    if (!handleAdmin && parsedAdmin.command) {
      handleAdmin = (await adminCommands.lookupAccess(actor)).admin;
    }
    if (handleAdmin) {
      reply.hijack();
      const raw = reply.raw;
      const origin = request.headers.origin;
      raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...(origin && env.corsOrigins.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
      });
      const write = (chunk: string) => {
        if (raw.destroyed || raw.writableEnded) return;
        try { raw.write(chunk); } catch { /* the app left; the answer is saved */ }
      };
      let answer = '';
      const send = (event: Record<string, unknown>) => {
        if (event.type === 'text-delta' && typeof event.delta === 'string') answer += event.delta;
        write(`data: ${JSON.stringify(event)}\n\n`);
      };
      const finish = () => {
        write('data: [DONE]\n\n');
        try { if (!raw.destroyed && !raw.writableEnded) raw.end(); } catch { /* the app left; the answer is saved */ }
      };
      const userSave: Promise<boolean> = chatId && chats.configured && userText.trim()
        ? chats.appendMessage(user.id, chatId, { id: userMessageId, role: 'user', content: userText, meta: { mode } }).then(() => true, err => {
          log.warn(`Chat user message save failed: ${err instanceof Error ? err.message : String(err)}`);
          return false;
        })
        : Promise.resolve(false);
      try {
        let text = ADMIN_REQUIRED;
        if (parsedAdmin.explicit && !(await adminCommands.lookupAccess(actor)).admin) {
          text = ADMIN_REQUIRED;
        } else if (parsedAdmin.command) {
          text = await adminCommands.run(actor, parsedAdmin.command);
        } else {
          text = ADMIN_REQUIRED;
        }
        send({ type: 'text-delta', delta: text });
      } catch (err) {
        log.warn(`Admin chat command failed: ${err instanceof Error ? err.message : String(err)}`);
        send({ type: 'text-delta', delta: 'Zen could not run that admin command. Please try again.' });
      }
      if (chatId) {
        let saved = false;
        try {
          const userSaved = await userSave;
          let assistantSaved = false;
          if (userSaved && answer.trim()) {
            try {
              await chats.appendMessage(user.id, chatId, { id: assistantMessageId, role: 'assistant', content: answer.trim(), meta: { admin: true } });
              assistantSaved = true;
            } catch (err) {
              log.warn(`Chat answer save failed: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
          saved = userSaved && assistantSaved;
        } catch (err) {
          log.warn(`Chat save failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        if (!raw.writableEnded) send({ type: 'saved', chatId, saved });
      }
      if (!raw.writableEnded) finish();
      return;
    }

    if (!env.geminiApiKey) return reply.status(503).send({ error: 'Chat is not configured yet.' });

    // From here we own the socket: headers first, then one event per delta.
    reply.hijack();
    const raw = reply.raw;
    const origin = request.headers.origin;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...(origin && env.corsOrigins.includes(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
    });

    // The answer keeps going when the phone leaves the app or loses the socket.
    // It is saved to the chat, so the app picks it up when it comes back.
    const controller = new AbortController();

    // Everything the process card needs is kept here and saved with the answer.
    const captured: { thoughts: string[]; memoryUpdates: string[]; found?: unknown; sources?: unknown; readCount?: number; searchNote?: string; html?: unknown; artifacts?: unknown[] } = { thoughts: [], memoryUpdates: [] };
    let answer = '';
    let firstTextAt = 0;
    const write = (chunk: string) => {
      if (raw.destroyed || raw.writableEnded) return;
      try { raw.write(chunk); } catch { /* the app left; the answer is saved */ }
    };
    const send = (event: Record<string, unknown>) => {
      switch (event.type) {
        case 'text-delta':
          if (typeof event.delta === 'string') {
            if (!firstTextAt && event.delta) firstTextAt = Date.now();
            answer += event.delta;
          }
          break;
        case 'thought': if (typeof event.text === 'string' && captured.thoughts.length < 12) captured.thoughts.push(event.text); break;
        case 'memory': if (typeof event.line === 'string' && captured.memoryUpdates.length < 6) captured.memoryUpdates.push(event.line); break;
        case 'found': if (Array.isArray(event.items)) captured.found = event.items; break;
        case 'read': if (typeof event.count === 'number') captured.readCount = event.count; break;
        case 'sources': if (Array.isArray(event.items)) captured.sources = event.items; break;
        case 'file': if (typeof event.content === 'string') captured.html = { name: event.name, title: event.title, content: event.content }; break;
        case 'artifact': if (typeof event.name === 'string') (captured.artifacts ||= []).push({ name: event.name, mime: event.mime, ...(typeof event.content === 'string' ? { content: event.content } : {}), ...(typeof event.data === 'string' ? { data: event.data } : {}) }); break;
        case 'status': if (typeof event.text === 'string') captured.searchNote = event.text; break;
      }
      write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const finish = () => {
      clearInterval(beat);
      write('data: [DONE]\n\n');
      try { if (!raw.destroyed && !raw.writableEnded) raw.end(); } catch { /* the app left; the answer is saved */ }
    };
    // A slow model can think for a minute before the first word. A comment line
    // every 10 seconds keeps the phone from giving up while it waits.
    const beat = setInterval(() => write(': keepalive\n\n'), 10000);
    raw.on('close', () => {
      clearInterval(beat);
      // The phone left: stop the model, or its slow answer blocks the next one.
      if (!raw.writableEnded) controller.abort();
    });
    // ---- Memory: learn from a clear correction in this message, then load the account's memory ----
    let memoryContext = '';
    const provider = claims.providers?.includes('google') ? 'google' as const : 'phone' as const;
    if (memory.configured) {
      const lastText = (lastUserQuestion(messages) || userText).trim();
      const learned = memoryFromCorrection(lastText);
      if (learned) {
        try {
          await syncUserRecord(user, provider);
          await memory.remember(user.id, learned);
          send({ type: 'memory', topic: learned.topic, line: memoryLine(learned.topic), text: learned.text });
        } catch (err) {
          log.warn(`Memory save failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      try {
        const rows = await memory.list(user.id);
        if (rows.length) {
          memoryContext = memoryGuidance(rows);
          send({ type: 'memory-loaded', count: rows.length, topics: [...new Set(rows.map(row => row.topic))] });
        }
      } catch (err) {
        log.warn(`Memory load failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    // The user turn is written while the model works.
    const userSave: Promise<boolean> = chatId && chats.configured && userText.trim()
      ? chats.appendMessage(user.id, chatId, { id: userMessageId, role: 'user', content: userText, meta: { mode } }).then(() => true, err => {
        log.warn(`Chat user message save failed: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      })
      : Promise.resolve(false);

    try {
      // Search first for questions that need facts, then answer from the results.
      await answerWithSearch({
        apiKey: env.geminiApiKey,
        mode,
        name: user.name,
        contents,
        question: lastUserQuestion(messages),
        memory: memoryContext,
        signal: controller.signal,
        fetchImpl: options.geminiFetch,
        send,
      });
    } catch (err) {
      // The key and the raw Google error stay in this log line only.
      log.warn(`Chat ${threadId || '-'} failed: ${err instanceof Error ? err.message : String(err)}`);
      if (!raw.writableEnded) send({ type: 'error', errorText: 'Zen could not answer. Please try again.' });
    }
    // Save the exchange. A storage failure never changes the answer the user got.
    if (chatId) {
      let saved = false;
      try {
        const userSaved = await userSave;
        let assistantSaved = false;
        if (userSaved && answer.trim()) {
          const meta: Record<string, unknown> = {
            thoughtSeconds: Math.max(1, Math.round(((firstTextAt || Date.now()) - startedAt) / 1000)),
          };
          if (captured.thoughts.length) meta.thoughts = captured.thoughts;
          if (captured.found) meta.found = captured.found;
          if (captured.sources) meta.sources = captured.sources;
          if (captured.readCount !== undefined) meta.readCount = captured.readCount;
          if (captured.searchNote) meta.searchNote = captured.searchNote;
          if (captured.html) meta.html = captured.html;
          if (captured.artifacts?.length) meta.artifacts = captured.artifacts;
          if (captured.memoryUpdates.length) meta.memoryUpdates = captured.memoryUpdates;
          try {
            await chats.appendMessage(user.id, chatId, { id: assistantMessageId, role: 'assistant', content: answer.trim(), meta });
            assistantSaved = true;
          } catch (err) {
            log.warn(`Chat answer save failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        saved = userSaved && assistantSaved;
      } catch (err) {
        log.warn(`Chat save failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!raw.writableEnded) send({ type: 'saved', chatId, saved });
    }
    if (!raw.writableEnded) finish();
  });

  // ---- Chats (saved history, one account per row) ----
  const withChatUser = async (request: FastifyRequest): Promise<UserRecord> => {
    const claims = await bearer(request);
    const user = await restoreUser(claims);
    if (!chats.configured) throw new ChatStoreError(503, 'Chat storage is not configured.');
    await syncUserRecord(user, claims.providers?.includes('google') ? 'google' : 'phone');
    return user;
  };

  app.get('/chats', async (request, reply) => {
    const user = await withChatUser(request);
    return reply.send({ chats: await chats.listChats(user.id) });
  });

  app.post('/chats', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const user = await withChatUser(request);
    const body = request.body && typeof request.body === 'object' ? (request.body as Record<string, unknown>) : {};
    const title = typeof body.title === 'string' ? body.title : undefined;
    const chat = await chats.createChat(user.id, { title });
    return reply.status(201).send({ chat });
  });

  app.get('/chats/:id', async (request, reply) => {
    const user = await withChatUser(request);
    const { id } = request.params as { id: string };
    const chat = await chats.getChat(user.id, id);
    const messages = await chats.listMessages(user.id, chat.id);
    return reply.send({ chat, messages });
  });

  app.patch('/chats/:id', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const user = await withChatUser(request);
    const { id } = request.params as { id: string };
    const body = objectBody(request);
    const patch: { title?: string; archived?: boolean } = {};
    if (typeof body.title === 'string') {
      const title = body.title.trim().slice(0, 80);
      if (!title) throw bad('invalid_title', 'Send a chat title.');
      patch.title = title;
    }
    if (typeof body.archived === 'boolean') patch.archived = body.archived;
    if (!Object.keys(patch).length) throw bad('nothing_to_change', 'Send a title or an archived flag.');
    return reply.send({ chat: await chats.renameChat(user.id, id, patch) });
  });

  app.delete('/chats/:id', async (request, reply) => {
    const user = await withChatUser(request);
    const { id } = request.params as { id: string };
    const chat = await chats.getChat(user.id, id);
    await chats.deleteChat(user.id, chat.id);
    return reply.send({ ok: true });
  });

  app.post('/chats/:id/messages', { bodyLimit: 1024 * 1024 }, async (request, reply) => {
    const user = await withChatUser(request);
    const { id } = request.params as { id: string };
    const body = objectBody(request);
    const role = body.role === 'assistant' ? 'assistant' : body.role === 'user' ? 'user' : null;
    if (!role) throw bad('invalid_role', '"role" must be "user" or "assistant".');
    if (typeof body.content !== 'string') throw bad('invalid_content', '"content" is required.');
    if (body.content.length > 200_000) throw bad('content_too_long', 'That message is too long.');
    const meta = body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta) ? (body.meta as Record<string, unknown>) : {};
    const messageId = typeof body.id === 'string' && body.id.trim() ? body.id.trim().slice(0, 80) : undefined;
    const createdAt = typeof body.createdAt === 'string' && !Number.isNaN(Date.parse(body.createdAt)) ? body.createdAt : undefined;
    const saved = await chats.appendMessage(user.id, id, { id: messageId, role, content: body.content, meta, createdAt });
    const chat = await chats.findChat(user.id, id);
    return reply.status(201).send({ message: saved.message, chat });
  });

  // ---- Memory (per-account preferences learned from reactions and corrections) ----
  const withMemoryUser = async (request: FastifyRequest): Promise<{ user: UserRecord; provider: 'phone' | 'google' }> => {
    const claims = await bearer(request);
    const user = await restoreUser(claims);
    const provider = claims.providers?.includes('google') ? 'google' as const : 'phone' as const;
    await syncUserRecord(user, provider);
    return { user, provider };
  };

  app.get('/memory', async (request, reply) => {
    const { user } = await withMemoryUser(request);
    if (!memory.configured) throw new ApiError(503, 'memory_unavailable', 'Memory is not available right now.');
    const memories = await memory.list(user.id, 50).catch(err => {
      log.warn(`Memory list failed: ${err instanceof Error ? err.message : String(err)}`);
      throw new ApiError(503, 'memory_unavailable', 'Memory is not available right now.');
    });
    return reply.send({ memories, guidance: memoryGuidance(memories) });
  });

  // A like or dislike with the optional feedback text. One clear preference becomes one memory.
  app.post('/memory/feedback', { bodyLimit: 64 * 1024 }, async (request, reply) => {
    const { user } = await withMemoryUser(request);
    const body = objectBody(request);
    const verdict = body.verdict === 'like' || body.verdict === 'dislike' ? body.verdict : null;
    const kind = body.kind === 'feedback' ? 'feedback' : undefined;
    if (!verdict && !kind) throw bad('invalid_verdict', '"verdict" must be "like" or "dislike".');
    const feedback = typeof body.feedback === 'string' ? body.feedback.slice(0, 600) : '';
    const draft = memoryFromFeedback({ verdict: verdict || 'dislike', feedback, ...(kind ? { kind } : {}) });
    if (!draft) return reply.send({ saved: false, reason: 'no_clear_preference' });
    if (!memory.configured) return reply.send({ saved: false, reason: 'memory_unavailable' });
    try {
      const result = await memory.remember(user.id, draft);
      return reply.send({ saved: true, updated: result.updated, topic: draft.topic, line: memoryLine(draft.topic), memory: result.memory });
    } catch (err) {
      log.warn(`Memory save failed: ${err instanceof Error ? err.message : String(err)}`);
      return reply.send({ saved: false, reason: 'memory_unavailable' });
    }
  });

  app.delete('/memory/:id', async (request, reply) => {
    const { user } = await withMemoryUser(request);
    if (!memory.configured) throw new ApiError(503, 'memory_unavailable', 'Memory is not available right now.');
    const { id } = request.params as { id: string };
    await memory.remove(user.id, id);
    return reply.send({ ok: true });
  });

  // ---- Connectors ----
  app.get('/connectors', async (request, reply) => {
    const claims = await bearer(request);
    // The account record holds an uploaded photo that the browser can load.
    const mine = await connectors.list(claims.sub);
    const list = CONNECTORS.map(def => {
      const saved = mine.find(m => m.connector === def.id);
      const available = def.kind === 'key' ? true : def.kind === 'oauth' ? Boolean(def.provider && providerConfig(env, def.provider)) : false;
      return {
        id: def.id,
        name: def.name,
        kind: def.kind,
        available,
        connected: Boolean(saved),
        ...(saved?.method ? { method: saved.method } : {}),
        ...(saved?.account ? { account: saved.account } : {}),
      };
    });
    return reply.send({ connectors: list });
  });

  const redirectUri = (request: FastifyRequest, provider: string) =>
    `${baseUrl(request, env)}/auth/oauth/${provider}/callback`;

  app.post('/connectors/:connector/start', async (request, reply) => {
    const claims = await bearer(request);
    const { connector } = request.params as { connector: string };
    const def = connectorById(connector);
    if (!def || def.kind !== 'oauth' || !def.provider) throw new ApiError(404, 'connector_unsupported', 'This connector is not ready yet.');
    const cfg = providerConfig(env, def.provider);
    if (!cfg) throw new ApiError(501, 'connector_not_configured', 'This connector has no keys on the server yet.');
    const payload = { userId: claims.sub, connector: def.id, exp: Date.now() + 10 * 60_000 };
    const state = signState(env.sessionSecret, payload);
    const pkce = def.provider === 'airtable' ? { challenge: pkcePair(env.sessionSecret, payload).challenge } : undefined;
    return reply.send({ url: authorizeUrl(cfg, redirectUri(request, def.provider), state, def.scope, pkce) });
  });

  app.get('/auth/oauth/:provider/callback', async (request, reply) => {
    const { provider } = request.params as { provider: string };
    const query = request.query as { code?: string; state?: string; error?: string };
    const payload = query.state ? verifyState(env.sessionSecret, query.state) : undefined;
    const def = payload ? connectorById(payload.connector) : undefined;
    const cfg = def && def.provider === provider ? providerConfig(env, def.provider) : undefined;
    if (!payload || !def || !cfg) {
      return reply.type('text/html').status(400).send(htmlPage('That link expired or is not valid. Start again in Zen.'));
    }
    if (query.error || !query.code) {
      return reply.type('text/html').status(400).send(htmlPage('The app did not allow the connection. You can close this page.'));
    }
    try {
      const verifier = provider === 'airtable' ? pkcePair(env.sessionSecret, payload).verifier : undefined;
      const result = await exchangeCode(cfg, query.code, redirectUri(request, provider), verifier);
      await connectors.set({
        userId: payload.userId,
        connector: def.id,
        method: 'oauth',
        secret: result.accessToken,
        refresh: result.refreshToken,
        account: result.account,
      });
    } catch (err) {
      log.error(`OAuth for ${def.id} failed: ${err instanceof Error ? err.message : String(err)}`);
      return reply.type('text/html').status(502).send(htmlPage('Zen could not finish the connection. Go back to the app and try again.'));
    }
    return reply.type('text/html').send(htmlPage(`${def.name} is connected. You can go back to Zen.`));
  });

  app.post('/connectors/:connector/key', async (request, reply) => {
    const claims = await bearer(request);
    const { connector } = request.params as { connector: string };
    const def = connectorById(connector);
    if (!def || def.kind === 'soon') throw new ApiError(404, 'connector_unsupported', 'This connector is not ready yet.');
    const body = objectBody(request);
    const key = stringField(body, 'key');
    if (key.length > 4000) throw bad('invalid_key', 'That key is too long.');
    const account = typeof body.account === 'string' ? body.account.trim().slice(0, 80) : undefined;
    await connectors.set({ userId: claims.sub, connector: def.id, method: 'key', secret: key, account });
    return reply.send({ connected: true });
  });

  app.delete('/connectors/:connector', async (request, reply) => {
    const claims = await bearer(request);
    const { connector } = request.params as { connector: string };
    await connectors.remove(claims.sub, connector);
    return reply.send({ connected: false });
  });

  return app;
}
