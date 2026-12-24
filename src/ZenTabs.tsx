/**
 * Claude-style floating iOS 26 Liquid Glass bottom tab bar (Chat | Generate | Build),
 * plus the Generate and Build pages.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Animated, Image, Keyboard, PanResponder, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SymbolView } from 'expo-symbols';
import { GlassSurface, tapHaptic } from './NativeGlass';
import { generateImage, imageUri, ImageApiError, type ZenImage } from './imageapi';
import type { ChatMessage } from './chat';
import type { HtmlFile } from './HtmlCard';

export type ZenTab = 'chat' | 'generate' | 'view';

const TABS: { id: ZenTab; label: string; icon: string; activeIcon: string }[] = [
  { id: 'chat', label: 'Chat', icon: 'bubble.left.and.bubble.right', activeIcon: 'bubble.left.and.bubble.right.fill' },
  { id: 'generate', label: 'Generate', icon: 'sparkles', activeIcon: 'sparkles' },
  { id: 'view', label: 'Build', icon: 'square.stack', activeIcon: 'square.stack.fill' },
];

export const TAB_BAR_HEIGHT = 62;

const TAB_PAD = 6;
const PILL_INSET = 4;
const DRAG_START = 6;
const FLICK_VX = 0.55;

type Measurable = { measureInWindow: (cb: (x: number, y: number, width: number, height: number) => void) => void };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const tabIndexOf = (id: ZenTab) => Math.max(0, TABS.findIndex(item => item.id === id));

/** Floating glass strip with a sliding pill that can be tapped or scrubbed. */
export function GlassTabBar({ tab, onChange, bottom }: { tab: ZenTab; onChange: (t: ZenTab) => void; bottom: number }) {
  const selected = tabIndexOf(tab);
  const [preview, setPreview] = useState(selected);
  const [barWidth, setBarWidth] = useState(320);
  const previewRef = useRef(selected);
  const dragging = useRef(false);
  const barPageX = useRef(0);
  const barWidthRef = useRef(320);
  const rowRef = useRef<Measurable | null>(null);
  const tabWidth = Math.max(72, (barWidth - TAB_PAD * 2) / TABS.length);
  const pillWidth = Math.max(48, tabWidth - PILL_INSET * 2);
  const pillLeftFor = (index: number) => TAB_PAD + index * tabWidth + PILL_INSET;
  const indexFromX = (x: number) => clamp(Math.floor((x - TAB_PAD) / tabWidth), 0, TABS.length - 1);
  const pillX = useRef(new Animated.Value(TAB_PAD + selected * 92 + PILL_INSET)).current;
  const pillScaleX = useRef(new Animated.Value(1)).current;
  const pillScaleY = useRef(new Animated.Value(1)).current;
  const tabRef = useRef(tab);
  const onChangeRef = useRef(onChange);
  tabRef.current = tab;
  onChangeRef.current = onChange;
  barWidthRef.current = barWidth;

  const metrics = () => {
    const width = Math.max(72, (barWidthRef.current - TAB_PAD * 2) / TABS.length);
    return {
      tabWidth: width,
      pillWidth: Math.max(48, width - PILL_INSET * 2),
      left: (index: number) => TAB_PAD + index * width + PILL_INSET,
      indexAt: (x: number) => clamp(Math.floor((x - TAB_PAD) / width), 0, TABS.length - 1),
    };
  };

  const snapTo = (index: number) => {
    const next = TABS[index]!;
    const m = metrics();
    previewRef.current = index;
    setPreview(index);
    Animated.spring(pillX, { toValue: m.left(index), useNativeDriver: true, friction: 7, tension: 140 }).start();
    Animated.spring(pillScaleX, { toValue: 1, useNativeDriver: true, friction: 6, tension: 160 }).start();
    Animated.spring(pillScaleY, { toValue: 1, useNativeDriver: true, friction: 6, tension: 160 }).start();
    if (next.id !== tabRef.current) {
      Keyboard.dismiss();
      onChangeRef.current(next.id);
    }
  };
  const snapRef = useRef(snapTo);
  snapRef.current = snapTo;

  const localX = (pageX: number) => pageX - barPageX.current;
  const measureBar = () => { rowRef.current?.measureInWindow(x => { barPageX.current = x; }); };

  useEffect(() => {
    if (dragging.current) return;
    const index = tabIndexOf(tab);
    previewRef.current = index;
    setPreview(index);
    Animated.spring(pillX, { toValue: pillLeftFor(index), useNativeDriver: true, friction: 7, tension: 140 }).start();
  }, [pillX, tab, barWidth]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => Math.abs(gesture.dx) > DRAG_START && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onMoveShouldSetPanResponderCapture: (_, gesture) => Math.abs(gesture.dx) > DRAG_START && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (_, gesture) => {
      dragging.current = true;
      measureBar();
      Animated.spring(pillScaleX, { toValue: 1.08, useNativeDriver: true, friction: 6, tension: 180 }).start();
      Animated.spring(pillScaleY, { toValue: 0.92, useNativeDriver: true, friction: 6, tension: 180 }).start();
      const m = metrics();
      const x = localX(gesture.x0);
      pillX.setValue(clamp(x - m.pillWidth / 2, m.left(0), m.left(TABS.length - 1)));
    },
    onPanResponderMove: (_, gesture) => {
      const m = metrics();
      const x = localX(gesture.moveX);
      pillX.setValue(clamp(x - m.pillWidth / 2, m.left(0), m.left(TABS.length - 1)));
      pillScaleX.setValue(clamp(1.08 + Math.min(0.08, Math.abs(gesture.vx) * 0.04), 1.08, 1.16));
      const index = m.indexAt(x);
      if (index !== previewRef.current) {
        previewRef.current = index;
        setPreview(index);
        tapHaptic();
      }
    },
    onPanResponderRelease: (_, gesture) => {
      dragging.current = false;
      const current = tabIndexOf(tabRef.current);
      const flicked = Math.abs(gesture.vx) > FLICK_VX && Math.abs(gesture.dx) > 12;
      const next = flicked
        ? clamp(current + (gesture.dx >= 0 || gesture.vx > 0 ? 1 : -1), 0, TABS.length - 1)
        : metrics().indexAt(localX(gesture.moveX));
      if (next !== current) tapHaptic();
      snapRef.current(next);
    },
    onPanResponderTerminate: () => {
      dragging.current = false;
      snapRef.current(tabIndexOf(tabRef.current));
    },
  }), [pillScaleX, pillScaleY, pillX]);

  return (
    <View pointerEvents="box-none" style={[styles.tabWrap, { bottom }]}>
      <GlassSurface radius={TAB_BAR_HEIGHT / 2} style={styles.tabBar}>
        <View
          ref={node => { rowRef.current = node as unknown as Measurable | null; }}
          style={styles.tabRow}
          onLayout={event => {
            const width = Math.round(event.nativeEvent.layout.width);
            if (width > 0 && width !== barWidthRef.current) setBarWidth(width);
            measureBar();
          }}
          {...pan.panHandlers}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tabActivePill,
              { width: pillWidth, transform: [{ translateX: pillX }, { scaleX: pillScaleX }, { scaleY: pillScaleY }] },
            ]}
          />
          {TABS.map((item, index) => {
            const active = index === preview;
            const color = active ? '#FFFFFF' : '#8E8E93';
            return (
              <Pressable
                key={item.id}
                onPress={() => { tapHaptic(); snapTo(index); }}
                accessibilityRole="tab"
                accessibilityState={{ selected: item.id === tab }}
                accessibilityLabel={item.label}
                style={[styles.tabItem, { width: tabWidth }]}
              >
                <SymbolView name={(active ? item.activeIcon : item.icon) as any} size={22} tintColor={color} />
                <Text style={[styles.tabLabel, { color, fontWeight: active ? '600' : '500' }]}>{item.label}</Text>
              </Pressable>
            );
          })}
        </View>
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
      <Text style={styles.pageTitle}>Build</Text>
      <Text style={styles.pageSub}>Pictures, pages and files from this chat.</Text>
      {nothing ? <Text style={styles.empty}>Nothing to build yet. Ask Zen for a picture or a page, or use Generate.</Text> : null}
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
  tabWrap: { position: 'absolute', left: 16, right: 16 },
  tabBar: { height: TAB_BAR_HEIGHT, backgroundColor: 'transparent', width: '100%' },
  tabRow: { flexDirection: 'row', height: TAB_BAR_HEIGHT, paddingHorizontal: 6, alignItems: 'center' },
  tabItem: { height: TAB_BAR_HEIGHT - 10, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabActivePill: { position: 'absolute', top: 5, bottom: 5, left: 0, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.12)' },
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
