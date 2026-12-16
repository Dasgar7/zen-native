/**
 * HTML card in the chat: a live preview of the page (real WebView, never a
 * blank placeholder), the full code below it with pencil (Edit) and copy
 * icons, and tap to open the full screen Preview / Code viewer.
 */
import React, { useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { WebView } from 'react-native-webview';
import { CodeBlock } from './Markdown';

export type HtmlFile = { name: string; title: string; content: string };

const PREVIEW_H = 190;

/** The card in the chat thread: live preview, full code, edit and copy. */
export function HtmlCard({ file, onOpen, onEdit }: { file: HtmlFile; token?: string; onOpen: () => void; onEdit?: (content: string) => void }) {
  return (
    <View style={styles.card}>
      <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open ${file.name} live preview`} style={styles.cardTop}>
        <View style={styles.previewBox} pointerEvents="none">
          <WebView
            originWhitelist={['*']}
            source={{ html: file.content }}
            style={styles.web}
            javaScriptEnabled
            domStorageEnabled
            scrollEnabled={false}
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            setSupportMultipleWindows={false}
            startInLoadingState
            renderLoading={() => (
              <View style={styles.loading}><ActivityIndicator size="small" color="#A1A1AA" /></View>
            )}
          />
          <View style={styles.badge}><Text style={styles.badgeText}>LIVE PREVIEW</Text></View>
        </View>
        <View style={styles.cardFooter}>
          <Text style={styles.fileName} numberOfLines={1}>{file.name}</Text>
          <Text style={styles.fileTitle} numberOfLines={1}>{file.title}</Text>
          <Text style={styles.fileHint}>Tap to open full preview</Text>
        </View>
      </Pressable>
      <View style={styles.codeArea}>
        <CodeBlock code={file.content} lang="html" onChange={onEdit} />
      </View>
    </View>
  );
}

/** Full screen: live WebView preview, code editor, Chat / Code switch. */
export function HtmlViewer({ file, onSave, onClose, startTab = 'preview' }: {
  file: HtmlFile;
  onSave: (content: string) => void;
  onClose: () => void;
  startTab?: 'preview' | 'code';
}) {
  const [draft, setDraft] = useState(file.content);
  const [tab, setTab] = useState<'preview' | 'code'>(startTab);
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
        <Pressable onPress={goChat} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close" style={styles.closeBtn}>
          <Text style={styles.closeText}>✕</Text>
        </Pressable>
        <Text style={styles.viewerTitle} numberOfLines={1}>{file.title || file.name}</Text>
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

      <View style={styles.tabsRow}>
        <Pressable onPress={showPreview} style={[styles.tab, tab === 'preview' && styles.tabOn]} accessibilityRole="button">
          <Text style={[styles.tabText, tab === 'preview' && styles.tabTextOn]}>Preview</Text>
        </Pressable>
        <Pressable onPress={() => setTab('code')} style={[styles.tab, tab === 'code' && styles.tabOn]} accessibilityRole="button">
          <Text style={[styles.tabText, tab === 'code' && styles.tabTextOn]}>Code</Text>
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
    alignSelf: 'stretch',
    marginTop: 8,
    marginBottom: 12,
    borderRadius: 18,
    backgroundColor: 'transparent',
  },
  cardTop: { borderRadius: 18, overflow: 'hidden', backgroundColor: '#141416', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.10)' },
  previewBox: { width: '100%', height: PREVIEW_H, backgroundColor: '#FFFFFF' },
  web: { flex: 1, backgroundColor: '#FFFFFF' },
  loading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  badge: { position: 'absolute', top: 10, left: 10, paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#E4E4E7', fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  cardFooter: { paddingHorizontal: 12, paddingTop: 9, paddingBottom: 10, gap: 3 },
  fileName: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  fileTitle: { color: '#8E8E93', fontSize: 13 },
  fileHint: { color: '#A1A1AA', fontSize: 12, fontWeight: '600', marginTop: 2 },
  codeArea: { marginTop: 10 },
  editRow: { marginTop: -6, marginBottom: 4 },
  editHint: { color: '#8E8E93', fontSize: 12 },

  viewer: { flex: 1, backgroundColor: '#0B0B0B' },
  viewerTop: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 8 },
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
  webLoading: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  codeWrap: { flex: 1, marginHorizontal: 12, marginBottom: 10 },
  code: { flex: 1, borderRadius: 16, backgroundColor: '#1E1E1E', color: '#D4D4D8', fontSize: 13, lineHeight: 19, padding: 14, fontFamily: 'Menlo' },
  codeBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, gap: 10 },
  codeHint: { flex: 1, color: '#8E8E93', fontSize: 13 },
  doneBtn: { paddingHorizontal: 18, height: 36, borderRadius: 18, backgroundColor: '#0DB14B', alignItems: 'center', justifyContent: 'center' },
  doneText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
});
