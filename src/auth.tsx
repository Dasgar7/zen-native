/** Auth state: the session JWT lives in expo-secure-store, never in plain storage. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import type { Session } from './api';
import { setAccessToken } from './supabase';
import { PREVIEW_MODE, PREVIEW_SESSION } from './preview';

const SESSION_KEY = 'zen.session.v1';
/** The last account on this device. It only lets a new sign in link to it. */
const LINK_KEY = 'zen.link.v1';

type AuthState = {
  status: 'loading' | 'signedOut' | 'signedIn';
  session: Session | null;
  commit: (session: Session) => Promise<void>;
  /** Change fields of the signed in user in place (name, photo). */
  patchUser: (patch: Partial<Session['user']>) => void;
  signOut: () => Promise<void>;
  /** Token of the last account on this device, or null. */
  linkToken: string | null;
};

const AuthContext = createContext<AuthState | null>(null);

function isExpired(session: Session) {
  const time = Date.parse(session.expiresAt);
  return Number.isFinite(time) ? time <= Date.now() : false;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [linkToken, setLinkToken] = useState<string | null>(null);

  // Read the link token, so a Google or phone sign in after a sign out still
  // lands on the same account (and the same chats).
  useEffect(() => {
    SecureStore.getItemAsync(LINK_KEY).then(value => { if (value) setLinkToken(value); }).catch(() => undefined);
  }, []);

  useEffect(() => {
    // The screenshot build starts signed in with a local stand-in user.
    if (PREVIEW_MODE) {
      setAccessToken(PREVIEW_SESSION.token);
      setSession(PREVIEW_SESSION);
      setStatus('signedIn');
      return;
    }
    let alive = true;
    (async () => {
      try {
        const raw = await SecureStore.getItemAsync(SESSION_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Session;
          if (parsed?.token && parsed?.user?.id && !isExpired(parsed)) {
            setAccessToken(parsed.token);
            if (alive) {
              setSession(parsed);
              setStatus('signedIn');
              return;
            }
          }
          await SecureStore.deleteItemAsync(SESSION_KEY);
        }
      } catch {
        // A broken or unreadable session must never block the start screen.
      }
      if (alive) setStatus('signedOut');
    })();
    return () => { alive = false; };
  }, []);

  const commit = useCallback(async (next: Session) => {
    setAccessToken(next.token);
    setSession(next);
    setStatus('signedIn');
    setLinkToken(next.token);
    try {
      await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(next));
      await SecureStore.setItemAsync(LINK_KEY, next.token);
    } catch {
      // The user stays signed in for this run even if the keychain is unavailable.
    }
  }, []);

  const patchUser = useCallback((patch: Partial<Session['user']>) => {
    setSession(current => {
      if (!current) return current;
      const next = { ...current, user: { ...current.user, ...patch } };
      SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, []);

  const signOut = useCallback(async () => {
    // Keep the token as the link key, so the next Google or phone sign in on
    // this device joins this account instead of making a second one.
    try {
      const raw = await SecureStore.getItemAsync(SESSION_KEY);
      const token = raw ? (JSON.parse(raw) as Session)?.token : undefined;
      if (token) {
        await SecureStore.setItemAsync(LINK_KEY, token);
        setLinkToken(token);
      }
    } catch {
      // A missing link token only means the next sign in starts a new account.
    }
    setAccessToken(null);
    setSession(null);
    setStatus('signedOut');
    try {
      await SecureStore.deleteItemAsync(SESSION_KEY);
    } catch {
      // Nothing else to do.
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({ status, session, commit, patchUser, signOut, linkToken }),
    [status, session, commit, patchUser, signOut, linkToken],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
