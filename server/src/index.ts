import { readEnv } from './env.js';
import { buildApp } from './app.js';
import { PhoneCodeService } from './codes.js';
import { BotHandler, HttpBotApi, runBotPolling, setBotWebhook, shouldPollBot, type BotProfileApi } from './bot.js';
import { TelegramGatewaySender } from './telegram.js';
import { UserStore } from './store.js';
import { writeAvatar } from './avatar.js';
import { registerImageRoutes } from './imageapi.js';
import { registerVoiceRoutes } from './voice.js';

const env = readEnv();
const log = {
  info: (m: string) => console.log(m),
  warn: (m: string) => console.warn(m),
  error: (m: string) => console.error(m),
};

const bot = env.telegramMode === 'bot'
  ? new HttpBotApi(env.telegramBotToken, env.telegramBotUsername)
  : undefined;
// One service for the API and the bot, so a start token made by the app is
// visible to the chat that opens it.
const codes = new PhoneCodeService({
  mode: env.telegramMode,
  botUsername: env.telegramBotUsername,
  secret: env.sessionSecret,
  sender: env.telegramMode === 'gateway' && env.telegramGatewayToken
    ? new TelegramGatewaySender(env.telegramGatewayToken)
    : undefined,
});

// The bot and the API share one user store, so a name or photo sent to the bot
// lands on the same record the app reads.
const store = new UserStore(env.dataDir);
const publicBase = env.publicBaseUrl.replace(/\/+$/, '');
const profile: BotProfileApi = {
  nameFor: async phone => (await store.byPhone(phone))?.name,
  setName: async (phone, name) => {
    const user = await store.byPhone(phone);
    if (user) await store.update(user.id, { name });
  },
  savePhoto: async (phone, bytes) => {
    const user = await store.byPhone(phone);
    if (!user) return;
    await writeAvatar(env.dataDir, user.id, Buffer.from(bytes));
    await store.update(user.id, { avatarUrl: `${publicBase}/auth/avatar/${user.id}?v=${Date.now()}` });
  },
};

const app = buildApp({ env, bot, codes, store, profile, log });

// Images: one route in, one picture out. The provider is chosen on the server.
registerImageRoutes(app, env, log);

// Voice mode: a recording goes in, the words come back for the normal chat.
registerVoiceRoutes(app, env, log);

app.listen({ port: env.port, host: '0.0.0.0' })
  .then(async address => {
    console.log(`Zen auth server on ${address}`);
    console.log(`Telegram mode: ${env.telegramMode}${env.telegramMode === 'dev' ? ' (codes are printed to this log)' : ''}`);
    if (env.telegramMode === 'bot') console.log(`Bot link base: https://t.me/${env.telegramBotUsername}?start=<token>`);
    if (!env.googleClientIds.length) console.warn('GOOGLE_CLIENT_IDS is empty: /auth/google will answer 501.');
    if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
      console.warn('Supabase values are incomplete: sign in works, but chats will not sync.');
    } else {
      console.log('Supabase chat storage is configured.');
    }
    const connectors = Object.entries(env.oauth).filter(([, c]) => c.clientId && c.clientSecret).map(([id]) => id);
    console.log(`OAuth connectors ready: ${connectors.length ? connectors.join(', ') : 'none'}`);

    // Keep the free cloud instance awake: it sleeps after 15 minutes without a request.
    if (/^https:\/\//.test(publicBase)) {
      const beat = () => { fetch(`${publicBase}/health`).catch(() => {}); };
      setInterval(beat, 10 * 60 * 1000);
      console.log('Keep-awake ping every 10 minutes.');
    }

    if (bot) {
      const handler = new BotHandler(bot, codes, log, profile);
      if (shouldPollBot(env)) {
        // Long polling runs in the same process; no webhook and no public URL needed.
        runBotPolling(bot, handler, log).catch(err => {
          console.error('Telegram bot stopped:', err);
        });
      } else {
        // A webhook is set, so Telegram delivers updates to POST /bot/update.
        // getUpdates would fail with a conflict, so polling stays off.
        await setBotWebhook(env.telegramBotToken, env.telegramWebhookUrl!, env.telegramWebhookSecret || '', log);
        console.log(`Bot updates arrive at the webhook ${env.telegramWebhookUrl}. Long polling is off.`);
      }
    }
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
