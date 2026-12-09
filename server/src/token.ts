/** Session JWTs (HS256). Compatible with Supabase when SUPABASE_JWT_SECRET is set. */
import { SignJWT, jwtVerify } from 'jose';
import type { Env } from './env.js';
import type { UserRecord } from './store.js';

export type SessionClaims = {
  sub: string;
  exp: number;
  iat: number;
  role: string;
  phone?: string;
  email?: string;
  providers?: string[];
};

export async function signSession(env: Env, user: UserRecord): Promise<{ token: string; expiresAt: string }> {
  // When the owner gives us the Supabase JWT secret we sign with it, so the same
  // token is accepted by Supabase (RLS) and by the Zen web backend (/api/chat).
  const secret = new TextEncoder().encode(env.supabaseJwtSecret || env.sessionSecret);
  const issued = Math.floor(Date.now() / 1000);
  const exp = issued + Math.max(1, env.sessionTtlDays) * 24 * 60 * 60;
  const token = await new SignJWT({
    role: 'authenticated',
    aud: 'authenticated',
    ...(user.phone ? { phone: user.phone } : {}),
    ...(user.email ? { email: user.email } : {}),
    providers: user.providers,
    app_metadata: { provider: user.providers[0] || 'phone', providers: user.providers },
    user_metadata: { full_name: user.name, name: user.name, avatar_url: user.avatarUrl },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setIssuedAt(issued)
    .setExpirationTime(exp)
    .sign(secret);
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
}

export async function verifySession(env: Env, token: string): Promise<SessionClaims | null> {
  const secret = new TextEncoder().encode(env.supabaseJwtSecret || env.sessionSecret);
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ['HS256'] });
    if (!payload.sub) return null;
    return payload as unknown as SessionClaims;
  } catch {
    return null;
  }
}
