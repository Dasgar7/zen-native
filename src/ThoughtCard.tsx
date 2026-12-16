/**
 * The process block at the top of an answer, DeepSeek style.
 * A quiet rounded card that opens and closes. It says "Thought for N seconds"
 * and shows the short thinking lines as bullets, a memory line when Zen saves
 * something ("Updating memory… <topic>"), then rows for the web pages found
 * (with stacked site logos) and the pages read. The answer sits below it.
 */
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SourceLogo, type SourceInfo } from './SearchSources';

export function ThoughtCard({ thoughts, sources, readCount, seconds, streaming, memoryUpdates }: {
  thoughts: string[];
  sources: SourceInfo[];
  readCount?: number;
  seconds: number;
  streaming?: boolean;
  /** Lines like "Updating memory… your game graphics taste". */
  memoryUpdates?: string[];
}) {
  const [open, setOpen] = useState(true);
  const hasSearch = sources.length > 0;
  const memories = memoryUpdates || [];
  if (!thoughts.length && !hasSearch && !memories.length) return null;
  const label = streaming
    ? 'Thinking…'
    : `Thought for ${Math.max(1, seconds)} second${seconds === 1 ? '' : 's'}`;
  return (
    <View style={styles.card} accessibilityLabel={label}>
      <Pressable onPress={() => setOpen(v => !v)} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={styles.head}>
        <Text style={styles.headText}>{label}</Text>
        <Text style={styles.chevron}>{open ? '▾' : '▸'}</Text>
      </Pressable>
      {open ? (
        <View style={styles.body}>
          {memories.length ? (
            <View style={styles.memories}>
              {memories.map((line, index) => (
                <View key={`${index}-${line}`} style={styles.memoryRow}>
                  <View style={styles.memoryIcon}><Text style={styles.memoryGlyph}>✦</Text></View>
                  <Text style={styles.memoryText}>{line}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {thoughts.length ? (
            <View style={styles.bullets}>
              {thoughts.map((line, index) => (
                <View key={`${index}-${line}`} style={styles.bulletRow}>
                  <Text style={styles.dot}>•</Text>
                  <Text style={styles.bulletText} numberOfLines={2}>{line}</Text>
                </View>
              ))}
            </View>
          ) : null}
          {hasSearch ? (
            <View style={styles.rows}>
              <View style={styles.row}>
                <View style={styles.stack}>
                  {sources.slice(0, 4).map((source, index) => (
                    <View key={source.url} style={[styles.logoRing, index > 0 && { marginLeft: -7 }]}>
                      <SourceLogo source={source} size={18} />
                    </View>
                  ))}
                </View>
                <Text style={styles.rowText}>Found {sources.length} web page{sources.length === 1 ? '' : 's'}</Text>
              </View>
              {typeof readCount === 'number' && readCount > 0 ? (
                <View style={styles.row}>
                  <View style={styles.readIcon}><Text style={styles.readGlyph}>≡</Text></View>
                  <Text style={styles.rowText}>Read {readCount} page{readCount === 1 ? '' : 's'}</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', marginTop: 4, marginBottom: 10, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.055)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.09)', paddingHorizontal: 12, paddingVertical: 9 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headText: { color: '#A1A1AA', fontSize: 14, fontWeight: '600' },
  chevron: { color: '#71717A', fontSize: 12 },
  body: { marginTop: 8, gap: 10 },
  memories: { gap: 6 },
  memoryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, paddingRight: 4 },
  memoryIcon: { width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(13,177,75,0.16)', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  memoryGlyph: { color: '#5BE38E', fontSize: 12, lineHeight: 16 },
  memoryText: { flex: 1, color: '#D4D4D8', fontSize: 14, lineHeight: 20 },
  bullets: { gap: 5 },
  bulletRow: { flexDirection: 'row', gap: 8, paddingRight: 4 },
  dot: { color: '#71717A', fontSize: 14, lineHeight: 20 },
  bulletText: { flex: 1, color: '#C4C4CF', fontSize: 14, lineHeight: 20 },
  rows: { gap: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.08)', paddingTop: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  stack: { flexDirection: 'row', alignItems: 'center', height: 22 },
  logoRing: { width: 22, height: 22, borderRadius: 11, backgroundColor: '#1C1C1F', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#1C1C1F' },
  readIcon: { width: 22, height: 22, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  readGlyph: { color: '#A1A1AA', fontSize: 13, fontWeight: '700' },
  rowText: { color: '#A1A1AA', fontSize: 14 },
});
