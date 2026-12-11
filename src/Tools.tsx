/** Tools: the connector grid. Connect with OAuth or a pasted key. */
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, Modal, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { SymbolView } from 'expo-symbols';
import Svg, { Path } from 'react-native-svg';
import { brandLogo, type BrandLogo } from './brandLogos';
import { ApiError, listConnectors, removeConnector, saveConnectorKey, startConnector, type ConnectorInfo } from './api';
import { useAuth } from './auth';
import { useTheme } from './theme';

const tap = () => { Haptics.selectionAsync().catch(() => undefined); };
const GREEN = '#0DB14B';

/** Connector ids whose logo key differs: gmail -> google, google-calendar -> googlecalendar. */
const LOGO_KEYS: Record<string, string> = {
  gmail: 'google',
  'google-calendar': 'googlecalendar',
  'google-drive': 'googledrive',
};

/** The one place that maps a connector id to its real brand logo. */
export const logoFor = (id: string): BrandLogo | undefined => brandLogo(LOGO_KEYS[id] || id);

/** The rounded tile with the real brand mark; the old glyph only when a logo is missing. */
function ConnectorTile({ id }: { id: string }) {
  const logo = logoFor(id);
  return (
    <View style={styles.icon}>
      {logo
        ? <Svg width={26} height={26} viewBox="0 0 24 24"><Path d={logo.path} fill={logo.color} /></Svg>
        : <Glyph ios="square.grid.2x2" android="▦" size={22} color="#F4F4F5" />}
    </View>
  );
}

function Glyph({ ios, android, size = 18, color = '#F4F4F5' }: { ios: string; android: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={ios as never} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 3, lineHeight: size + 2 }}>{android}</Text>;
}

async function openInBrowser(url: string) {
  const browser = WebBrowser as unknown as { openBrowserSession?: (u: string) => Promise<unknown> };
  if (typeof browser.openBrowserSession === 'function') {
    await browser.openBrowserSession(url);
    return;
  }
  await WebBrowser.openBrowserAsync(url);
}

