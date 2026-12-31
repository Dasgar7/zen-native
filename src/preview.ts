/**
 * Preview mode: a build with EXPO_PUBLIC_PREVIEW_SESSION=1 starts already
 * signed in, with a local stand-in user. Only the Codemagic screenshot
 * workflow sets it. A normal build never sees it.
 */
import type { Session } from './api';

export const PREVIEW_MODE = (process.env.EXPO_PUBLIC_PREVIEW_SESSION || '') === '1';

/** Screenshot build that starts on the empty home screen instead of a demo chat. */
export const PREVIEW_EMPTY = (process.env.EXPO_PUBLIC_PREVIEW_EMPTY || '') === '1';

const FAR_FUTURE = '2999-01-01T00:00:00.000Z';

export const PREVIEW_SESSION: Session = {
  token: 'preview',
  expiresAt: FAR_FUTURE,
  user: { id: 'preview', name: 'Dasgar', phone: '', email: 'preview@zen.app', provider: 'phone' },
};

declare const process: { env: Record<string, string | undefined> };
