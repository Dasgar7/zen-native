/** Tools: the connector list. Connect with OAuth or a pasted key. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Keyboard, KeyboardAvoidingView, Linking, Modal, PanResponder, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { SymbolView } from 'expo-symbols';
import { BlurView } from 'expo-blur';
import Svg, { Path } from 'react-native-svg';
import { brandLogo, type BrandLogo } from './brandLogos';
import { FullColorLogo, hasFullColorLogo } from './brandFullColor';
import { PREVIEW_MODE } from './preview';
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

/** Connector id to the full-colour mark file. Gmail keeps its own red mark. */
const FULL_KEYS: Record<string, string> = {
  gmail: 'gmail',
  'google-calendar': 'googlecalendar',
  'google-drive': 'googledrive',
};
export const fullColorId = (id: string): string => FULL_KEYS[id] || id;

/** One grey line under each name: what Zen can do with that tool. */
const DESCRIPTIONS: Record<string, string> = {
  github: 'Read repos, issues and pull requests',
  gmail: 'Read and send email',
  'google-calendar': 'See and make events',
  'google-drive': 'Find files and documents',
  slack: 'Read channels and send messages',
  notion: 'Read and write pages',
  linear: 'Track issues and projects',
  jira: 'Manage issues and sprints',
  trello: 'Boards, lists and cards',
  asana: 'Tasks and projects',
  discord: 'Read servers and send messages',
  telegram: 'Read and send Telegram messages',
  youtube: 'Search videos and channels',
  x: 'Read posts and post',
  reddit: 'Read subreddits and post',
  dropbox: 'Find and save files',
  figma: 'Open designs and files',
  airtable: 'Read and edit records',
  supabase: 'Query your database',
  vercel: 'Deployments and projects',
  render: 'Services and deploys',
  codemagic: 'Builds and build files',
  huggingface: 'Models and datasets',
  spotify: 'Playlists and music',
  twilio: 'Send SMS and calls',
};

/** Three short lines for the sheet. */
const CAPABILITIES: Record<string, string[]> = {
  github: ['Read repositories and files', 'List issues and pull requests', 'Draft a comment or a review'],
  gmail: ['Find and read email', 'Draft and send a message', 'Label and archive threads'],
  'google-calendar': ['See your events', 'Create and move events', 'Find a free time'],
  'google-drive': ['Search files and folders', 'Read a document', 'Save a new file'],
  slack: ['Read channels', 'Send a message', 'Search the workspace'],
  notion: ['Read pages and databases', 'Write and update a page', 'Add a new entry'],
  linear: ['See issues and projects', 'Create and update issues', 'Track progress'],
  jira: ['See issues and sprints', 'Create and update issues', 'Move work along'],
  trello: ['See boards and lists', 'Add and move cards', 'Write a card note'],
  asana: ['See tasks and projects', 'Create and assign tasks', 'Update a task'],
  discord: ['Read servers and channels', 'Send a message', 'Find a past message'],
  telegram: ['Read your chats', 'Send a message', 'Share a file'],
  youtube: ['Search videos and channels', 'Read a video page', 'Save a link'],
  x: ['Read posts and replies', 'Write a post', 'Search a topic'],
  reddit: ['Read subreddits', 'Read a post and its replies', 'Write a post or comment'],
  dropbox: ['Find files and folders', 'Read a file', 'Save a new file'],
  figma: ['Open a design file', 'Read frames and text', 'List comments'],
  airtable: ['Read records', 'Add and edit records', 'Search a table'],
  supabase: ['Query your tables', 'Read rows', 'Run a safe change'],
  vercel: ['See projects', 'Check deployments', 'Read build logs'],
  render: ['See services', 'Check deploys', 'Read logs'],
  codemagic: ['See builds', 'Read build logs', 'Check build files'],
  huggingface: ['Find models', 'Find datasets', 'Read model cards'],
  spotify: ['See your playlists', 'Find music', 'Add a track'],
  twilio: ['Send an SMS', 'Check a message', 'Read a call log'],
};

function Glyph({ ios, android, size = 18, color = '#F4F4F5' }: { ios: string; android: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={ios as never} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 3, lineHeight: size + 2 }}>{android}</Text>;
}