export function ToolsScreen({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { c, scheme } = useTheme();
  const [items, setItems] = useState<ConnectorInfo[] | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [error, setError] = useState('');
  const [keyFor, setKeyFor] = useState<ConnectorInfo | null>(null);
  const [keyDraft, setKeyDraft] = useState('');

  const token = session?.token;

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const res = await listConnectors(token);
      setItems(res.connectors);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the tools.');
    }
  }, [token]);

  useEffect(() => { load(); }, [load]);

  const connect = useCallback(async (item: ConnectorInfo) => {
    tap();
    if (!token) return;
    if (item.kind === 'key') {
      setKeyDraft('');
      setKeyFor(item);
      return;
    }
    setBusy(item.id); setError('');
    try {
      const { url } = await startConnector(token, item.id);
      await openInBrowser(url);
      // The browser sends the user back here; wait for the server to have it.
      for (let i = 0; i < 30; i++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const res = await listConnectors(token);
        setItems(res.connectors);
        if (res.connectors.find(conn => conn.id === item.id)?.connected) break;
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not start the connection.');
    } finally {
      setBusy('');
    }
  }, [token]);

  const saveKey = useCallback(async () => {
    if (!token || !keyFor) return;
    const key = keyDraft.trim();
    if (!key) { setError('Paste a key first.'); return; }
    setBusy(keyFor.id); setError('');
    try {
      await saveConnectorKey(token, keyFor.id, key);
      setKeyFor(null);
      setKeyDraft('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the key.');
    } finally {
      setBusy('');
    }
  }, [token, keyFor, keyDraft, load]);

  const disconnect = useCallback((item: ConnectorInfo) => {
    tap();
    Alert.alert(`Remove ${item.name}?`, 'Zen will stop using this connection.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          if (!token) return;
          try {
            await removeConnector(token, item.id);
            await load();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not remove it.');
          }
        },
      },
    ]);
  }, [token, load]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <Pressable onPress={() => { tap(); onClose(); }} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} style={styles.back}>
          <Glyph ios="chevron.left" android="‹" size={22} color={c.text} />
        </Pressable>
        <Text style={[styles.title, { color: c.text }]}>Tools</Text>
        <View style={styles.back} />
      </View>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 40 }} showsVerticalScrollIndicator={false}>
        <Text style={[styles.lead, { color: c.sub }]}>
          Connect your apps. Zen can read them and do the tasks you allow. It asks before it sends or changes anything.
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {!items ? (
          <ActivityIndicator color={GREEN} style={{ marginTop: 40 }} />
        ) : (
          <View style={styles.grid}>
            {items.map(item => {
              const enabled = item.available && item.kind !== 'soon';
              const working = busy === item.id;
              return (
                <View key={item.id} style={[styles.card, { backgroundColor: c.row, borderColor: c.border }]}>
                  <ConnectorTile id={item.id} />
                  <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>{item.name}</Text>
                  {item.connected ? (
                    <>
                      <Text style={styles.connected}>Connected{item.account ? ` · ${item.account}` : ''}</Text>
                      <Pressable onPress={() => disconnect(item)} style={[styles.button, styles.removeButton, { borderColor: c.border }]} accessibilityLabel={`Remove ${item.name}`}>
                        <Text style={[styles.removeText, { color: c.sub }]}>Remove</Text>
                      </Pressable>
                    </>
                  ) : enabled ? (
                    <Pressable
                      onPress={() => connect(item)}
                      disabled={working}
                      style={[styles.button, { backgroundColor: GREEN, opacity: working ? 0.6 : 1 }]}
                      accessibilityLabel={`Connect ${item.name}`}
                    >
                      {working ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.buttonText}>Connect</Text>}
                    </Pressable>
                  ) : (
                    <Pressable disabled style={[styles.button, styles.soonButton, { borderColor: c.border }]} accessibilityLabel={`${item.name} is coming soon`}>
                      <Text style={[styles.soonText, { color: c.sub }]}>Soon</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      <Modal visible={!!keyFor} transparent animationType="fade" onRequestClose={() => setKeyFor(null)}>
        <View style={styles.overlay}>
          <View style={[styles.dialog, { backgroundColor: c.panel }]}>
            <Text style={[styles.dialogTitle, { color: c.text }]}>Connect {keyFor?.name}</Text>
            <Text style={[styles.dialogHint, { color: c.sub }]}>Paste an API key. It is stored on the Zen server only, never in the app.</Text>
            <TextInput
              autoFocus
              value={keyDraft}
              onChangeText={setKeyDraft}
              placeholder="Paste your key"
              placeholderTextColor={c.sub}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              style={[styles.input, { color: c.text, borderColor: c.border }]}
            />
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setKeyFor(null)} style={styles.dialogButton} accessibilityLabel="Cancel">
                <Text style={{ color: c.sub, fontSize: 16 }}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveKey} disabled={busy === keyFor?.id} style={[styles.dialogButton, { backgroundColor: GREEN }]} accessibilityLabel="Save key">
                {busy === keyFor?.id ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Save</Text>}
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
  lead: { fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 16 },
  error: { color: '#FF453A', fontSize: 14, marginBottom: 12, lineHeight: 19 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: { width: '47.5%', borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12, alignItems: 'center' },
  icon: { width: 52, height: 52, borderRadius: 14, backgroundColor: '#1C1C1E', alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  name: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
  connected: { fontSize: 12, color: GREEN, marginTop: 2, textAlign: 'center' },
  button: { marginTop: 10, height: 32, minWidth: 92, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  buttonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  removeButton: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth },
  removeText: { fontSize: 14, fontWeight: '600' },
  soonButton: { backgroundColor: 'transparent', borderWidth: StyleSheet.hairlineWidth },
  soonText: { fontSize: 14, fontWeight: '600' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: '100%', maxWidth: 380, borderRadius: 20, padding: 20 },
  dialogTitle: { fontSize: 18, fontWeight: '700' },
  dialogHint: { fontSize: 13, lineHeight: 18, marginTop: 6, marginBottom: 14 },
  input: { height: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, fontSize: 16 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 },
  dialogButton: { height: 40, minWidth: 84, paddingHorizontal: 16, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
