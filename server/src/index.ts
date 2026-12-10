import { readEnv } from './env.js';
import { buildApp } from './app.js';
import { PhoneCodeService } from './codes.js';
import { BotHandler, HttpBotApi, runBotPolling, setBotWebhook, shouldPollBot } from './bot.js';
import { TelegramGatewaySender } from './telegram.js';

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

const app = buildApp({ env, bot, codes, log });

app.listen({ port: env.port, host: '0.0.0.0' })
  .then(async address => {
    console.log(`Zen auth server on ${address}`);
    console.log(`Telegram mode: ${env.telegramMode}${env.telegramMode === 'dev' ? ' (codes are printed to this log)' : ''}`);
    if (env.telegramMode === 'bot') console.log(`Bot link base: https://t.me/${env.telegramBotUsername}?start=<token>`);
    if (!env.googleClientIds.length) console.warn('GOOGLE_CLIENT_IDS is empty: /auth/google will answer 501.');
    if (!env.supabaseUrl || !env.supabaseServiceRoleKey || !env.supabaseJwtSecret) {
      console.warn('Supabase values are incomplete: sign in works, but chats will not sync.');
    }

    if (bot) {
      const handler = new BotHandler(bot, codes, log);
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
