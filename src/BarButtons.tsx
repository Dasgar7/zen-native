import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

/** The brand green: the send button when there is text to send. */
export const SEND_GREEN = '#0DB14B';

/** A round flat button with a dark circle behind it (the short bar). */
export function RoundButton({ size = 40, label, onPress, children }: {
  size?: number; label: string; onPress: () => void; children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [styles.round, { width: size, height: size, borderRadius: size / 2, backgroundColor: '#26262A' }, pressed && { opacity: 0.65 }]}
    >
      {children}
    </Pressable>
  );
}

/** The same button with no circle behind it (the tall bar). */
export function BareButton({ size = 44, label, onPress, children }: {
  size?: number; label: string; onPress: () => void; children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [styles.bare, { width: size, height: size }, pressed && { opacity: 0.6 }]}
    >
      {children}
    </Pressable>
  );
}

/** The three short sound bars that stand for voice mode. */
export function VoiceGlyph({ size = 20, color = '#F4F4F5' }: { size?: number; color?: string }) {
  const bar = size * 0.16;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x="3" y="9" width={bar * 1.6} height="6" rx={bar * 0.8} fill={color} />
      <Rect x="9" y="5" width={bar * 1.6} height="14" rx={bar * 0.8} fill={color} />
      <Rect x="15" y="7.5" width={bar * 1.6} height="9" rx={bar * 0.8} fill={color} />
    </Svg>
  );
}

export function SendArrow({ size = 20, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path d="M12 4.5 L12 19 M12 4.5 L5.5 11 M12 4.5 L18.5 11" stroke={color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

export function StopSquare({ size = 14, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Rect x="4" y="4" width="16" height="16" rx="4" fill={color} />
    </Svg>
  );
}

/**
 * The round button at the right edge of the bar.
 *
 * With text it is a filled green send button. Empty, it is a quiet dark circle
 * with the voice glyph, or a faint green ring while the field waits for a word.
 */
export function SendButton({ size = 40, hasText, busy, tall, onPress, onStop }: {
  size?: number; hasText: boolean; busy: boolean; tall?: boolean; onPress: () => void; onStop: () => void;
}) {
  const background = busy ? '#3A3A3F' : hasText ? SEND_GREEN : tall ? 'transparent' : '#26262A';
  const ring = !hasText && !busy && tall;
  return (
    <Pressable
      onPress={busy ? onStop : onPress}
      accessibilityRole="button"
      accessibilityLabel={busy ? 'Stop' : hasText ? 'Send' : 'Voice mode'}
      hitSlop={8}
      style={({ pressed }) => [
        styles.round,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: background,
          borderWidth: ring ? 1.5 : 0,
          borderColor: 'rgba(13,177,75,0.55)',
        },
        pressed && { opacity: 0.7 },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : hasText ? (
        <SendArrow size={Math.round(size * 0.5)} color="#FFFFFF" />
      ) : tall ? (
        <SendArrow size={Math.round(size * 0.5)} color="rgba(13,177,75,0.75)" />
      ) : (
        <VoiceGlyph size={Math.round(size * 0.55)} color="#F4F4F5" />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: { alignItems: 'center', justifyContent: 'center' },
  bare: { alignItems: 'center', justifyContent: 'center' },
});
