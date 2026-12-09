/** Reads and checks the server environment. Throws on missing required values. */

export type Mode = 'gateway' | 'dev';

export type Env = {
  port: number;
  publicBaseUrl: string;
  sessionSecret: string;
  sessionTtlDays: number;
  googleClientIds: string[];
  telegramToken: string;
  telegramMode: Mode;
  dataDir: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  supabaseJwtSecret?: string;
  corsOrigins: string[];
};

export function readEnv(source: NodeJS.ProcessEnv = process.env, overrides: Partial<Env> = {}): Env {
  const read = (name: string) => (source[name] || '').trim();
  const readList = (name: string) => read(name).split(',').map(s => s.trim()).filter(Boolean);

  const token = read('TELEGRAM_GATEWAY_TOKEN');
  const requestedMode = (read('TELEGRAM_GATEWAY_MODE').toLowerCase() || (token ? 'gateway' : 'dev')) as Mode;
  const isProduction = read('NODE_ENV') === 'production';
  // An empty token means dev mode (the code is only written to the log). In production
  // that is an error: codes must not be written to production logs.
  const telegramMode: Mode = token ? (requestedMode === 'dev' && !isProduction ? 'dev' : 'gateway') : 'dev';
  if (isProduction && telegramMode === 'dev') {
    throw new Error('TELEGRAM_GATEWAY_TOKEN is required in production (TELEGRAM_GATEWAY_MODE=gateway).');
  }

  const sessionSecret = read('SESSION_SECRET') || read('SUPABASE_JWT_SECRET');
  if (!sessionSecret) throw new Error('SESSION_SECRET is missing. Set a long random value in server/.env.');

  const env: Env = {
    port: Number(read('PORT') || 8787),
    publicBaseUrl: read('PUBLIC_BASE_URL') || `http://localhost:${read('PORT') || 8787}`,
    sessionSecret,
    sessionTtlDays: Number(read('SESSION_TTL_DAYS') || 30),
    googleClientIds: readList('GOOGLE_CLIENT_IDS'),
    telegramToken: token,
    telegramMode,
    dataDir: read('DATA_DIR') || './data',
    supabaseUrl: read('SUPABASE_URL') || undefined,
    supabaseServiceRoleKey: read('SUPABASE_SERVICE_ROLE_KEY') || undefined,
    supabaseJwtSecret: read('SUPABASE_JWT_SECRET') || undefined,
    corsOrigins: readList('CORS_ORIGINS'),
  };
  return { ...env, ...overrides };
}
