/** Google sign in with expo-auth-session (ID token flow). */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Google from 'expo-auth-session/providers/google';
import * as Haptics from 'expo-haptics';
import { GOOGLE_ANDROID_CLIENT_ID, GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from './env';
import { ApiError, signInWithGoogleIdToken, type Session } from './api';
import { GoogleMark } from './GoogleMark';
import { useAuth } from './auth';

/** Google needs one client ID per platform. Without it the button must not crash the screen. */
export const googleConfigured =
  Platform.OS === 'ios' ? Boolean(GOOGLE_IOS_CLIENT_ID) :
  Platform.OS === 'android' ? Boolean(GOOGLE_ANDROID_CLIENT_ID) :
  Boolean(GOOGLE_WEB_CLIENT_ID);

/**
 * iOS native clients must come back to the reversed client ID scheme.
 * Android uses the app id scheme that Expo generates (ai.zen.app:/oauthredirect).
 */
function googleRedirectUri() {
  if (Platform.OS !== 'ios' || !GOOGLE_IOS_CLIENT_ID) return undefined;
  const scheme = `com.googleusercontent.apps.${GOOGLE_IOS_CLIENT_ID.replace('.apps.googleusercontent.com', '')}`;
  return `${scheme}:/oauthredirect`;
}

export function GoogleButtonView({ busy, onPress, disabled }: { busy?: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [styles.google, pressed && styles.pressed, (disabled || busy) && styles.disabled]}
    >
      {busy ? (
        <ActivityIndicator color="#0B0B0B" />
      ) : (
        <>
          <GoogleMark size={20} />
          <Text style={styles.googleText}>Continue with Google</Text>
        </>
      )}
    </Pressable>
  );
}

export function GoogleContinueButton({ onSession, onError }: { onSession: (session: Session) => void; onError: (message: string) => void }) {
  if (!googleConfigured) {
    return (
      <GoogleButtonView
        onPress={() => onError('Google sign in is not set up yet. Add the Google client IDs to the app environment.')}
      />
    );
  }
  return <GoogleLiveButton onSession={onSession} onError={onError} />;
}

const GENERIC_ERROR = 'Google sign in did not work. Please try again.';

function GoogleLiveButton({ onSession, onError }: { onSession: (session: Session) => void; onError: (message: string) => void }) {
  // When this device already has an account, the Google account joins it.
  const { linkToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [request, response, promptAsync] = Google.useIdTokenAuthRequest({
    clientId: GOOGLE_WEB_CLIENT_ID || undefined,
    webClientId: GOOGLE_WEB_CLIENT_ID || undefined,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID || undefined,
    redirectUri: googleRedirectUri(),
    scopes: ['openid', 'profile', 'email'],
  });

  // On native the library returns only a code from promptAsync(). It then swaps that code for
  // tokens itself and puts the outcome in `response`, which can arrive after the prompt resolves.
  useEffect(() => {
    if (!response) return;

    if (response.type === 'success') {
      const idToken = response.params?.id_token || response.authentication?.idToken;
      if (!idToken) {
        setBusy(false);
        onError('Google did not return a sign in token. Try again.');
        return;
      }
      let alive = true;
      (async () => {
        try {
          const session = await signInWithGoogleIdToken(idToken, linkToken || undefined);
          if (alive) onSession(session);
        } catch (err) {
          if (alive) onError(err instanceof ApiError ? err.message : GENERIC_ERROR);
        } finally {
          if (alive) setBusy(false);
        }
      })();
      return () => { alive = false; };
    }

    if (response.type === 'error') {
      setBusy(false);
      onError(GENERIC_ERROR);
      return;
    }

    // Dismiss: the user closed the sheet. No error.
    setBusy(false);
  }, [response]);

  const signIn = () => {
    if (busy) return;
    Haptics.selectionAsync().catch(() => undefined);
    onError('');
    if (!request) {
      onError('Google sign in is still loading. Try again in a moment.');
      return;
    }
    setBusy(true);
    // The result of promptAsync() has only a code on native, so `response` above does the work.
    promptAsync().catch(() => {
      setBusy(false);
      onError(GENERIC_ERROR);
    });
  };

  return <GoogleButtonView busy={busy} onPress={signIn} />;
}

const styles = StyleSheet.create({
  google: { height: 56, borderRadius: 28, backgroundColor: '#F4F4F5', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  googleText: { color: '#0B0B0B', fontSize: 17, fontWeight: '600' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.6 },
});
