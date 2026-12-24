/** Settings: account, phone, appearance, about, sign out. */
import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator, Alert, Image, Linking, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import Constants from 'expo-constants';
import { API_BASE } from './env';
import { saveProfile } from './api';
import { useAuth } from './auth';
import { useTheme, type ThemePreference } from './theme';
import { pickProfilePhoto } from './photo';
import { saveAvatarData } from './avatar';
import { GlassCircleButton } from '../NativeControls';

const tap = () => { Haptics.selectionAsync().catch(() => undefined); };
const APP_VERSION = Constants.expoConfig?.version || '1.0.0';
const GREEN = '#0DB14B';
const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'Match device' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

function Glyph({ ios, android, size = 18, color = '#F4F4F5' }: { ios: string; android: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={ios as never} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 3, lineHeight: size + 2 }}>{android}</Text>;
}

export function SettingsScreen({ onClose, onSignOut, onChangePhone }: {
  onClose: () => void;
  onSignOut: () => void;
  onChangePhone: () => void;
}) {
  const insets = useSafeAreaInsets();
  const { session, patchUser } = useAuth();
  const { c, scheme, preference, setPreference } = useTheme();
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [photoDraft, setPhotoDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const user = session?.user;
  const token = session?.token;
  const letter = (user?.name || user?.email || user?.phone || 'Z').slice(0, 1).toUpperCase();

  const saveName = useCallback(async () => {
    const name = nameDraft.trim();
    if (!name) { setError('Type a name first.'); return; }
    if (!token) return;
    setBusy(true); setError('');
    try {
      const res = await saveProfile(token, { name });
      patchUser({ name: res.user.name });
      setEditingName(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the name.');
    } finally {
      setBusy(false);
    }
  }, [nameDraft, token, patchUser]);

  const pickPhoto = useCallback((source: 'library' | 'camera') => {
    tap();
    pickProfilePhoto(source)
      .then(data => { if (data) setPhotoDraft(data); })
      .catch(err => setError(err instanceof Error ? err.message : 'Could not open your photos.'));
  }, []);

  const savePhoto = useCallback(async () => {
    if (!photoDraft || !token) return;
    setBusy(true); setError('');
    try {
      const res = await saveProfile(token, { photo: photoDraft });
      // Keep a local copy and a backup, so the photo shows offline too.
      if (session?.user.id) await saveAvatarData(session.user.id, photoDraft);
      patchUser({ avatarUrl: res.user.avatarUrl });
      setPhotoDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the photo.');
    } finally {
      setBusy(false);
    }
  }, [photoDraft, token, patchUser]);

  const confirmSignOut = () => {
    tap();
    Alert.alert('Sign out of Zen?', 'You can sign in again at any time.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: onSignOut },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <GlassCircleButton systemImage="chevron.left" glyph="‹" label="Back" size={40} iconSize={18} color={c.text} onPress={onClose} />
        <Text style={[styles.title, { color: c.text }]}>Settings</Text>
        <View style={styles.back} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Text style={[styles.section, { color: c.sub }]}>Account</Text>
        <View style={[styles.group, { backgroundColor: c.row, borderColor: c.border }]}>
          <Pressable
            onPress={() => {
              tap();
              Alert.alert('Profile photo', undefined, [
                { text: 'Choose from library', onPress: () => pickPhoto('library') },
                { text: 'Take a photo', onPress: () => pickPhoto('camera') },
                { text: 'Cancel', style: 'cancel' },
              ]);
            }}
            accessibilityLabel="Change profile photo"
            style={({ pressed }) => [styles.accountRow, pressed && { opacity: 0.7 }]}
          >
            {user?.avatarUrl
              ? <Image source={{ uri: user.avatarUrl }} style={styles.avatar} />
              : <View style={[styles.avatar, { backgroundColor: GREEN }]}><Text style={styles.avatarLetter}>{letter}</Text></View>}
            <View style={{ flex: 1 }}>
              <Text style={[styles.accountName, { color: c.text }]} numberOfLines={1}>{user?.name || 'Add your name'}</Text>
              <Text style={[styles.accountHint, { color: c.sub }]}>Tap to change your photo</Text>
            </View>
            <Glyph ios="camera" android="◉" size={18} color={c.sub} />
          </Pressable>

          <View style={[styles.separator, { backgroundColor: c.border }]} />

          <Pressable
            onPress={() => { tap(); setNameDraft(user?.name || ''); setEditingName(true); }}
            accessibilityLabel="Change name"
            style={({ pressed }) => [styles.row, { backgroundColor: c.row }, pressed && { backgroundColor: c.rowPressed }]}
          >
            <Text style={[styles.rowLabel, { color: c.text }]}>Name</Text>
            <Text style={[styles.rowValue, { color: c.sub }]} numberOfLines={1}>{user?.name || 'Not set'}</Text>
            <Glyph ios="chevron.right" android="›" size={14} color={c.sub} />
          </Pressable>

          {user?.email ? (
            <>
              <View style={[styles.separator, { backgroundColor: c.border }]} />
              <View style={[styles.row, { backgroundColor: c.row }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowLabel, { color: c.sub }]}>Email</Text>
                  <Text style={[styles.note, { color: c.sub }]}>From your Google account</Text>
                </View>
                <Text style={[styles.rowValue, { color: c.sub }]} numberOfLines={1}>{user.email}</Text>
              </View>
            </>
          ) : null}
        </View>

        <Text style={[styles.section, { color: c.sub }]}>Phone</Text>
        <View style={[styles.group, { backgroundColor: c.row, borderColor: c.border }]}>
          <View style={[styles.row, { backgroundColor: c.row }]}>
            <Text style={[styles.rowLabel, { color: c.text }]}>Number</Text>
            <Text style={[styles.rowValue, { color: c.sub }]} numberOfLines={1}>{user?.phone || 'Not linked'}</Text>
          </View>
          <View style={[styles.separator, { backgroundColor: c.border }]} />
          <Pressable onPress={() => { tap(); onChangePhone(); }} style={({ pressed }) => [styles.row, { backgroundColor: c.row }, pressed && { backgroundColor: c.rowPressed }]} accessibilityLabel="Change phone number">
            <Text style={[styles.rowLabel, { color: GREEN }]}>{user?.phone ? 'Change number' : 'Add a number'}</Text>
            <Glyph ios="chevron.right" android="›" size={14} color={c.sub} />
          </Pressable>
        </View>

        <Text style={[styles.section, { color: c.sub }]}>Appearance</Text>
        <View style={[styles.group, { backgroundColor: c.row, borderColor: c.border }]}>
          <View style={styles.themeRow}>
            {THEME_OPTIONS.map(option => {
              const active = preference === option.value;
              return (
                <Pressable
                  key={option.value}
                  onPress={() => { tap(); setPreference(option.value); }}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityState={{ selected: active }}
                  style={[styles.themePill, { backgroundColor: active ? GREEN : 'transparent', borderColor: active ? GREEN : c.border }]}
                >
                  <Text numberOfLines={1} style={[styles.themeText, { color: active ? '#FFFFFF' : c.text }]}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <Text style={[styles.section, { color: c.sub }]}>About</Text>
        <View style={[styles.group, { backgroundColor: c.row, borderColor: c.border }]}>
          <View style={[styles.row, { backgroundColor: c.row }]}>
            <Text style={[styles.rowLabel, { color: c.text }]}>Version</Text>
            <Text style={[styles.rowValue, { color: c.sub }]}>{APP_VERSION}</Text>
          </View>
          <View style={[styles.separator, { backgroundColor: c.border }]} />
          <Pressable onPress={() => { tap(); Linking.openURL(`${API_BASE}/privacy`).catch(() => undefined); }} style={({ pressed }) => [styles.row, { backgroundColor: c.row }, pressed && { backgroundColor: c.rowPressed }]}>
            <Text style={[styles.rowLabel, { color: c.text }]}>Privacy Policy</Text>
            <Glyph ios="arrow.up.right" android="↗" size={14} color={c.sub} />
          </Pressable>
          <View style={[styles.separator, { backgroundColor: c.border }]} />
          <Pressable onPress={() => { tap(); Linking.openURL(`${API_BASE}/terms`).catch(() => undefined); }} style={({ pressed }) => [styles.row, { backgroundColor: c.row }, pressed && { backgroundColor: c.rowPressed }]}>
            <Text style={[styles.rowLabel, { color: c.text }]}>Terms of Service</Text>
            <Glyph ios="arrow.up.right" android="↗" size={14} color={c.sub} />
          </Pressable>
        </View>

        <View style={[styles.group, { backgroundColor: c.row, borderColor: c.border, marginTop: 24 }]}>
          <Pressable onPress={confirmSignOut} style={({ pressed }) => [styles.row, { backgroundColor: c.row }, pressed && { backgroundColor: c.rowPressed }]} accessibilityLabel="Sign out">
            <Text style={styles.signOut}>Sign out</Text>
          </Pressable>
        </View>
      </ScrollView>

      {/* Name editor */}
      <Modal visible={editingName} transparent animationType="fade" onRequestClose={() => setEditingName(false)}>
        <View style={styles.overlay}>
          <View style={[styles.dialog, { backgroundColor: c.panel }]}>
            <Text style={[styles.dialogTitle, { color: c.text }]}>Your name</Text>
            <TextInput
              autoFocus
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="Your name"
              placeholderTextColor={c.sub}
              maxLength={60}
              style={[styles.input, { color: c.text, borderColor: c.border }]}
              returnKeyType="done"
              onSubmitEditing={saveName}
            />
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setEditingName(false)} style={styles.dialogButton} accessibilityLabel="Cancel">
                <Text style={[styles.dialogCancel, { color: c.sub }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveName} disabled={busy} style={[styles.dialogButton, styles.dialogSave]} accessibilityLabel="Save name">
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.dialogSaveText}>Save</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Photo preview */}
      <Modal visible={!!photoDraft} transparent animationType="fade" onRequestClose={() => setPhotoDraft(null)}>
        <View style={styles.overlay}>
          <View style={[styles.dialog, { backgroundColor: c.panel }]}>
            <Text style={[styles.dialogTitle, { color: c.text }]}>New photo</Text>
            {photoDraft ? <Image source={{ uri: photoDraft }} style={styles.preview} /> : null}
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setPhotoDraft(null)} style={styles.dialogButton} accessibilityLabel="Cancel">
                <Text style={[styles.dialogCancel, { color: c.sub }]}>Cancel</Text>
              </Pressable>
              <Pressable onPress={savePhoto} disabled={busy} style={[styles.dialogButton, styles.dialogSave]} accessibilityLabel="Save photo">
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.dialogSaveText}>Save</Text>}
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10 },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  section: { fontSize: 13, fontWeight: '600', marginTop: 22, marginBottom: 8, marginLeft: 12, textTransform: 'uppercase' },
  group: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  accountRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  avatar: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#FFFFFF', fontSize: 22, fontWeight: '700' },
  accountName: { fontSize: 17, fontWeight: '600' },
  accountHint: { fontSize: 13, marginTop: 2 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 14 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 14, minHeight: 48 },
  rowLabel: { fontSize: 16 },
  rowValue: { fontSize: 15, flexShrink: 1, textAlign: 'right' },
  note: { fontSize: 12, marginTop: 2 },
  themeRow: { flexDirection: 'row', gap: 8, padding: 12 },
  themePill: { flex: 1, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  themeText: { fontSize: 14, fontWeight: '600' },
  signOut: { fontSize: 16, fontWeight: '600', color: '#FF453A' },
  error: { color: '#FF453A', fontSize: 14, marginTop: 12, lineHeight: 19 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: '100%', maxWidth: 360, borderRadius: 20, padding: 20 },
  dialogTitle: { fontSize: 18, fontWeight: '700', marginBottom: 14 },
  input: { height: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, fontSize: 17 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 16 },
  dialogButton: { height: 40, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 20, minWidth: 84 },
  dialogCancel: { fontSize: 16 },
  dialogSave: { backgroundColor: GREEN },
  dialogSaveText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  preview: { width: 160, height: 160, borderRadius: 80, alignSelf: 'center', backgroundColor: '#222' },
});
