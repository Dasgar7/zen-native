/**
 * Public app configuration. Everything here is safe to ship in the app bundle.
 * Set the values in a .env file at the repo root (see .env.example).
 */
declare const process: { env: Record<string, string | undefined> };

const env = (name: string) => (process.env[name] || '').trim();

/** The live Zen server. A build without EXPO_PUBLIC_API_BASE_URL still works. */
export const DEFAULT_API_BASE = 'https://zen-auth-r6tc.onrender.com';

/**
 * Base URL of the auth server. Set EXPO_PUBLIC_API_BASE_URL to override it,
 * for example for a local server. The default host is the live server, so a
 * build always starts and talks to the right place.
 */
export const API_BASE = (env('EXPO_PUBLIC_API_BASE_URL') || DEFAULT_API_BASE).replace(/\/+$/, '');

export const API_CONFIGURED = API_BASE.length > 0;

// The Zen Google Cloud project clients. Public IDs, not secrets.
const DEFAULT_WEB_CLIENT_ID = '75133538810-2rdh6tt8vum224jc2pdop7qerrjj3qo8.apps.googleusercontent.com';
const DEFAULT_IOS_CLIENT_ID = '75133538810-raii1rfleh5ff1j3nnipia9jagilrvke.apps.googleusercontent.com';
// Android client: package ai.zen.app, signed with the debug key that Expo prebuild uses.
const DEFAULT_ANDROID_CLIENT_ID = '75133538810-bls3glaubq342rns8t0dlo9cdoilsaum.apps.googleusercontent.com';

export const GOOGLE_WEB_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID') || DEFAULT_WEB_CLIENT_ID;
export const GOOGLE_IOS_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID') || DEFAULT_IOS_CLIENT_ID;
export const GOOGLE_ANDROID_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID') || DEFAULT_ANDROID_CLIENT_ID;

export const GOOGLE_CONFIGURED = Boolean(GOOGLE_WEB_CLIENT_ID || GOOGLE_IOS_CLIENT_ID || GOOGLE_ANDROID_CLIENT_ID);

/** The reversed iOS client ID is the URL scheme Google comes back on. */
export const GOOGLE_IOS_URL_SCHEME = GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '');
