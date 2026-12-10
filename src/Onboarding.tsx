/** One short step after sign in: a photo and a name. Skipping is allowed. */
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Easing, Image, Pressable, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { saveProfile } from './api';
import { useAuth } from './auth';
import { useTheme } from './theme';
import { pickProfilePhoto } from './photo';

const tap = () => { Haptics.selectionAsync().catch(() => undefined); };
const GREEN = '#0DB14B';

export function Onboarding({ onDone }: { onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const { session, patchUser } = useAuth();
  const { c } = useTheme();
  const [name, setName] = useState(session?.user.name || '');
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [fade]);

  const token = session?.token;

  const choosePhoto = (source: 'library' | 'camera') => {
    tap();
    pickProfilePhoto(source)
      .then(result => { if (result) setPhoto(result); })
      .catch(err => setError(err instanceof Error ? err.message : 'Could not open your photos.'));
  };

  const save = async (keepName: boolean) => {
    if (!token) { onDone(); return; }
    const wanted = keepName ? (session?.user.name || '') : name.trim();
    if (!keepName && !wanted) { setError('Type a name, or tap Keep Google name.'); return; }
    if (!photo && (keepName || wanted === (session?.user.name || ''))) { onDone(); return; }
    setBusy(true); setError('');
    try {
      const patch: { name?: string; photo?: string } = {};
      if (!keepName && wanted) patch.name = wanted;
      if (photo) patch.photo = photo;
      const res = await saveProfile(token, patch);
      patchUser({ name: res.user.name, avatarUrl: res.user.avatarUrl });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setBusy(false);
    }
  };

  const letter = (name || session?.user.name || session?.user.email || 'Z').slice(0, 1).toUpperCase();
  const shownPhoto = photo || session?.user.avatarUrl;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.root, { backgroundColor: c.bg, opacity: fade }]}>
      <StatusBar barStyle="light-content" />
      <View style={[styles.wrap, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 24 }]}>
        <Text style={[styles.title, { color: c.text }]}>Make it yours</Text>
        <Text style={[styles.sub, { color: c.sub }]}>Add a photo and a name. You can change them later in Settings.</Text>

        <Pressable
          onPress={() => Alert.alert('Profile photo', undefined, [
            { text: 'Choose from library', onPress: () => choosePhoto('library') },
            { text: 'Take a photo', onPress: () => choosePhoto('camera') },
            { text: 'Cancel', style: 'cancel' },
          ])}
          accessibilityLabel="Add photo"
          style={styles.avatarWrap}
        >
          {shownPhoto
            ? <Image source={{ uri: shownPhoto }} style={styles.avatar} />
            : <View style={[styles.avatar, { backgroundColor: GREEN }]}><Text style={styles.letter}>{letter}</Text></View>}
          <Text style={styles.addPhoto}>{shownPhoto ? 'Change photo' : 'Add photo'}</Text>
        </Pressable>

        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Your name"
          placeholderTextColor={c.sub}
          maxLength={60}
          style={[styles.input, { color: c.text, borderColor: c.border, backgroundColor: c.row }]}
          returnKeyType="done"
          accessibilityLabel="Your name"
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable onPress={() => { tap(); save(false); }} disabled={busy} style={[styles.primary, { opacity: busy ? 0.7 : 1 }]} accessibilityLabel="Save">
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Save</Text>}
        </Pressable>
        <Pressable onPress={() => { tap(); save(true); }} disabled={busy} style={[styles.secondary, { borderColor: c.border }]} accessibilityLabel="Keep Google name">
          <Text style={[styles.secondaryText, { color: c.text }]}>Keep Google name</Text>
        </Pressable>
        <Pressable onPress={() => { tap(); onDone(); }} style={styles.skip} accessibilityLabel="Skip">
          <Text style={[styles.skipText, { color: c.sub }]}>Skip for now</Text>
        </Pressable>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { zIndex: 40 },
  wrap: { flex: 1, paddingHorizontal: 24, justifyContent: 'center' },
  title: { fontSize: 30, fontWeight: '700', letterSpacing: -0.4, textAlign: 'center' },
  sub: { fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 8, marginBottom: 28 },
  avatarWrap: { alignSelf: 'center', alignItems: 'center', marginBottom: 24 },
  avatar: { width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center' },
  letter: { color: '#FFFFFF', fontSize: 40, fontWeight: '700' },
  addPhoto: { color: GREEN, fontSize: 15, fontWeight: '600', marginTop: 10 },
  input: { height: 52, borderRadius: 14, borderWidth: 1, paddingHorizontal: 14, fontSize: 17 },
  primary: { height: 52, borderRadius: 26, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center', marginTop: 18 },
  primaryText: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  secondary: { height: 52, borderRadius: 26, borderWidth: 1, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  secondaryText: { fontSize: 17, fontWeight: '600' },
  skip: { alignSelf: 'center', padding: 14 },
  skipText: { fontSize: 15 },
  error: { color: '#FF453A', fontSize: 14, lineHeight: 19, marginTop: 10 },
});
