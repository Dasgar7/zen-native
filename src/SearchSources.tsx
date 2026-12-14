import React, { useState } from 'react';
import { Image, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

/** A page the search found, as the server sends it. */
export type SourceInfo = { url: string; title?: string; site?: string; logo?: string };

const GREY = '#2A2A2E';
const BUBBLE = '#1C1C1F';
const EDGE = '#33333A';
const TEXT = '#E4E4E7';
const SUB = '#8E8E93';

export const siteOf = (source: SourceInfo) => source.site || (() => {
  try { return new URL(source.url).hostname.replace(/^www\./, ''); } catch { return source.url; }
})();

const logoOf = (source: SourceInfo) => source.logo || `https://${siteOf(source)}/favicon.ico`;

/** The first letter of the site, for when the favicon does not load. */
const letterOf = (source: SourceInfo) => (siteOf(source).replace(/^www\./, '')[0] || '?').toUpperCase();

/** Site favicon, or a grey circle with the first letter when it fails. */
export function SourceLogo({ source, size = 18 }: { source: SourceInfo; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size, borderRadius: size / 2 };
  if (failed || !logoOf(source)) {
    return (
      <View style={[styles.logoFallback, style]}>
        <Text style={[styles.logoLetter, { fontSize: Math.round(size * 0.55) }]}>{letterOf(source)}</Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: logoOf(source) }}
      style={[styles.logo, style]}
      onError={() => setFailed(true)}
    />
  );
}

export const openSource = (url: string) => { Linking.openURL(url).catch(() => undefined); };

/** One small rounded bubble per page, quiet and flat, that opens the page. */
export function SourceBubbles({ items, onOpen = openSource }: { items: SourceInfo[]; onOpen?: (url: string) => void }) {
  if (!items.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bubbleRow}>
      {items.map(source => (
        <Pressable
          key={source.url}
          onPress={() => onOpen(source.url)}
          style={({ pressed }) => [styles.bubble, pressed && { opacity: 0.7 }]}
          accessibilityRole="link"
          accessibilityLabel={source.title || siteOf(source)}
        >
          <SourceLogo source={source} size={16} />
          <Text style={styles.bubbleText} numberOfLines={1}>{source.title || siteOf(source)}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** The quiet pill under the answer: stacked logos and the count. */
export function SourcesPill({ items, onPress }: { items: SourceInfo[]; onPress: () => void }) {
  if (!items.length) return null;
  return (
    <Pressable
      style={({ pressed }) => [styles.pill, pressed && { opacity: 0.7 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${items.length} sources`}
    >
      <View style={{ flexDirection: 'row' }}>
        {items.slice(0, 3).map((source, index) => (
          <View key={source.url} style={[styles.pillLogoRing, { marginLeft: index ? -6 : 0 }]}>
            <SourceLogo source={source} size={16} />
          </View>
        ))}
      </View>
      <Text style={styles.pillText}>{items.length} {items.length === 1 ? 'Source' : 'Sources'}</Text>
    </Pressable>
  );
}

/** One row of the full list: logo, title and link. */
export function SourceSheetRow({ source }: { source: SourceInfo }) {
  return (
    <Pressable
      onPress={() => openSource(source.url)}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
      accessibilityRole="link"
    >
      <SourceLogo source={source} size={26} />
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle} numberOfLines={2}>{source.title || siteOf(source)}</Text>
        <Text style={styles.rowUrl} numberOfLines={1}>{source.url}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  logo: { backgroundColor: '#FFFFFF' },
  logoFallback: { backgroundColor: GREY, alignItems: 'center', justifyContent: 'center' },
  logoLetter: { color: '#D4D4D8', fontWeight: '700' },
  bubbleRow: { gap: 8, paddingVertical: 8, paddingRight: 8 },
  bubble: { flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: 250, paddingLeft: 8, paddingRight: 12, height: 32, borderRadius: 16, backgroundColor: BUBBLE, borderWidth: StyleSheet.hairlineWidth, borderColor: EDGE },
  bubbleText: { color: TEXT, fontSize: 13, flexShrink: 1 },
  pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, paddingLeft: 8, paddingRight: 12, height: 32, borderRadius: 16, backgroundColor: BUBBLE },
  pillLogoRing: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: BUBBLE },
  pillText: { color: '#D4D4D8', fontSize: 14, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262A' },
  rowTitle: { color: '#F4F4F5', fontSize: 15 },
  rowUrl: { color: SUB, fontSize: 12, marginTop: 3 },
});
