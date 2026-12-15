/**
 * OAuth for connectors. Each provider gets an authorize URL, a token exchange,
 * and a short-lived signed state that carries the Zen user id.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Env } from './env.js';
import type { OAuthProviderId } from './connectors.js';

export type ProviderConfig = { id: OAuthProviderId; clientId: string; clientSecret: string };

export function providerConfig(env: Env, id: OAuthProviderId): ProviderConfig | undefined {
  const cfg = env.oauth[id];
  if (!cfg || !cfg.clientId || !cfg.clientSecret) return undefined;
  return { id, ...cfg };
}

type ExchangeResult = { accessToken: string; refreshToken?: string; account?: string };

const form = (body: Record<string, string>) =>
  new URLSearchParams(body).toString();

const basic = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

async function postForm(url: string, body: Record<string, string>, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...headers },
    body: form(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  if (!res.ok || !json) throw new Error(`Token exchange failed (HTTP ${res.status}).`);
  return json;
}

async function getJson(url: string, token: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as Record<string, any> | null;
}

const SCOPES: Record<OAuthProviderId, string> = {
  google: 'openid email profile',
  github: 'read:user repo',
  slack: 'channels:read chat:write',
  notion: '',
  linear: 'read,write',
  dropbox: '',
  spotify: 'user-read-email playlist-read-private',
  airtable: 'data.records:read data.records:write schema.bases:read',
};

const AUTHORIZE: Record<OAuthProviderId, string> = {
  google: 'https://accounts.google.com/o/oauth2/v2/auth',
  github: 'https://github.com/login/oauth/authorize',
  slack: 'https://slack.com/oauth/v2/authorize',
  notion: 'https://api.notion.com/v1/oauth/authorize',
  linear: 'https://linear.app/oauth/authorize',
  dropbox: 'https://www.dropbox.com/oauth2/authorize',
  spotify: 'https://accounts.spotify.com/authorize',
  airtable: 'https://airtable.com/oauth2/v1/authorize',
};

/** PKCE for providers that require it (Airtable). The verifier is derived from
 * the signed state, so nothing has to be stored between start and callback. */
