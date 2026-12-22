import React, { useRef } from 'react';
import { ActivityIndicator, Animated, Platform, Pressable, StyleSheet, Text, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { BlurView } from 'expo-blur';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Host, Button, Menu } from '@expo/ui/swift-ui';
import { buttonBorderShape, buttonStyle, controlSize, labelStyle, tint, disabled as disabledMod } from '@expo/ui/swift-ui/modifiers';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';

const isIOS = Platform.OS === 'ios';
const glass = isIOS && (() => { try { return isLiquidGlassAvailable(); } catch { return false; } })();
const tap = () => { Haptics.selectionAsync().catch(() => {}); };

type Fallback = { style?: StyleProp<ViewStyle>; glyph: string; glyphStyle?: StyleProp<TextStyle> };

/** Native SwiftUI icon button (Liquid Glass on iOS 26+, bordered on older iOS). */
export function GlassIconButton({ systemImage, label, onPress, prominent, accent = '#00B33C', isDisabled, size = 'large', plain, fallback }: {
  systemImage: string; label: string; onPress: () => void; prominent?: boolean; accent?: string; isDisabled?: boolean;
  size?: 'small' | 'regular' | 'large'; plain?: boolean; fallback: Fallback;
}) {
  if (!isIOS) {
    return <Pressable onPress={onPress} disabled={isDisabled} style={fallback.style} accessibilityLabel={label}><Text style={fallback.glyphStyle}>{fallback.glyph}</Text></Pressable>;
  }
  const style = plain ? 'borderless' : prominent ? (glass ? 'glassProminent' : 'borderedProminent') : (glass ? 'glass' : 'bordered');
  return (
    <Host matchContents colorScheme="dark">
      <Button
        systemImage={systemImage as any}
        label={label}
        onPress={() => { tap(); onPress(); }}
        modifiers={[buttonStyle(style), buttonBorderShape('circle'), labelStyle('iconOnly'), controlSize(size), ...(prominent ? [tint(accent)] : [tint('#FFFFFF')]), ...(isDisabled ? [disabledMod(true)] : [])]}
      />
    </Host>
  );
}

/** Native SwiftUI text button (e.g. "Open live preview"). */
export function GlassTextButton({ label, systemImage, onPress, accent = '#00B33C', fallback }: {
  label: string; systemImage?: string; onPress: () => void; accent?: string; fallback: Fallback;
}) {
  if (!isIOS) {
    return <Pressable onPress={onPress} style={fallback.style} accessibilityLabel={label}><Text style={fallback.glyphStyle}>{fallback.glyph}</Text></Pressable>;
  }
  return (
    <Host matchContents colorScheme="dark">
      <Button systemImage={systemImage as any} label={label} onPress={() => { tap(); onPress(); }}
        modifiers={[buttonStyle(glass ? 'glassProminent' : 'borderedProminent'), controlSize('large'), tint(accent)]} />
    </Host>
  );
}

/** Native iOS pull-down menu behind a glass "•••" button. */
export function GlassMenu({ items, plain, fallback }: {
  items: { label: string; systemImage: string; onPress: () => void; destructive?: boolean }[]; plain?: boolean; fallback: Fallback & { onPress: () => void };
}) {
  if (!isIOS) {
    return <Pressable onPress={fallback.onPress} style={fallback.style} accessibilityLabel="More options"><Text style={fallback.glyphStyle}>{fallback.glyph}</Text></Pressable>;
  }
  return (
    <Host matchContents colorScheme="dark">
      <Menu label="More options" systemImage="ellipsis" modifiers={[buttonStyle(plain ? 'borderless' : glass ? 'glass' : 'bordered'), labelStyle('iconOnly'), controlSize('large'), tint('#FFFFFF')]}>
        {items.map(item => (
          <Button key={item.label} label={item.label} systemImage={item.systemImage as any} role={item.destructive ? 'destructive' : 'default'} onPress={() => { tap(); item.onPress(); }} />
        ))}
      </Menu>
    </Host>
  );
}

