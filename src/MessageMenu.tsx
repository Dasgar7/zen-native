/**
 * Long-press menu for a chat message, matching the Claude iOS hold menu
 * without the Ask Siri row.
 */
import React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BlurView } from 'expo-blur';
import { SymbolView } from 'expo-symbols';
import { Platform } from 'react-native';

export type MessageMenuAnchor = { x: number; y: number; width: number; height: number };

export type MessageMenuAction = 'copy' | 'send' | 'select' | 'edit' | 'retry';

const ITEMS: { id: MessageMenuAction; label: string; icon: string; glyph: string; userOnly?: boolean }[] = [
  { id: 'copy', label: 'Copy', icon: 'doc.on.doc', glyph: '⧉' },
  { id: 'send', label: 'Send to', icon: 'square.and.arrow.up', glyph: '⇪' },
  { id: 'select', label: 'Select text', icon: 'text.cursor', glyph: '⌶' },
  { id: 'edit', label: 'Edit', icon: 'pencil', glyph: '✎', userOnly: true },
  { id: 'retry', label: 'Retry', icon: 'arrow.clockwise', glyph: '↻' },
];

function MenuIcon({ name, glyph }: { name: string; glyph: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={name as any} size={18} tintColor="#F4F4F5" />;
  return <Text style={styles.glyph}>{glyph}</Text>;
}

export function MessageMenu({
  visible, anchor, isUser, onClose, onAction,
}: {
  visible: boolean;
  anchor: MessageMenuAnchor | null;
  isUser: boolean;
  onClose: () => void;
  onAction: (action: MessageMenuAction) => void;
}) {
  const { width: screenW, height: screenH } = useWindowDimensions();
  const items = ITEMS.filter(item => !item.userOnly || isUser);
  const menuHeight = items.length * 48 + 12;
  const below = anchor ? anchor.y + anchor.height + 8 : 180;
  const above = anchor ? anchor.y - menuHeight - 8 : 180;
  const top = anchor
    ? (below + menuHeight < screenH - 24 ? below : Math.max(72, above))
    : 180;
  const left = anchor
    ? Math.max(16, Math.min(isUser ? anchor.x + anchor.width - 220 : anchor.x, screenW - 236))
    : 48;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Dismiss message menu">
        <BlurView intensity={28} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.dim} />
      </Pressable>
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View style={[styles.menu, { top, left }]}>
          {items.map((item, index) => (
            <Pressable
              key={item.id}
              onPress={() => onAction(item.id)}
              style={({ pressed }) => [styles.row, index > 0 && styles.rowLine, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel={item.label}
            >
              <MenuIcon name={item.icon} glyph={item.glyph} />
              <Text style={styles.label}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}

export function SelectTextSheet({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.selectRoot}>
        <BlurView intensity={24} tint="dark" style={StyleSheet.absoluteFill} />
        <View style={styles.selectCard}>
          <View style={styles.selectHead}>
            <Text style={styles.selectTitle}>Select text</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close select text">
              <Text style={styles.selectClose}>Done</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.selectScroll} keyboardShouldPersistTaps="handled">
            <Text selectable style={styles.selectText} accessibilityLabel="Selectable message text">{text}</Text>
          </ScrollView>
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
    width: 220,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(44,44,46,0.92)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingVertical: 6,
  },
  row: { minHeight: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.06)' },
  rowPressed: { backgroundColor: 'rgba(255,255,255,0.08)' },
  label: { color: '#F4F4F5', fontSize: 17 },
  glyph: { color: '#F4F4F5', fontSize: 16, width: 20, textAlign: 'center' },
  selectRoot: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: 'rgba(0,0,0,0.45)' },
  selectCard: { maxHeight: '78%', borderRadius: 22, backgroundColor: '#1C1C1E', padding: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.1)' },
  selectHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  selectTitle: { color: '#F4F4F5', fontSize: 18, fontWeight: '600' },
  selectClose: { color: '#0A84FF', fontSize: 16, fontWeight: '600' },
  selectScroll: { maxHeight: 420 },
  selectText: { color: '#F4F4F5', fontSize: 17, lineHeight: 24 },
});
