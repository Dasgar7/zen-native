import React from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';

export type PlusAction = 'photos' | 'camera' | 'files' | 'videos' | 'create-images' | 'create-videos' | 'build' | 'think';

function Glyph({ name, fallback, size = 24, color = '#F4F4F5' }: { name: string; fallback: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={name as any} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 2 }}>{fallback}</Text>;
}

const TILES: Array<{ action: PlusAction; label: string; icon: string; alt: string }> = [
  { action: 'photos', label: 'Photos', icon: 'photo.on.rectangle.angled', alt: '🖼' },
  { action: 'camera', label: 'Camera', icon: 'camera.fill', alt: '📷' },
  { action: 'files', label: 'Files', icon: 'folder.fill', alt: '📁' },
  { action: 'videos', label: 'Videos', icon: 'play.rectangle.fill', alt: '🎬' },
];

const ROWS: Array<{ action: PlusAction; label: string; note: string; icon: string; alt: string }> = [
  { action: 'create-images', label: 'Create images', note: 'Visualize and edit', icon: 'photo.artframe', alt: '🎨' },
  { action: 'create-videos', label: 'Create videos', note: 'Bring ideas to life', icon: 'video.badge.plus', alt: '🎥' },
  { action: 'build', label: 'Build mode', note: 'Apps, sites, games, 3D, files', icon: 'hammer.fill', alt: '🛠' },
  { action: 'think', label: 'Deep think', note: 'Slower, harder answers', icon: 'brain.head.profile', alt: '🧠' },
];

/** The plus menu: attach media on top, then Zen's creation modes. */
export function PlusSheet({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (action: PlusAction) => void }) {
  const choose = (action: PlusAction) => {
    Haptics.selectionAsync().catch(() => undefined);
    onPick(action);
  };
  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close menu" />
      <View style={styles.sheet} pointerEvents="box-none">
        <View style={styles.grabber} />
        <ScrollView bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 12 }}>
          <View style={styles.tiles}>
            {TILES.map(tile => (
              <Pressable
                key={tile.action}
                onPress={() => choose(tile.action)}
                accessibilityRole="button"
                accessibilityLabel={tile.label}
                style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
              >
                <Glyph name={tile.icon} fallback={tile.alt} size={30} />
                <Text style={styles.tileLabel}>{tile.label}</Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.rows}>
            {ROWS.map(row => (
              <Pressable
                key={row.action}
                onPress={() => choose(row.action)}
                accessibilityRole="button"
                accessibilityLabel={row.label}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={styles.rowIcon}><Glyph name={row.icon} fallback={row.alt} size={22} color="#E4E4E7" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle}>{row.label}</Text>
                  <Text style={styles.rowNote}>{row.note}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '82%',
    backgroundColor: 'rgba(28,28,30,0.97)', borderTopLeftRadius: 30, borderTopRightRadius: 30,
    borderTopWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)', paddingHorizontal: 14, paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.28)', marginBottom: 14 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  tile: {
    width: '48%', aspectRatio: 1.35, borderRadius: 22, alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: 'rgba(58,58,62,0.72)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.1)',
  },
  pressed: { opacity: 0.65 },
  tileLabel: { color: '#F4F4F5', fontSize: 16, fontWeight: '600' },
  rows: { gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 16 },
  rowIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  rowTitle: { color: '#F4F4F5', fontSize: 17, fontWeight: '600' },
  rowNote: { color: '#A1A1AA', fontSize: 13, marginTop: 2 },
});
