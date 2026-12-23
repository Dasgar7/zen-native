import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { GlassFill, tapHaptic } from './NativeGlass';

/** The brand green: the send button when there is text to send. */
export const SEND_GREEN = '#0DB14B';

/**
 * Native glass behind the composer. Liquid Glass on iOS 26+, chrome-material
 * blur on older iOS and Android.
 */
export function GlassBackdrop({ radius, light, interactive }: { radius: number; light?: boolean; interactive?: boolean }) {
  return <GlassFill radius={radius} light={light} interactive={interactive} />;
}

/** The + button in the closed bar: a plain white plus with no nested glass circle (Claude composer style). */
export function RoundButton({ size = 40, label, onPress, children }: {
  size?: number; label: string; systemImage?: string; onPress: () => void; children: React.ReactNode; light?: boolean;
}) {
  return (
    <Pressable
      onPress={() => { tapHaptic(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [{ width: size, height: size, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 }]}
    >
      {children}
    </Pressable>
  );
}

/** Plain icon button with no circle (the open tall bar). */
export function BareButton({ size = 44, label, onPress, children }: {
  size?: number; label: string; onPress: () => void; children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={() => { tapHaptic(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [{ width: size, height: size, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.94 : 1 }] }]}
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
      <Path d="M12 4.5 L12 19 M12 4.5 L5.5 11 M12 4.5 L18.5 11" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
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
 * The button at the right edge of the bar.
 * Empty in the closed bar: native Liquid Glass with the voice waveform.
 * With text: prominent green Liquid Glass. In the open tall bar empty: glass arrow.
 */
export function SendButton({ size = 40, hasText, busy, tall, onPress, onStop }: {
  size?: number; hasText: boolean; busy: boolean; tall?: boolean; onPress: () => void; onStop: () => void;
}) {
  const activeSend = hasText && !busy;
  const off = !!tall && !hasText && !busy;
  // Claude style: solid white circle with a dark waveform for voice, solid green with a white arrow to send.
  const bg = busy ? 'rgba(255,255,255,0.16)' : activeSend ? SEND_GREEN : tall ? 'transparent' : '#FFFFFF';
  return (
    <Pressable
      onPress={() => { if (off) return; tapHaptic(); if (busy) onStop(); else onPress(); }}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={busy ? 'Stop' : hasText ? 'Send' : tall ? 'Send' : 'Voice mode'}
      accessibilityState={{ disabled: off }}
      hitSlop={8}
      style={({ pressed }) => [{
        width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center',
        backgroundColor: bg, transform: [{ scale: pressed ? 0.92 : 1 }],
      }]}
    >
      {busy ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : hasText ? (
        <SendArrow size={Math.round(size * 0.5)} color="#FFFFFF" />
      ) : tall ? (
        <SendArrow size={Math.round(size * 0.5)} color="rgba(244,244,245,0.55)" />
      ) : (
        <VoiceGlyph size={Math.round(size * 0.52)} color="#111114" />
      )}
    </Pressable>
  );
}

export const barButtonStyles = StyleSheet.create({
  rim: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)' },
});
