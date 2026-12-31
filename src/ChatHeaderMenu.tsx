/** The three-dots menu for the open conversation: Pin, Rename, Share, Search conversation, Delete. */
import React from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { SymbolView } from 'expo-symbols';

export type ChatMenuAction = 'pin' | 'rename' | 'share' | 'search' | 'delete';

const ITEMS: { id: ChatMenuAction; label: string; icon: string; glyph: string; destructive?: boolean }[] = [
  { id: 'pin', label: 'Pin', icon: 'pin', glyph: '📌' },
  { id: 'rename', label: 'Rename', icon: 'pencil', glyph: '✎' },
  { id: 'share', label: 'Share conversation', icon: 'square.and.arrow.up', glyph: '⇪' },
  { id: 'search', label: 'Search conversation', icon: 'magnifyingglass', glyph: '⌕' },
  { id: 'delete', label: 'Delete', icon: 'trash', glyph: '🗑', destructive: true },
];

function MenuIcon({ name, glyph, color }: { name: string; glyph: string; color: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={name as any} size={18} tintColor={color} />;
  return <Text style={[styles.glyph, { color }]}>{glyph}</Text>;
}

export function ChatHeaderMenu({
  visible, top, pinned, onClose, onAction,
}: {
  visible: boolean;
  /** Where the menu starts, below the header. */
  top: number;
  pinned?: boolean;
  onClose: () => void;
  onAction: (action: ChatMenuAction) => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Dismiss chat menu">
        <BlurView intensity={28} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.dim} />
      </Pressable>
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View style={[styles.menu, { top }]}>
          {ITEMS.map((item, index) => {
            const color = item.destructive ? '#FF453A' : '#F4F4F5';
            const label = item.id === 'pin' && pinned ? 'Unpin' : item.label;
            return (
              <Pressable
                key={item.id}
                onPress={() => onAction(item.id)}
                style={({ pressed }) => [styles.row, index > 0 && styles.rowLine, pressed && styles.rowPressed]}
                accessibilityRole="button"
                accessibilityLabel={item.label}
              >
                <MenuIcon name={item.icon} glyph={item.glyph} color={color} />
                <Text style={[styles.label, { color }]}>{label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  dim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.38)' },
  menu: {
    position: 'absolute',
    right: 16,
    width: 224,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(44,44,46,0.94)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingVertical: 6,
  },
  row: { minHeight: 46, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.06)' },
  rowPressed: { backgroundColor: 'rgba(255,255,255,0.08)' },
  label: { fontSize: 17 },
  glyph: { fontSize: 16, width: 20, textAlign: 'center' },
});
