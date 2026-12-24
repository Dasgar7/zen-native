/** Reads and checks the server environment. Throws on missing required values. */

/** How codes reach the user: our own bot, Telegram Gateway, or the log only. */
export type Mode = 'bot' | 'gateway' | 'dev';

export type Env = {
  port: number;
  publicBaseUrl: string;
  sessionSecret: string;
  sessionTtlDays: number;
  googleClientIds: string[];
  telegramMode: Mode;
  telegramBotToken: string;
  telegramBotUsername: string;
  telegramGatewayToken: string;
  /** Full public URL of POST /bot/update. Empty means long polling. */
  telegramWebhookUrl?: string;
  /** When set, /bot/update needs this value in X-Telegram-Bot-Api-Secret-Token. */
  telegramWebhookSecret?: string;
  dataDir: string;
  /** OAuth apps for connectors. A missing pair means that connector is not served yet. */
  oauth: Record<'google' | 'github' | 'slack' | 'notion' | 'linear' | 'dropbox' | 'spotify' | 'airtable', { clientId: string; clientSecret: string }>;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  supabaseJwtSecret?: string;
  corsOrigins: string[];
  /** Google AI Studio key for chat. Empty means /api/chat answers "not configured". */
  geminiApiKey: string;
  /** Optional bootstrap admins, matched case-insensitively against the signed-in email. */
  genexAdminEmails: string[];
};

export function readEnv(source: NodeJS.ProcessEnv = process.env, overrides: Partial<Env> = {}): Env {
  const read = (name: string) => (source[name] || '').trim();
  const readList = (name: string) => read(name).split(',').map(s => s.trim()).filter(Boolean);

  const botToken = read('TELEGRAM_BOT_TOKEN');
  const gatewayToken = read('TELEGRAM_GATEWAY_TOKEN');
  const requested = read('TELEGRAM_MODE').toLowerCase();
  const isProduction = read('NODE_ENV') === 'production';

  // TELEGRAM_MODE=bot|gateway chooses the transport. Without the matching token
  // the server falls back to dev mode, which only prints codes to the log.
  let telegramMode: Mode;
  if (requested === 'gateway') telegramMode = gatewayToken ? 'gateway' : 'dev';
  else if (requested === 'dev') telegramMode = 'dev';
  else telegramMode = botToken ? 'bot' : 'dev';

  if (isProduction && telegramMode === 'dev') {
    throw new Error('TELEGRAM_MODE is dev in production. Set TELEGRAM_BOT_TOKEN (bot) or TELEGRAM_GATEWAY_TOKEN (gateway).');
  }

  const sessionSecret = read('SESSION_SECRET') || read('SUPABASE_JWT_SECRET');
  if (!sessionSecret) throw new Error('SESSION_SECRET is missing. Set a long random value in server/.env.');

  const env: Env = {
    port: Number(read('PORT') || 8787),
    publicBaseUrl: read('PUBLIC_BASE_URL') || `http://localhost:${read('PORT') || 8787}`,
    sessionSecret,
    sessionTtlDays: Number(read('SESSION_TTL_DAYS') || 30),
    googleClientIds: readList('GOOGLE_CLIENT_IDS'),
    telegramMode,
    telegramBotToken: botToken,
    telegramBotUsername: (read('TELEGRAM_BOT_USERNAME') || 'ZenVerifyBot').replace(/^@/, ''),
    telegramGatewayToken: gatewayToken,
    telegramWebhookUrl: read('TELEGRAM_WEBHOOK_URL') || undefined,
    telegramWebhookSecret: read('TELEGRAM_WEBHOOK_SECRET') || undefined,
    dataDir: read('DATA_DIR') || './data',
    oauth: {
      google: { clientId: read('GOOGLE_OAUTH_CLIENT_ID') || read('GOOGLE_CLIENT_ID'), clientSecret: read('GOOGLE_OAUTH_CLIENT_SECRET') || read('GOOGLE_CLIENT_SECRET') },
      github: { clientId: read('GITHUB_CLIENT_ID'), clientSecret: read('GITHUB_CLIENT_SECRET') },
      slack: { clientId: read('SLACK_CLIENT_ID'), clientSecret: read('SLACK_CLIENT_SECRET') },
      notion: { clientId: read('NOTION_CLIENT_ID'), clientSecret: read('NOTION_CLIENT_SECRET') },
      linear: { clientId: read('LINEAR_CLIENT_ID'), clientSecret: read('LINEAR_CLIENT_SECRET') },
      dropbox: { clientId: read('DROPBOX_APP_KEY') || read('DROPBOX_CLIENT_ID'), clientSecret: read('DROPBOX_APP_SECRET') || read('DROPBOX_CLIENT_SECRET') },
      spotify: { clientId: read('SPOTIFY_CLIENT_ID'), clientSecret: read('SPOTIFY_CLIENT_SECRET') },
      airtable: { clientId: read('AIRTABLE_CLIENT_ID'), clientSecret: read('AIRTABLE_CLIENT_SECRET') },
    },
    supabaseUrl: read('SUPABASE_URL') || undefined,
    // SUPABASE_KEY is the name used on Render; the full name still works too.
    supabaseServiceRoleKey: read('SUPABASE_SERVICE_ROLE_KEY') || read('SUPABASE_KEY') || undefined,
    supabaseJwtSecret: read('SUPABASE_JWT_SECRET') || undefined,
    corsOrigins: readList('CORS_ORIGINS'),
    geminiApiKey: read('GEMINI_API_KEY'),
    genexAdminEmails: readList('GENEX_ADMIN_EMAILS').map(email => email.toLowerCase()),
  };
  return { ...env, ...overrides };
}
