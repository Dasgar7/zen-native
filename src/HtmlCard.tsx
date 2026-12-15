/**
 * HTML preview card, like a file card in Grok.
 *
 * When an answer holds a full HTML page, the server also sends it as a file.
 * The card in the chat shows a preview picture made by GNX Image 1.0 (our own
 * model, cached per file). Tap it and the page opens in an in-app WebView with
 * two tabs, Preview and Code. The code can be edited and the preview follows.
 * A switch at the top goes back to Chat.
 */
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator, Image, Linking, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { WebView } from 'react-native-webview';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { generateImage, imageUri, type ZenImage } from './imageapi';

export type HtmlFile = { name: string; title: string; content: string };

const THUMB_W = 512;
const THUMB_H = 320;

const hashOf = (text: string) => {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

/** The main colours of the page, so the picture matches it. */
function mainColors(css: string): string[] {
  const counts = new Map<string, number>();
  for (const raw of css.match(/#[0-9a-fA-F]{6}\b/g) || []) {
    const color = raw.toLowerCase();
    if (color === '#ffffff' || color === '#000000') continue;
    counts.set(color, (counts.get(color) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(entry => entry[0]);
}

/** The prompt for GNX Image 1.0: what the page is and its main colours. */
export function thumbPrompt(file: HtmlFile): string {
  const colors = mainColors(file.content);
  const title = (file.title || 'a web page').slice(0, 60);
  return `Flat modern website preview card for "${title}", main colours ${colors.length ? colors.join(' and ') : 'dark blue and white'}, clean layout, soft light, no words`;
}

const STORE_PREFIX = 'zen.html.thumb.';

/** One preview picture per page, made once by GNX Image 1.0 and then cached. */
function useThumb(file: HtmlFile, token: string): { image: ZenImage | null; failed: boolean } {
  const [image, setImage] = useState<ZenImage | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!token || !file.content) return;
    const key = `${STORE_PREFIX}${hashOf(file.content)}`;
    (async () => {
      try {
        const saved = await AsyncStorage.getItem(key);
        if (saved && alive) {
          const parsed = JSON.parse(saved) as ZenImage;
          if (parsed && parsed.path) { setImage(parsed); return; }
        }
      } catch { /* make a new one */ }
      try {
        const made = await generateImage(token, thumbPrompt(file), { width: THUMB_W, height: THUMB_H });
        if (!alive) return;
        setImage(made);
        AsyncStorage.setItem(key, JSON.stringify(made)).catch(() => undefined);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [file, token]);
  return { image, failed };
}

/** The card in the chat thread: preview picture, file name and title. */
export function HtmlCard({ file, token, onOpen }: { file: HtmlFile; token: string; onOpen: () => void }) {
  const { image, failed } = useThumb(file, token);
  return (
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Open ${file.name}`}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
    >
      <View style={styles.thumbWrap}>
        {image ? (
          <Image source={{ uri: imageUri(image, token) }} style={styles.thumb} resizeMode="cover" />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty]}>
            {failed ? (
              <Text style={styles.thumbNote}>Preview picture is not ready</Text>
            ) : (
              <ActivityIndicator size="small" color="#A1A1AA" />
            )}
          </View>
        )}
        <View style={styles.thumbBadge}><Text style={styles.thumbBadgeText}>HTML</Text></View>
      </View>
      <View style={styles.cardFooter}>
        <Text style={styles.fileName} numberOfLines={1}>{file.name}</Text>
        <Text style={styles.fileTitle} numberOfLines={1}>{file.title}</Text>
        <Text style={styles.fileHint}>Preview · Code</Text>
      </View>
    </Pressable>
  );
}

/** Full screen: live WebView preview, code editor, Chat / Code switch. */
export function HtmlViewer({ file, onSave, onClose }: {
  file: HtmlFile;
  /** Keeps the edits with the message, so the card and a reopen see them. */
  onSave: (content: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(file.content);
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [renderKey, setRenderKey] = useState(0);
  const [copied, setCopied] = useState(false);

  const showPreview = () => { setTab('preview'); setRenderKey(n => n + 1); };
  const openInBrowser = () => {
    Linking.openURL(`data:text/html;charset=utf-8,${encodeURIComponent(draft)}`).catch(() => undefined);
  };
  const copyCode = () => {
    Clipboard.setStringAsync(draft).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  const goChat = () => { onSave(draft); onClose(); };

  return (
    <View style={styles.viewer}>
      <View style={styles.viewerTop}>
        <View style={styles.switch}>
          <Pressable onPress={goChat} style={styles.switchSide} accessibilityRole="button" accessibilityLabel="Back to chat">
            <Text style={styles.switchText}>Chat</Text>
          </Pressable>
          <View style={[styles.switchSide, styles.switchOn]}>
            <Text style={[styles.switchText, styles.switchTextOn]}>Code</Text>
          </View>
        </View>
        <Text style={styles.viewerTitle} numberOfLines={1}>{file.title || file.name}</Text>
        <Pressable onPress={goChat} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.closeBtn}>
          <Text style={styles.closeText}>✕</Text>
        </Pressable>
      </View>

      <View style={styles.tabsRow}>
        <Pressable onPress={showPreview} style={[styles.tab, tab === 'preview' && styles.tabOn]} accessibilityRole="button">
          <Text style={[styles.tabText, tab === 'preview' && styles.tabTextOn]}>Preview</Text>
        </Pressable>
        <Pressable onPress={() => setTab('code')} style={[styles.tab, tab === 'code' && styles.tabOn]} accessibilityRole="button">
          <Text style={[styles.tabText, tab === 'code' && styles.tabTextOn]}>Code</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable onPress={copyCode} hitSlop={6} style={styles.actionBtn} accessibilityRole="button" accessibilityLabel="Copy code">
          <Text style={styles.actionText}>{copied ? 'Copied' : 'Copy'}</Text>
        </Pressable>
        <Pressable onPress={() => { Share.share({ message: draft }).catch(() => undefined); }} hitSlop={6} style={styles.actionBtn} accessibilityRole="button" accessibilityLabel="Share">
          <Text style={styles.actionText}>Share</Text>
        </Pressable>
        <Pressable onPress={openInBrowser} hitSlop={6} style={styles.actionBtn} accessibilityRole="button" accessibilityLabel="Open in browser">
          <Text style={styles.actionText}>Open</Text>
        </Pressable>
      </View>

      {tab === 'preview' ? (
        <View style={styles.previewWrap}>
          <WebView
            key={renderKey}
            originWhitelist={['*']}
            source={{ html: draft }}
            style={styles.web}
            javaScriptEnabled
            domStorageEnabled
            setSupportMultipleWindows={false}
            startInLoadingState
            renderLoading={() => (
              <View style={styles.webLoading}><ActivityIndicator size="small" color="#A1A1AA" /></View>
            )}
          />
        </View>
      ) : (
        <View style={styles.codeWrap}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            textAlignVertical="top"
            style={styles.code}
            accessibilityLabel="HTML code"
          />
          <View style={styles.codeBar}>
            <Text style={styles.codeHint}>Edit the HTML, then open Preview.</Text>
            <Pressable onPress={showPreview} style={styles.doneBtn} accessibilityRole="button" accessibilityLabel="Show preview">
              <Text style={styles.doneText}>Preview</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'flex-start',
    width: 260,
    marginTop: 8,
    marginBottom: 12,
    borderRadius: 20,
    backgroundColor: '#141416',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.10)',
    overflow: 'hidden',
  },
  thumbWrap: { width: 260, height: 150, backgroundColor: '#1C1C1F' },
  thumb: { width: '100%', height: '100%' },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
  thumbNote: { color: '#8E8E93', fontSize: 13 },
  thumbBadge: { position: 'absolute', top: 10, left: 10, paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  thumbBadgeText: { color: '#E4E4E7', fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  cardFooter: { paddingHorizontal: 12, paddingTop: 9, paddingBottom: 10, gap: 3 },
  fileName: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  fileTitle: { color: '#8E8E93', fontSize: 13 },
  fileHint: { color: '#A1A1AA', fontSize: 12, fontWeight: '600', marginTop: 2 },

  viewer: { flex: 1, backgroundColor: '#0B0B0B' },
  viewerTop: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 8 },
  switch: { flexDirection: 'row', backgroundColor: '#1C1C1E', borderRadius: 14, padding: 3 },
  switchSide: { paddingHorizontal: 12, height: 30, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  switchOn: { backgroundColor: '#2A2A2E' },
  switchText: { color: '#A1A1AA', fontSize: 14, fontWeight: '600' },
  switchTextOn: { color: '#F4F4F5' },
  viewerTitle: { flex: 1, color: '#F4F4F5', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  closeBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#1C1C1E', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  tabsRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingBottom: 8 },
  tab: { paddingHorizontal: 14, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#141416' },
  tabOn: { backgroundColor: '#26262A' },
  tabText: { color: '#A1A1AA', fontSize: 14, fontWeight: '600' },
  tabTextOn: { color: '#F4F4F5' },
  actionBtn: { paddingHorizontal: 10, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#141416' },
  actionText: { color: '#D4D4D8', fontSize: 13, fontWeight: '600' },
  previewWrap: { flex: 1, marginHorizontal: 12, marginBottom: 10, borderRadius: 18, overflow: 'hidden', backgroundColor: '#FFFFFF' },
  web: { flex: 1, backgroundColor: '#FFFFFF' },
  webLoading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  codeWrap: { flex: 1, marginHorizontal: 12, marginBottom: 10 },
  code: { flex: 1, borderRadius: 16, backgroundColor: '#141416', color: '#E4E4E7', fontSize: 13, lineHeight: 19, padding: 14, fontFamily: 'Menlo' },
  codeBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, gap: 10 },
  codeHint: { flex: 1, color: '#8E8E93', fontSize: 13 },
  doneBtn: { paddingHorizontal: 18, height: 36, borderRadius: 18, backgroundColor: '#0DB14B', alignItems: 'center', justifyContent: 'center' },
  doneText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
