import React from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

/** The brand green: the send button when there is text to send. */
export const SEND_GREEN = '#0DB14B';

const isIOS = Platform.OS === 'ios';
export const nativeGlass = isIOS && (() => { try { return isLiquidGlassAvailable(); } catch { return false; } })();

/**
 * The glass behind the bar and its round buttons. It uses the same layers as
 * the top header buttons, so the bar, the plus button and the voice button
 * look exactly like them: real Liquid Glass on iOS 26+, a real blur with a
 * light wash on older iOS. There is no solid fill, so what is behind shows.
 */
export function GlassBackdrop({ radius, interactive, light }: { radius: number; interactive?: boolean; light?: boolean }) {
  const shape = { position: 'absolute' as const, left: 0, top: 0, right: 0, bottom: 0, borderRadius: radius };
  if (nativeGlass) {
    return <GlassView glassEffectStyle="regular" colorScheme={light ? 'light' : 'dark'} isInteractive={interactive} style={shape} pointerEvents="none" />;
  }
  return (
    <>
      <View pointerEvents="none" style={[shape, { backgroundColor: light ? 'rgba(255,255,255,0.4)' : 'rgba(22,22,24,0.28)' }]} />
      <BlurView pointerEvents="none" tint={light ? 'light' : 'dark'} intensity={50} style={shape} />
      <View pointerEvents="none" style={[shape, { backgroundColor: light ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.06)' }]} />
      <View pointerEvents="none" style={[shape, styles.rim]} />
    </>
  );
}

/**
 * The glass of a round button. Same layers as the top header buttons: a fixed
 * pixel frame with a light base, blur, wash, a top sheen and a thin light arc.
 * Nothing scales or reshapes it, so it stays a clean circle.
 */
function CircleGlass({ size }: { size: number }) {
  const r = size / 2;
  const layer = { position: 'absolute' as const, left: 0, top: 0, width: size, height: size, borderRadius: r };
  if (nativeGlass) {
    return <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive style={layer} pointerEvents="none" />;
  }
  return (
    <>
      <View pointerEvents="none" style={[layer, styles.circleBase]} />
      <BlurView tint="dark" intensity={50} style={layer} pointerEvents="none" />
      <View pointerEvents="none" style={[layer, styles.circleWash]} />
      <Svg pointerEvents="none" style={layer} width={size} height={size}>
        <Defs>
          <LinearGradient id="zenBarCircleSheen" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.2} />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.02} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={size} height={size} fill="url(#zenBarCircleSheen)" />
      </Svg>
      <Svg pointerEvents="none" style={layer} width={size} height={size} viewBox="0 0 48 48">
        <Path d="M10 13.5 A18.5 18.5 0 0 1 38 13.5" stroke="#FFFFFF" strokeOpacity={0.25} strokeWidth={1} fill="none" strokeLinecap="round" />
      </Svg>
    </>
  );
}

/** A round glass button (the closed bar). Fixed square frame so it always stays a clean circle. */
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
      style={({ pressed }) => [{
        width: size, height: size, borderRadius: radius, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
        opacity: pressed ? 0.7 : 1,
      }]}
    >
      <CircleGlass size={size} />
      {children}
    </Pressable>
  );
}

/** Plain icon button with no circle and no glass (the open tall bar). */
export function BareButton({ size = 44, label, onPress, children }: {
  size?: number; label: string; onPress: () => void; children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={({ pressed }) => [{ width: size, height: size, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.55 : 1 }]}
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
 * The button at the right edge of the bar.
 * Empty in the closed bar: round glass with the voice bars.
 * With text: solid logo green. In the open tall bar empty: a plain glass circle with a dim arrow.
 */
export function SendButton({ size = 40, hasText, busy, tall, onPress, onStop }: {
  size?: number; hasText: boolean; busy: boolean; tall?: boolean; onPress: () => void; onStop: () => void;
}) {
  const radius = size / 2;
  const solid = busy || hasText;
  // The closed bar always has a round glass button: the voice bars when it is
  // empty, the logo-green send arrow when there is text.
  const voice = !solid;
  const background = busy ? '#3A3A3F' : hasText ? SEND_GREEN : 'transparent';
  return (
    <Pressable
      onPress={busy ? onStop : onPress}
      accessibilityRole="button"
      accessibilityLabel={busy ? 'Stop' : hasText ? 'Send' : tall ? 'Send' : 'Voice mode'}
      hitSlop={8}
      style={({ pressed }) => [
        {
          width: size, height: size, borderRadius: radius, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
          backgroundColor: background,
          borderWidth: hasText && !busy ? StyleSheet.hairlineWidth : 0,
          borderColor: hasText ? SEND_GREEN : 'transparent',
          shadowColor: '#000000', shadowOpacity: hasText ? 0.28 : 0, shadowRadius: 8, shadowOffset: { width: 0, height: 3 },
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      {voice ? <CircleGlass size={size} /> : null}
      {busy ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : hasText ? (
        <SendArrow size={Math.round(size * 0.5)} color="#FFFFFF" />
      ) : tall ? (
        <SendArrow size={Math.round(size * 0.5)} color="rgba(244,244,245,0.55)" />
      ) : (
        <VoiceGlyph size={Math.round(size * 0.55)} color="#F4F4F5" />
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  rim: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.22)' },
  circleBase: { backgroundColor: 'rgba(22,22,24,0.28)' },
  circleWash: { backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.22)' },
});
