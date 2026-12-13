/** The picture card in the chat, and the progress card that comes before it. */
import React from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { imageUri, type ZenImage } from './imageapi';

/** Height cap, so one picture never fills the chat. */
const MAX_H = 300;

export function ImageCard({ image, token, onOpen }: { image: ZenImage; token: string; onOpen: (image: ZenImage) => void }) {
  const ratio = image.width > 0 && image.height > 0 ? image.width / image.height : 1;
  const width = 260;
  const height = Math.min(MAX_H, Math.round(width / Math.max(ratio, 0.4)));
  return (
    <Pressable
      onPress={() => onOpen(image)}
      accessibilityRole="button"
      accessibilityLabel="Open the image editor"
      style={({ pressed }) => [styles.card, { opacity: pressed ? 0.85 : 1 }]}
    >
      <Image
        source={{ uri: imageUri(image, token) }}
        style={[styles.preview, { width, height }]}
        resizeMode="cover"
      />
      <View style={styles.footer}>
        <Text style={styles.prompt} numberOfLines={1}>{image.prompt}</Text>
        <View style={styles.meta}>
          <Text style={styles.label} numberOfLines={1}>{image.label}</Text>
          <Text style={styles.edit}>{image.versions > 1 ? `v${image.version} · Edit` : 'Edit'}</Text>
        </View>
      </View>
    </Pressable>
  );
}

/** Shown in the chat while Zen waits for the picture. */
export function ImagePendingCard({ prompt, note }: { prompt: string; note?: string }) {
  return (
    <View style={styles.card}>
      <View style={[styles.preview, styles.pendingPreview, { width: 260, height: 180 }]}>
        <ActivityIndicator size="small" color="#A1A1AA" />
      </View>
      <View style={styles.footer}>
        <Text style={styles.prompt} numberOfLines={1}>{prompt}</Text>
        <Text style={styles.label} numberOfLines={2}>{note || 'Painting your picture…'}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'flex-start',
    marginTop: 8,
    marginBottom: 12,
    borderRadius: 20,
    backgroundColor: '#141416',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.10)',
    overflow: 'hidden',
  },
  preview: { backgroundColor: '#1C1C1F' },
  pendingPreview: { alignItems: 'center', justifyContent: 'center' },
  footer: { paddingHorizontal: 12, paddingTop: 9, paddingBottom: 10, gap: 3 },
  prompt: { color: '#F4F4F5', fontSize: 15, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  label: { flex: 1, color: '#8E8E93', fontSize: 12 },
  edit: { color: '#A1A1AA', fontSize: 12, fontWeight: '600' },
});
