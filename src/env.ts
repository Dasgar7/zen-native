/**
 * Public app configuration. Everything here is safe to ship in the app bundle.
 * Set the values in a .env file at the repo root (see .env.example).
 */
declare const process: { env: Record<string, string | undefined> };

const env = (name: string) => {
  try {
    return ((process && process.env && process.env[name]) || '').trim();
  } catch {
    return '';
  }
};

/** The live auth server. Public URL, not a secret. */
const DEFAULT_API_BASE = 'https://zen-auth-r6tc.onrender.com';

/**
 * Base URL of the auth server, for example https://zen-auth-r6tc.onrender.com.
 * EXPO_PUBLIC_API_BASE_URL wins when it is set. The live server is the fallback,
 * so a build never ships without an address.
 */
export const API_BASE = (env('EXPO_PUBLIC_API_BASE_URL') || DEFAULT_API_BASE).replace(/\/+$/, '');

export const API_CONFIGURED = API_BASE.length > 0;

// The Zen Google Cloud project clients. Public IDs, not secrets.
const DEFAULT_WEB_CLIENT_ID = '75133538810-2rdh6tt8vum224jc2pdop7qerrjj3qo8.apps.googleusercontent.com';
const DEFAULT_IOS_CLIENT_ID = '75133538810-raii1rfleh5ff1j3nnipia9jagilrvke.apps.googleusercontent.com';

export const GOOGLE_WEB_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID') || DEFAULT_WEB_CLIENT_ID;
export const GOOGLE_IOS_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID') || DEFAULT_IOS_CLIENT_ID;
export const GOOGLE_ANDROID_CLIENT_ID = env('EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID');

export const GOOGLE_CONFIGURED = Boolean(GOOGLE_WEB_CLIENT_ID || GOOGLE_IOS_CLIENT_ID || GOOGLE_ANDROID_CLIENT_ID);

/** The reversed iOS client ID is the URL scheme Google comes back on. */
export const GOOGLE_IOS_URL_SCHEME = GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '');