/** Message bar surface: real Liquid Glass on iOS 26+, existing soft style elsewhere. */
export function GlassSurface({ style, glassStyle, children }: { style: StyleProp<ViewStyle>; glassStyle?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  if (glass) return <GlassView glassEffectStyle="regular" colorScheme="dark" style={[style, glassStyle]}>{children}</GlassView>;
  return <View style={style}>{children}</View>;
}

export type ChatMode = 'thinking' | 'fast';
const MODE_LABEL: Record<ChatMode, string> = { thinking: 'Thinking', fast: 'Fast' };
const MODE_ICON: Record<ChatMode, string> = { thinking: 'brain', fast: 'bolt' };

/** Native mode picker pill (Thinking / Fast) in the message bar. */
export function ModeMenu({ mode, onChange, busyLabel, fallback }: {
  mode: ChatMode; onChange: (m: ChatMode) => void; busyLabel?: string; fallback: { style?: StyleProp<ViewStyle>; textStyle?: StyleProp<TextStyle> };
}) {
  const label = busyLabel || `GNX Smith · ${MODE_LABEL[mode]}`;
  if (!isIOS) {
    return <Pressable onPress={() => onChange(mode === 'thinking' ? 'fast' : 'thinking')} style={fallback.style} accessibilityLabel="Change mode"><Text style={fallback.textStyle}>{label}</Text></Pressable>;
  }
  return (
    <Host matchContents colorScheme="dark">
      <Menu label={label} systemImage={MODE_ICON[mode]} modifiers={[buttonStyle(glass ? 'glass' : 'bordered'), controlSize('regular'), tint('#FFFFFF')]}>
        {(['thinking', 'fast'] as ChatMode[]).map(m => (
          <Button key={m} label={MODE_LABEL[m] + (m === mode ? '  ✓' : '')} systemImage={MODE_ICON[m] as any} onPress={() => { tap(); onChange(m); }} />
        ))}
      </Menu>
    </Host>
  );
}

/**
 * Perfectly round header button (fixed square frame, so it can never stretch into an oval).
 * Liquid Glass on iOS 26+. On older iOS the button is built by hand from the same
 * layers Apple uses: blur, a light wash, a top sheen, a hairline edge and a shadow.
 */
export function GlassCircleButton({ systemImage, glyph, label, onPress, size = 48, iconSize = 20, color = '#F4F4F5', children, reduceTransparency }: {
  systemImage: string; glyph: string; label: string; onPress: () => void; size?: number; iconSize?: number; color?: string;
  /** A custom icon. When given, it replaces the system image. */
  children?: React.ReactNode;
  /** Drop the blur while the screen slides: a blur that moves can smear. */
  reduceTransparency?: boolean;
}) {
  const r = size / 2;
  const press = useRef(new Animated.Value(0)).current;
  const setPress = (to: number) => {
    Animated.timing(press, { toValue: to, duration: 120, useNativeDriver: true }).start();
  };
  const opacity = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.8] });
  const icon = children ?? (isIOS
    ? <SymbolView name={systemImage as any} size={iconSize} tintColor={color} />
    : <Text style={{ color, fontSize: iconSize, textAlign: 'center' }}>{glyph}</Text>);

  // A native Liquid Glass view that moves with the screen is redrawn as a soft
  // blob, and scaling it on press bends its edge. So on iOS 26+ the button is a
  // still native glass circle that only fades on press, and while the screen
  // slides it becomes the hand-built circle below, which moves as a clean disk.
  if (glass && !reduceTransparency) {
    const frame: ViewStyle = { width: size, height: size, borderRadius: r, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' };
    return (
      <Pressable onPress={() => { tap(); onPress(); }} accessibilityRole="button" accessibilityLabel={label} hitSlop={6}
        style={({ pressed }) => [{ width: size, height: size, borderRadius: r, opacity: pressed ? 0.75 : 1 }]}>
        <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive style={frame}>{icon}</GlassView>
      </Pressable>
    );
  }

  // The shadow sits on a fixed frame. The glass layers keep a fixed pixel size
  // and are never stretched, so the circle stays round while a screen slides.
  const layer = { position: 'absolute' as const, left: 0, top: 0, width: size, height: size };
  return (
    <Animated.View style={[styles.circleShadow, { width: size, height: size, borderRadius: r }]}>
      <Animated.View style={{ width: size, height: size, borderRadius: r, opacity }}>
        <Pressable
          onPress={() => { tap(); onPress(); }}
          onPressIn={() => setPress(1)}
          onPressOut={() => setPress(0)}
          accessibilityRole="button"
          accessibilityLabel={label}
          hitSlop={6}
          style={[styles.circleFrame, { width: size, height: size, borderRadius: r }]}
        >
          {/* A very light base keeps the blur steady when content moves behind it. */}
          <View pointerEvents="none" style={[layer, styles.circleBase, { borderRadius: r }]} />
          {reduceTransparency ? null : <BlurView tint="dark" intensity={50} style={[layer, { borderRadius: r }]} pointerEvents="none" />}
          <View pointerEvents="none" style={[layer, styles.circleWash, { borderRadius: r }]} />
          <Svg pointerEvents="none" style={layer} width={size} height={size}>
            <Defs>
              <LinearGradient id="zenCircleSheen" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.2} />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0.02} />
              </LinearGradient>
            </Defs>
            <Rect x={0} y={0} width={size} height={size} fill="url(#zenCircleSheen)" />
          </Svg>
          {/* A thin arc near the top catches the light like Apple's glass edge. */}
          <Svg pointerEvents="none" style={layer} width={size} height={size} viewBox="0 0 48 48">
            <Path d="M10 13.5 A18.5 18.5 0 0 1 38 13.5" stroke="#FFFFFF" strokeOpacity={0.25} strokeWidth={1} fill="none" strokeLinecap="round" />
          </Svg>
          {icon}
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