export function pkcePair(secret: string, payload: StatePayload): { verifier: string; challenge: string } {
  const verifier = createHmac('sha256', secret).update(`pkce:${payload.userId}:${payload.connector}:${payload.exp}`).digest('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

/** The URL the user opens in the browser to approve the connector. */
export function authorizeUrl(cfg: ProviderConfig, redirectUri: string, state: string, scope?: string, pkce?: { challenge: string }): string {
  const url = new URL(AUTHORIZE[cfg.id]);
  url.searchParams.set('client_id', cfg.clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  const wanted = scope || SCOPES[cfg.id];
  if (wanted) url.searchParams.set('scope', wanted);
  if (cfg.id === 'google') {
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
  }
  if (cfg.id === 'github') url.searchParams.set('allow_signup', 'false');
  if (cfg.id === 'notion') url.searchParams.set('owner', 'user');
  if (cfg.id === 'dropbox') url.searchParams.set('token_access_type', 'offline');
  if (cfg.id === 'linear') url.searchParams.set('prompt', 'consent');
  if (cfg.id === 'slack') url.searchParams.set('scope', wanted || 'channels:read');
  if (cfg.id === 'airtable' && pkce) {
    url.searchParams.set('code_challenge', pkce.challenge);
    url.searchParams.set('code_challenge_method', 'S256');
  }
  return url.toString();
}

async function exchangeGoogle(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const json = await postForm('https://oauth2.googleapis.com/token', {
    code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code',
  });
  if (typeof json.access_token !== 'string') throw new Error('Google did not return a token.');
  const who = await getJson('https://www.googleapis.com/oauth2/v3/userinfo', json.access_token);
  return { accessToken: json.access_token, refreshToken: json.refresh_token, account: who?.email };
}

async function exchangeGithub(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: cfg.clientId, client_secret: cfg.clientSecret, code, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  if (!res.ok || !json || typeof json.access_token !== 'string') throw new Error('GitHub did not return a token.');
  const who = await getJson('https://api.github.com/user', json.access_token);
  return { accessToken: json.access_token, account: who?.login };
}

async function exchangeSlack(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const json = await postForm('https://slack.com/api/oauth.v2.access', {
    client_id: cfg.clientId, client_secret: cfg.clientSecret, code, redirect_uri: redirectUri,
  });
  if (!json.ok || typeof json.access_token !== 'string') throw new Error(`Slack did not return a token: ${json.error || 'unknown error'}`);
  return { accessToken: json.access_token, account: json.team?.name };
}

async function exchangeNotion(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const res = await fetch('https://api.notion.com/v1/oauth/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: basic(cfg.clientId, cfg.clientSecret),
    },
    body: JSON.stringify({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  if (!res.ok || !json || typeof json.access_token !== 'string') throw new Error('Notion did not return a token.');
  return { accessToken: json.access_token, account: json.workspace_name };
}

async function exchangeLinear(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const json = await postForm('https://api.linear.app/oauth/token', {
    code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code',
  });
  if (typeof json.access_token !== 'string') throw new Error('Linear did not return a token.');
  return { accessToken: json.access_token };
}

async function exchangeDropbox(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const json = await postForm('https://api.dropboxapi.com/oauth2/token', {
    code, grant_type: 'authorization_code', client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri,
  });
  if (typeof json.access_token !== 'string') throw new Error('Dropbox did not return a token.');
  const who = await getJson('https://api.dropboxapi.com/2/users/get_current_account', json.access_token);
  return { accessToken: json.access_token, refreshToken: json.refresh_token, account: who?.email };
}

async function exchangeSpotify(cfg: ProviderConfig, code: string, redirectUri: string): Promise<ExchangeResult> {
  const json = await postForm(
    'https://accounts.spotify.com/api/token',
    { grant_type: 'authorization_code', code, redirect_uri: redirectUri },
    { Authorization: basic(cfg.clientId, cfg.clientSecret) },
  );
  if (typeof json.access_token !== 'string') throw new Error('Spotify did not return a token.');
  const who = await getJson('https://api.spotify.com/v1/me', json.access_token);
  return { accessToken: json.access_token, refreshToken: json.refresh_token, account: who?.email || who?.display_name };
}

async function exchangeAirtable(cfg: ProviderConfig, code: string, redirectUri: string, verifier?: string): Promise<ExchangeResult> {
  const json = await postForm('https://airtable.com/oauth2/v1/token', {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: cfg.clientId,
    ...(verifier ? { code_verifier: verifier } : {}),
  }, { Authorization: basic(cfg.clientId, cfg.clientSecret) });
  if (typeof json.access_token !== 'string') throw new Error('Airtable did not return a token.');
  const who = await getJson('https://api.airtable.com/v0/whoami', json.access_token);
  return { accessToken: json.access_token, refreshToken: json.refresh_token, account: who?.email };
}

const EXCHANGERS: Record<OAuthProviderId, (cfg: ProviderConfig, code: string, redirectUri: string, verifier?: string) => Promise<ExchangeResult>> = {
  google: exchangeGoogle,
  github: exchangeGithub,
  slack: exchangeSlack,
  notion: exchangeNotion,
  linear: exchangeLinear,
  dropbox: exchangeDropbox,
  spotify: exchangeSpotify,
  airtable: exchangeAirtable,
};

export const exchangeCode = (cfg: ProviderConfig, code: string, redirectUri: string, verifier?: string) =>
  EXCHANGERS[cfg.id](cfg, code, redirectUri, verifier);

/** Signed state: no server memory needed between the start and the callback. */
export type StatePayload = { userId: string; connector: string; exp: number };

export function signState(secret: string, payload: StatePayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

export function verifyState(secret: string, state: string, now = Date.now()): StatePayload | undefined {
  const [body, mac] = state.split('.');
  if (!body || !mac) return undefined;
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StatePayload;
    if (!payload.userId || !payload.connector) return undefined;
    if (payload.exp < now) return undefined;
    return payload;
  } catch {
    return undefined;
  }
}
