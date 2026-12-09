import { readEnv } from './env.js';
import { buildApp } from './app.js';

const env = readEnv();
const app = buildApp({ env });

app.listen({ port: env.port, host: '0.0.0.0' })
  .then(address => {
    console.log(`Zen auth server on ${address}`);
    console.log(`Telegram mode: ${env.telegramMode}${env.telegramMode === 'dev' ? ' (codes are printed to this log)' : ''}`);
    if (!env.googleClientIds.length) console.warn('GOOGLE_CLIENT_IDS is empty: /auth/google will answer 501.');
    if (!env.supabaseUrl || !env.supabaseServiceRoleKey || !env.supabaseJwtSecret) {
      console.warn('Supabase values are incomplete: sign in works, but chats will not sync.');
    }
  })
  .catch(err => {
    console.error(err);
    process.exit(1);
  });
