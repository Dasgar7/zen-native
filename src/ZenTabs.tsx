/**
 * Claude-style floating iOS 26 Liquid Glass bottom tab bar (Chat | Generate | View),
 * plus the Generate and View pages.
 */
import React, { useState } from 'react';
import {
  ActivityIndicator, Image, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SymbolView } from 'expo-symbols';
import { GlassSurface } from './NativeGlass';
import { generateImage, imageUri, ImageApiError, type ZenImage } from './imageapi';
import type { ChatMessage } from './chat';
import type { HtmlFile } from './HtmlCard';

export type ZenTab = 'chat' | 'generate' | 'view';

const TABS: { id: ZenTab; label: string; icon: string; activeIcon: string }[] = [
  { id: 'chat', label: 'Chat', icon: 'bubble.left.and.bubble.right', activeIcon: 'bubble.left.and.bubble.right.fill' },
  { id: 'generate', label: 'Generate', icon: 'sparkles', activeIcon: 'sparkles' },
  { id: 'view', label: 'View', icon: 'square.stack', activeIcon: 'square.stack.fill' },
];

export const TAB_BAR_HEIGHT = 62;

/** Floating glass capsule with a soft active pill behind the selected tab. */
export function GlassTabBar({ tab, onChange, bottom }: { tab: ZenTab; onChange: (t: ZenTab) => void; bottom: number }) {
  return (
    <View pointerEvents="box-none" style={[styles.tabWrap, { bottom }]}>
      <GlassSurface radius={TAB_BAR_HEIGHT / 2} style={styles.tabBar}>
        {TABS.map(t => {
          const active = t.id === tab;
          const color = active ? '#FFFFFF' : '#8E8E93';
          return (
            <Pressable
              key={t.id}
              onPress={() => { Keyboard.dismiss(); onChange(t.id); }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={t.label}
              style={styles.tabItem}
            >
              {active ? <View pointerEvents="none" style={styles.tabActivePill} /> : null}
              <SymbolView name={(active ? t.activeIcon : t.icon) as any} size={22} tintColor={color} />
              <Text style={[styles.tabLabel, { color, fontWeight: active ? '600' : '500' }]}>{t.label}</Text>
            </Pressable>
          );
        })}
      </GlassSurface>
    </View>
  );
}

const STYLES: { label: string; suffix: string; size?: { width: number; height: number } }[] = [
  { label: 'Auto', suffix: '' },
  { label: 'Photo', suffix: ', photorealistic, natural light, high detail' },
  { label: 'Illustration', suffix: ', clean digital illustration, soft colors' },
  { label: 'Anime', suffix: ', anime style, vibrant, detailed background' },
  { label: '3D', suffix: ', 3D render, soft studio lighting' },
  { label: 'Wide', suffix: '', size: { width: 1344, height: 768 } },
];

export function GenerateScreen({ token, top, bottom, items, onMade, onOpen }: {
  token: string; top: number; bottom: number;
  items: ZenImage[];
  onMade: (img: ZenImage) => void;
  onOpen: (img: ZenImage) => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const make = async () => {
    const text = prompt.trim();
    if (!text || busy) return;
    Keyboard.dismiss();
    setBusy(true); setError('');
    try {
      const s = STYLES[style];
      const img = await generateImage(token, text + s.suffix, s.size);
      onMade(img);
    } catch (err) {
      setError(err instanceof ImageApiError && err.code === 'image_offline'
        ? 'GNX Image is still learning this one'
        : err instanceof Error ? err.message : 'Zen could not make a picture now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={{ paddingTop: top + 8, paddingBottom: bottom + 16, paddingHorizontal: 18 }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      <Text style={styles.pageTitle}>Generate</Text>
      <Text style={styles.pageSub}>Describe a picture and Zen will make it.</Text>
      <GlassSurface radius={24} interactive style={styles.promptBox}>
        <TextInput
          value={prompt}
          onChangeText={setPrompt}
          placeholder="Describe an image"
          placeholderTextColor="#8E8E93"
          multiline
          style={styles.promptInput}
          keyboardAppearance="dark"
          accessibilityLabel="Describe an image"
        />
        <Pressable onPress={make} disabled={!prompt.trim() || busy} style={[styles.makeBtn, (!prompt.trim() || busy) && { opacity: 0.45 }]} accessibilityLabel="Generate image">
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.makeText}>Generate</Text>}
        </Pressable>
      </GlassSurface>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills} keyboardShouldPersistTaps="handled">
        {STYLES.map((s, i) => (
          <Pressable key={s.label} onPress={() => setStyle(i)} style={[styles.pill, i === style && styles.pillActive]} accessibilityRole="button" accessibilityState={{ selected: i === style }}>
            <Text style={[styles.pillText, i === style && styles.pillTextActive]}>{s.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {busy ? <Text style={styles.pageSub}>Painting…</Text> : null}
      {items.length ? (
        <View style={styles.grid}>
          {items.map(img => (
            <Pressable key={img.id} onPress={() => onOpen(img)} style={styles.tile}>
              <Image source={{ uri: imageUri(img, token) }} style={styles.tileImg} resizeMode="cover" />
            </Pressable>
          ))}
        </View>
      ) : (
        <Text style={styles.empty}>Your generated pictures will appear here.</Text>
      )}
    </ScrollView>
  );
}

export function ViewScreen({ token, top, bottom, messages, generated, onOpenImage, onOpenHtml }: {
  token: string; top: number; bottom: number;
  messages: ChatMessage[];
  generated: ZenImage[];
  onOpenImage: (img: ZenImage) => void;
  onOpenHtml: (file: HtmlFile) => void;
}) {
  const images: ZenImage[] = [];
  const seen = new Set<string>();
  for (const img of [...generated, ...messages.map(m => m.image).filter((x): x is ZenImage => !!x)]) {
    if (!seen.has(img.id)) { seen.add(img.id); images.push(img); }
  }
  const pages = messages.filter(m => m.html).map(m => ({ id: m.id, file: m.html! }));
  const files = messages.flatMap(m => (m.artifacts || []).map(a => ({ id: m.id + a.name, name: a.name })));
  const nothing = !images.length && !pages.length && !files.length;
  return (
    <ScrollView style={styles.page} contentContainerStyle={{ paddingTop: top + 8, paddingBottom: bottom + 16, paddingHorizontal: 18 }}>
      <Text style={styles.pageTitle}>View</Text>
      <Text style={styles.pageSub}>Pictures, pages and files from this chat.</Text>
      {nothing ? <Text style={styles.empty}>Nothing to view yet. Ask Zen for a picture or a page, or use Generate.</Text> : null}
      {images.length ? (
        <>
          <Text style={styles.section}>Pictures</Text>
          <View style={styles.grid}>
            {images.map(img => (
              <Pressable key={img.id} onPress={() => onOpenImage(img)} style={styles.tile}>
                <Image source={{ uri: imageUri(img, token) }} style={styles.tileImg} resizeMode="cover" />
              </Pressable>
            ))}
          </View>
        </>
      ) : null}
      {pages.length ? (
        <>
          <Text style={styles.section}>Pages</Text>
          {pages.map(p => (
            <Pressable key={p.id} onPress={() => onOpenHtml(p.file)} style={styles.row}>
              <SymbolView name={'doc.richtext' as any} size={20} tintColor="#FFFFFF" />
              <Text style={styles.rowText} numberOfLines={1}>{p.file.title || p.file.name}</Text>
            </Pressable>
          ))}
        </>
      ) : null}
      {files.length ? (
        <>
          <Text style={styles.section}>Files</Text>
          {files.map(f => (
            <View key={f.id} style={styles.row}>
              <SymbolView name={'doc.zipper' as any} size={20} tintColor="#FFFFFF" />
              <Text style={styles.rowText} numberOfLines={1}>{f.name}</Text>
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  tabWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  tabBar: { flexDirection: 'row', height: TAB_BAR_HEIGHT, paddingHorizontal: 6, alignItems: 'center', backgroundColor: 'transparent' },
  tabItem: { width: 92, height: TAB_BAR_HEIGHT - 10, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabActivePill: { position: 'absolute', top: 0, bottom: 0, left: 4, right: 4, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.12)' },
  tabLabel: { fontSize: 11, letterSpacing: -0.1 },
  page: { flex: 1 },
  pageTitle: { color: '#F4F4F5', fontSize: 32, fontWeight: '700', letterSpacing: -0.5 },
  pageSub: { color: '#8E8E93', fontSize: 15, marginTop: 4, marginBottom: 16 },
  promptBox: { padding: 14, gap: 12 },
  promptInput: { color: '#F4F4F5', fontSize: 17, minHeight: 64, textAlignVertical: 'top' },
  makeBtn: { alignSelf: 'flex-end', backgroundColor: '#0DB14B', borderRadius: 20, paddingHorizontal: 18, height: 40, alignItems: 'center', justifyContent: 'center', minWidth: 104 },
  makeText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  pills: { gap: 8, paddingVertical: 14 },
  pill: { paddingHorizontal: 14, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.07)' },
  pillActive: { backgroundColor: 'rgba(255,255,255,0.92)' },
  pillText: { color: '#D4D4D8', fontSize: 14, fontWeight: '500' },
  pillTextActive: { color: '#111114', fontWeight: '600' },
  error: { color: '#FF6B6B', fontSize: 14, marginBottom: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48%', aspectRatio: 1, borderRadius: 18, overflow: 'hidden', backgroundColor: '#1C1C1F' },
  tileImg: { width: '100%', height: '100%' },
  empty: { color: '#71717A', fontSize: 15, marginTop: 12 },
  section: { color: '#8E8E93', fontSize: 13, fontWeight: '600', marginTop: 18, marginBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 12, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.05)', marginBottom: 8 },
  rowText: { color: '#F4F4F5', fontSize: 16, flex: 1 },
});