/** Round send button. Solid logo green when there is text to send. Turns into a Stop button while Zen is replying. */
export function SendButton({ onPress, onStop, isDisabled, busy, size = 44 }: {
  onPress: () => void; onStop?: () => void; isDisabled?: boolean; busy?: boolean; size?: number;
}) {
  const off = !busy && isDisabled;
  const r = size / 2;
  const frame: ViewStyle = { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.18)' };
  // Solid logo green when there is text to send, so it looks the same in every bar state.
  const tintBg = busy ? 'rgba(255,255,255,0.16)' : isDisabled ? 'transparent' : '#0DB14B';
  const color = isDisabled && !busy ? 'rgba(255,255,255,0.45)' : '#FFFFFF';
  return (
    <Pressable onPress={() => { if (off) return; tap(); if (busy) onStop?.(); else onPress(); }} disabled={off} accessibilityRole="button" accessibilityLabel={busy ? 'Stop' : 'Send message'} accessibilityState={{ disabled: !!off }} hitSlop={8}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: r, opacity: pressed && !off ? 0.7 : 1 }]}>
      <BlurView tint="dark" intensity={60} style={[frame, { borderRadius: r, backgroundColor: tintBg }]}>
        <Svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none">
          {busy
            ? <Rect x="7" y="7" width="10" height="10" rx="2" fill={color} />
            : <Path d="M12 19V5M6 11l6-6 6 6" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />}
        </Svg>
      </BlurView>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // Soft drop shadow under the hand-built glass circle, plus elevation on Android.
  circleShadow: { shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  // Hairline light edge only; there is no solid fill and no grey border.
  circleFrame: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.22)' },
  circleBase: { backgroundColor: 'rgba(22,22,24,0.28)' },
  circleWash: { backgroundColor: 'rgba(255,255,255,0.06)' },
});

/** "+" button that opens a native menu (mode picker now, uploads later). */
export function PlusMenu({ mode, onChange, size = 40 }: { mode: ChatMode; onChange: (m: ChatMode) => void; size?: number }) {
  if (!isIOS) {
    return (
      <Pressable onPress={() => { tap(); onChange(mode === 'thinking' ? 'fast' : 'thinking'); }} accessibilityLabel="Switch mode" hitSlop={6}
        style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#F4F4F5', fontSize: 26, lineHeight: 30 }}>＋</Text>
      </Pressable>
    );
  }
  return (
    <Host matchContents colorScheme="dark">
      <Menu label="Options" systemImage="plus" modifiers={[buttonStyle('borderless'), labelStyle('iconOnly'), controlSize('large'), tint('#F4F4F5')]}>
        {(['fast', 'thinking'] as ChatMode[]).map(m => (
          <Button key={m} label={MODE_LABEL[m] + (m === mode ? '  ✓' : '')} systemImage={MODE_ICON[m] as any} onPress={() => { tap(); onChange(m); }} />
        ))}
      </Menu>
    </Host>
  );
}
