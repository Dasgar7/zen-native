/** Google ID token check against Google's published keys. */
import { createRemoteJWKSet, jwtVerify } from 'jose';

export type GoogleIdentity = { sub: string; email?: string; name?: string; picture?: string };

const JWKS = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));

export class GoogleNotConfiguredError extends Error {
  constructor() {
    super('Google sign in is not configured on the server. Set GOOGLE_CLIENT_IDS.');
  }
}

export class InvalidGoogleTokenError extends Error {
  constructor(message = 'That Google token is not valid.') {
    super(message);
  }
}

export function hasGoogleConfig(clientIds: string[]) {
  return clientIds.length > 0;
}

export async function verifyGoogleIdToken(idToken: string, clientIds: string[]): Promise<GoogleIdentity> {
  if (!clientIds.length) throw new GoogleNotConfiguredError();
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, JWKS, {
      issuer: ['https://accounts.google.com', 'accounts.google.com'],
      audience: clientIds,
    }));
  } catch (err) {
    throw new InvalidGoogleTokenError(err instanceof Error ? `Invalid Google token: ${err.message}` : undefined);
  }
  if (!payload.sub) throw new InvalidGoogleTokenError('The Google token has no subject.');
  return {
    sub: String(payload.sub),
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    picture: typeof payload.picture === 'string' ? payload.picture : undefined,
  };
}
