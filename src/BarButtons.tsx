import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { BlurView } from 'expo-blur';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

/** The brand green: the send button when there is text to send. */
export const SEND_GREEN = '#0DB14B';

/** The soft glass layers shared by every bar button: blur, wash, top sheen, hairline edge. */
function GlassLayers({ size, radius, tint, sheenId }: { size: number; radius: number; tint?: string; sheenId: string }) {
  return (
    <>
      <BlurView pointerEvents="none" tint="dark" intensity={55} style={[StyleSheet.absoluteFill, { borderRadius: radius }]} />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: tint || 'rgba(22,22,24,0.34)' }]} />
      <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width={size} height={size}>
        <Defs>
          <LinearGradient id={sheenId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.2} />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.02} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={size} height={size} fill={`url(#${sheenId})`} />
      </Svg>
    </>
  );
}

/** A round glass button (the short bar). */
export function RoundButton({ size = 40, label, onPress, children }: {
  size?: number; label: string; onPress: () => void; children: React.ReactNode;
}) {
  const radius = size / 2;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: radius, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.65 }]}
    >
      <GlassLayers size={size} radius={radius} sheenId="zenRoundSheen" />
      {children}
    </Pressable>
  );
}

/** The same glass button without a hard circle (the tall bar button). */
export function BareButton({ size = 44, label, onPress, children }: {
  size?: number; label: string; onPress: () => void; children: React.ReactNode;
}) {
  const radius = size / 2;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: radius, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' }, pressed && { opacity: 0.6 }]}
    >
      <GlassLayers size={size} radius={radius} sheenId="zenBareSheen" />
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
 * The round glass button at the right edge of the bar.
 *
 * With text it is a filled green glass send button. Empty, it is quiet glass
 * with the voice glyph, or a faint green ring while the tall bar waits for a word.
 */
export function SendButton({ size = 40, hasText, busy, tall, onPress, onStop }: {
  size?: number; hasText: boolean; busy: boolean; tall?: boolean; onPress: () => void; onStop: () => void;
}) {
  const radius = size / 2;
  const ring = !hasText && !busy && tall;
  const tint = busy ? 'rgba(58,58,63,0.85)' : hasText ? 'rgba(13,177,75,0.92)' : tall ? 'rgba(22,22,24,0.28)' : 'rgba(22,22,24,0.34)';
  return (
    <Pressable
      onPress={busy ? onStop : onPress}
      accessibilityRole="button"
      accessibilityLabel={busy ? 'Stop' : hasText ? 'Send' : 'Voice mode'}
      hitSlop={8}
      style={({ pressed }) => [
        {
          width: size, height: size, borderRadius: radius, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
          borderWidth: ring ? 1.5 : StyleSheet.hairlineWidth,
          borderColor: ring ? 'rgba(13,177,75,0.55)' : 'rgba(255,255,255,0.2)',
        },
        pressed && { opacity: 0.7 },
      ]}
    >
      <GlassLayers size={size} radius={radius} tint={tint} sheenId="zenSendSheen" />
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

const styles = StyleSheet.create({});