/** Lift a very dark brand colour, so the mark still reads on the dark tile. */
function onDark(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  if (!Number.isFinite(lum) || lum >= 0.32) return hex;
  return `#${rgb.map(c => Math.round(c + (255 - c) * 0.45).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The rounded dark tile with the real brand mark. Brands with a multi-colour
 * mark use it; the others keep the single-colour path, and a plain glyph is
 * the last fallback.
 */
function ConnectorTile({ id, size = 52 }: { id: string; size?: number }) {
  const logo = logoFor(id);
  const full = fullColorId(id);
  const radius = Math.round(size * 0.27);
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: radius }]}>
      {hasFullColorLogo(full)
        ? <FullColorLogo id={full} size={Math.round(size * 0.54)} />
        : logo
          ? <Svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24"><Path d={logo.path} fill={onDark(logo.color)} /></Svg>
          : <Glyph ios="square.grid.2x2" android="▦" size={size * 0.42} color="#F4F4F5" />}
    </View>
  );
}

/**
 * Stand-in list for the screenshot build only: the preview session has no
 * server, so the page would otherwise show a spinner forever.
 */
const PREVIEW_ITEMS: ConnectorInfo[] = [
  { id: 'github', name: 'GitHub', kind: 'oauth', available: true, connected: false },
  { id: 'gmail', name: 'Gmail', kind: 'oauth', available: true, connected: false },
  { id: 'google-calendar', name: 'Google Calendar', kind: 'oauth', available: true, connected: false },
  { id: 'google-drive', name: 'Google Drive', kind: 'oauth', available: true, connected: false },
  { id: 'slack', name: 'Slack', kind: 'oauth', available: true, connected: false },
  { id: 'figma', name: 'Figma', kind: 'oauth', available: true, connected: false },
  { id: 'airtable', name: 'Airtable', kind: 'oauth', available: true, connected: false },
  { id: 'notion', name: 'Notion', kind: 'oauth', available: true, connected: false },
];

/**
 * Open the provider's sign-in page. Three ways, in order, so it always opens:
 * an in-app auth sheet, the in-app browser, then Safari itself.
 */
async function openInBrowser(url: string) {
  try {
    await WebBrowser.openAuthSessionAsync(url, 'zen://oauth');
    return;
  } catch { /* try the next way */ }
  try {
    await WebBrowser.openBrowserAsync(url);
    return;
  } catch { /* try the next way */ }
  try {
    await Linking.openURL(url);
  } catch {
    throw new Error('Zen could not open the sign-in page. Try again.');
  }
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
  const [sheetFor, setSheetFor] = useState<ConnectorInfo | null>(null);
  const [query, setQuery] = useState('');
  const [headerHeight, setHeaderHeight] = useState(52);
  const [keyboardUp, setKeyboardUp] = useState(false);

  const token = session?.token;

  // The search field must stay above the keyboard, so the page moves with it.
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setKeyboardUp(true));
    const hide = Keyboard.addListener(hideEvent, () => setKeyboardUp(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  const load = useCallback(async () => {
    if (PREVIEW_MODE) { setItems(PREVIEW_ITEMS); setError(''); return; }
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
      // The sign-in page opens now; when it closes, wait for the server to have it.
      await openInBrowser(url);
      for (let i = 0; i < 12; i++) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        const res = await listConnectors(token);
        setItems(res.connectors);
        if (res.connectors.find(conn => conn.id === item.id)?.connected) break;
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Could not start the connection.';
      setError(message);
      Alert.alert(item.name, message);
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

  const connected = useMemo(() => (items || []).filter(i => i.connected), [items]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items || [];
    if (!q) return list;
    return list.filter(i => i.name.toLowerCase().includes(q) || (DESCRIPTIONS[i.id] || '').toLowerCase().includes(q));
  }, [items, query]);

  const openSheet = useCallback((item: ConnectorInfo) => {
    tap();
    Keyboard.dismiss();
    setSheetFor(item);
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar barStyle={scheme === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={[styles.header, { paddingTop: insets.top + 6 }]} onLayout={e => setHeaderHeight(Math.round(e.nativeEvent.layout.height))}>
        <Pressable onPress={() => { tap(); onClose(); }} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} style={styles.back}>
          <Glyph ios="chevron.left" android="‹" size={22} color={c.text} />
        </Pressable>
        <Text style={[styles.title, { color: c.text }]}>Tools</Text>
        <View style={styles.back} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + headerHeight : 0}
      >
      <ScrollView
        // Room for the floating search field, so the last row is never covered.
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: insets.bottom + 124 }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScrollBeginDrag={Keyboard.dismiss}
      >
        <Text style={[styles.lead, { color: c.sub }]}>
          Connect your apps. Zen can read them and do the tasks you allow. It asks before it sends or changes anything.
        </Text>
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {!items ? (
          <ActivityIndicator color={GREEN} style={{ marginTop: 40 }} />
        ) : (
          <>
            {connected.length ? (
              <>
                <Text style={[styles.section, { color: c.sub }]}>Connected</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.connectedRow}>
                  {connected.map(item => (
                    <Pressable key={item.id} onPress={() => openSheet(item)} accessibilityLabel={item.name} style={({ pressed }) => [styles.connectedItem, pressed && { opacity: 0.7 }]}>
                      <View>
                        <ConnectorTile id={item.id} />
                        <View style={styles.dot} />
                      </View>
                      <Text style={[styles.connectedName, { color: c.sub }]} numberOfLines={1}>{item.name}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            ) : null}

            <Text style={[styles.section, { color: c.sub }]}>All tools</Text>
            <View>
              {filtered.map((item, index) => {
                const ready = item.available && item.kind !== 'soon';
                const working = busy === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => openSheet(item)}
                    accessibilityLabel={item.name}
                    style={({ pressed }) => [styles.row, index > 0 && styles.rowLine, pressed && { backgroundColor: c.rowPressed }]}
                  >
                    <ConnectorTile id={item.id} />
                    <View style={styles.rowText}>
                      <Text style={[styles.name, { color: c.text }]} numberOfLines={1}>{item.name}</Text>
                      <Text style={[styles.desc, { color: c.sub }]} numberOfLines={1}>{DESCRIPTIONS[item.id] || 'Connect this tool'}</Text>
                    </View>
                    {working ? (
                      <ActivityIndicator color={GREEN} />
                    ) : item.connected ? (
                      <View style={styles.check}><Glyph ios="checkmark" android="✓" size={15} color="#FFFFFF" /></View>
                    ) : ready ? (
                      <View style={[styles.plus, { borderColor: c.border }]}><Glyph ios="plus" android="+" size={15} color={c.sub} /></View>
                    ) : (
                      <View style={[styles.soon, { borderColor: c.border }]}><Text style={[styles.soonText, { color: c.sub }]}>Soon</Text></View>
                    )}
                  </Pressable>
                );
              })}
              {!filtered.length ? <Text style={[styles.empty, { color: c.sub }]}>No tool matches “{query.trim()}”.</Text> : null}
            </View>
          </>
        )}
      </ScrollView>

      {/* Search pill, floating above the home bar or just above the keyboard */}
      <View style={[styles.searchWrap, { bottom: keyboardUp ? 12 : insets.bottom + 12 }]}>
        <BlurView tint="dark" intensity={40} style={styles.searchPill}>
          <Glyph ios="magnifyingglass" android="⌕" size={17} color={c.sub} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search tools"
            placeholderTextColor={c.sub}
            autoCapitalize="none"
            autoCorrect={false}
            style={[styles.searchInput, { color: c.text }]}
            accessibilityLabel="Search tools"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityLabel="Clear search">
              <Glyph ios="xmark.circle.fill" android="✕" size={17} color={c.sub} />
            </Pressable>
          ) : null}
        </BlurView>
      </View>
      </KeyboardAvoidingView>

      <ToolSheet
        item={sheetFor}
        busy={busy}
        onClose={() => setSheetFor(null)}
        onConnect={item => { setSheetFor(null); connect(item); }}
        onRemove={item => { setSheetFor(null); disconnect(item); }}
      />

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

/** Bottom sheet with the tool details and one wide action button. */
function ToolSheet({ item, busy, onClose, onConnect, onRemove }: {
  item: ConnectorInfo | null;
  busy: string;
  onClose: () => void;
  onConnect: (item: ConnectorInfo) => void;
  onRemove: (item: ConnectorInfo) => void;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => { if (item) slide.setValue(0); }, [item, slide]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, g) => g.dy > 6 && Math.abs(g.dy) > Math.abs(g.dx),
    onPanResponderMove: (_, g) => { if (g.dy > 0) slide.setValue(g.dy); },
    onPanResponderRelease: (_, g) => {
      if (g.dy > 90 || g.vy > 0.6) {
        Animated.timing(slide, { toValue: 420, duration: 160, useNativeDriver: true }).start(() => onClose());
      } else {
        Animated.spring(slide, { toValue: 0, stiffness: 300, damping: 30, useNativeDriver: true }).start();
      }
    },
  }), [slide, onClose]);

  if (!item) return null;
  const ready = item.available && item.kind !== 'soon';
  const working = busy === item.id;
  const lines = CAPABILITIES[item.id] || ['Read your data', 'Do the tasks you allow', 'Ask before it changes anything'];

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.sheetWrap}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
        <Animated.View style={[styles.sheet, { paddingBottom: insets.bottom + 20, transform: [{ translateY: slide }] }]} {...pan.panHandlers}>
          <View style={styles.grabber} />
          <View style={styles.sheetHead}>
            <ConnectorTile id={item.id} size={64} />
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetName}>{item.name}</Text>
              <Text style={styles.sheetDesc}>{DESCRIPTIONS[item.id] || 'Connect this tool'}</Text>
            </View>
          </View>

          <View style={styles.sheetLines}>
            {lines.slice(0, 3).map(line => (
              <View key={line} style={styles.sheetLine}>
                <View style={styles.sheetDot} />
                <Text style={styles.sheetLineText}>{line}</Text>
              </View>
            ))}
          </View>

          {item.connected ? (
            <Pressable onPress={() => onRemove(item)} style={[styles.wide, styles.removeWide]} accessibilityLabel={`Remove ${item.name}`}>
              <Text style={styles.removeWideText}>Remove</Text>
            </Pressable>
          ) : ready ? (
            <Pressable onPress={() => onConnect(item)} disabled={working} style={[styles.wide, { backgroundColor: GREEN, opacity: working ? 0.6 : 1 }]} accessibilityLabel={`Connect ${item.name}`}>
              {working ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.buttonText}>Connect</Text>}
            </Pressable>
          ) : (
            <View style={[styles.wide, styles.soonWide]}>
              <Text style={styles.soonWideText}>Soon</Text>
            </View>
          )}
          <Text style={[styles.sheetNote, { color: c.sub }]}>Zen asks before it sends or changes anything.</Text>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 10 },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600' },
  lead: { fontSize: 14, lineHeight: 20, marginTop: 6, marginBottom: 8 },
  error: { color: '#FF453A', fontSize: 14, marginBottom: 12, lineHeight: 19 },

  section: { fontSize: 13, fontWeight: '600', letterSpacing: 0.2, marginTop: 22, marginBottom: 10 },
  connectedRow: { gap: 14, paddingBottom: 4, paddingRight: 8 },
  connectedItem: { width: 60, alignItems: 'center' },
  connectedName: { fontSize: 11, marginTop: 6, textAlign: 'center' },
  dot: { position: 'absolute', right: -1, bottom: -1, width: 12, height: 12, borderRadius: 6, backgroundColor: GREEN, borderWidth: 2, borderColor: '#000000' },

  row: { height: 72, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 4, borderRadius: 12 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.08)' },
  rowText: { flex: 1 },
  name: { fontSize: 17, fontWeight: '600' },
  desc: { fontSize: 13, marginTop: 3 },
  // A hairline edge and a slightly lifted face keep dark brand marks readable.
  tile: { backgroundColor: '#232326', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  plus: { width: 28, height: 28, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  check: { width: 28, height: 28, borderRadius: 14, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
  soon: { height: 24, paddingHorizontal: 10, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  soonText: { fontSize: 12, fontWeight: '600' },
  empty: { fontSize: 14, marginTop: 18 },

  searchWrap: { position: 'absolute', left: 16, right: 16 },
  searchPill: { height: 48, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(28,28,30,0.55)' },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 0 },

  sheetWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { backgroundColor: '#0B0B0B', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 22, paddingTop: 10 },
  grabber: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.22)', marginBottom: 18 },
  sheetHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  sheetName: { color: '#F4F4F5', fontSize: 22, fontWeight: '700' },
  sheetDesc: { color: '#8E8E93', fontSize: 14, marginTop: 4 },
  sheetLines: { marginTop: 20, gap: 12 },
  sheetLine: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sheetDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: GREEN },
  sheetLineText: { color: '#D4D4D8', fontSize: 15 },
  wide: { marginTop: 24, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  removeWide: { backgroundColor: 'rgba(255,69,58,0.16)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,69,58,0.5)' },
  removeWideText: { color: '#FF453A', fontSize: 17, fontWeight: '600' },
  soonWide: { backgroundColor: 'rgba(255,255,255,0.08)' },
  soonWideText: { color: '#8E8E93', fontSize: 17, fontWeight: '600' },
  sheetNote: { fontSize: 12, textAlign: 'center', marginTop: 12 },

  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  dialog: { width: '100%', maxWidth: 380, borderRadius: 20, padding: 20 },
  dialogTitle: { fontSize: 18, fontWeight: '700' },
  dialogHint: { fontSize: 13, lineHeight: 18, marginTop: 6, marginBottom: 14 },
  input: { height: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, fontSize: 16 },
  dialogActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 16 },
  dialogButton: { height: 40, minWidth: 84, paddingHorizontal: 16, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
