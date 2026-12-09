/** Google sign in with expo-auth-session (ID token flow). */
import React, { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Google from 'expo-auth-session/providers/google';
import * as Haptics from 'expo-haptics';
import { GOOGLE_ANDROID_CLIENT_ID, GOOGLE_IOS_CLIENT_ID, GOOGLE_WEB_CLIENT_ID } from './env';
import { ApiError, signInWithGoogleIdToken, type Session } from './api';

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
          <View style={styles.googleMark}>
            <Text style={styles.googleGlyph}>G</Text>
          </View>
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

function GoogleLiveButton({ onSession, onError }: { onSession: (session: Session) => void; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [request, , promptAsync] = Google.useIdTokenAuthRequest({
    clientId: GOOGLE_WEB_CLIENT_ID || undefined,
    webClientId: GOOGLE_WEB_CLIENT_ID || undefined,
    iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
    androidClientId: GOOGLE_ANDROID_CLIENT_ID || undefined,
    redirectUri: googleRedirectUri(),
    scopes: ['openid', 'profile', 'email'],
  });

  const signIn = async () => {
    if (busy) return;
    Haptics.selectionAsync().catch(() => undefined);
    onError('');
    if (!request) {
      onError('Google sign in is still loading. Try again in a moment.');
      return;
    }
    setBusy(true);
    try {
      const result = await promptAsync();
      if (result.type !== 'success') return; // Cancel and dismiss are not errors.
      const idToken = result.params?.id_token || result.authentication?.idToken;
      if (!idToken) throw new ApiError('google_no_token', 'Google did not return a sign in token. Try again.', 0);
      onSession(await signInWithGoogleIdToken(idToken));
    } catch (err) {
      onError(err instanceof ApiError ? err.message : 'Google sign in did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return <GoogleButtonView busy={busy} onPress={signIn} />;
}

const styles = StyleSheet.create({
  google: { height: 56, borderRadius: 28, backgroundColor: '#F4F4F5', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  googleMark: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: StyleSheet.hairlineWidth, borderColor: '#DADCE0', alignItems: 'center', justifyContent: 'center' },
  googleGlyph: { color: '#4285F4', fontSize: 15, fontWeight: '800', marginTop: -1 },
  googleText: { color: '#0B0B0B', fontSize: 17, fontWeight: '600' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.6 },
});
