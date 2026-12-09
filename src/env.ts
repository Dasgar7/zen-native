/**
 * Public app configuration. Everything here is safe to ship in the app bundle.
 * Set the values in a .env file at the repo root (see .env.example).
 */
declare const process: { env: Record<string, string | undefined> };

const env = (name: string) => (process.env[name] || '').trim();

// Without a value the app talks to the local auth server (server/ on this machine).
export const API_BASE = (env('EXPO_PUBLIC_API_BASE_URL') || 'http://localhost:8787').replace(/\/+$/, '');

export const GOOGLE_WEB_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID');
export const GOOGLE_IOS_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');
export const GOOGLE_ANDROID_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID');

export const GOOGLE_CONFIGURED = Boolean(GOOGLE_WEB_CLIENT_ID || GOOGLE_IOS_CLIENT_ID || GOOGLE_ANDROID_CLIENT_ID);
