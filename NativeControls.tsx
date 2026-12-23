import React from 'react';
import { Platform, Pressable, Text, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { Host, Button, Menu, VStack, Capsule, RNHostView, Image as SwiftUIImage } from '@expo/ui/swift-ui';
import { buttonBorderShape, buttonStyle, controlSize, labelStyle, tint, disabled as disabledMod, frame, foregroundStyle, font } from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import Svg, { Path, Circle, Rect } from 'react-native-svg';
import { GlassButton, GlassSurface as NativeGlassSurface, liquidGlassAvailable } from './src/NativeGlass';

const isIOS = Platform.OS === 'ios';
const glass = liquidGlassAvailable();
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

/** Message bar surface: real Liquid Glass on iOS 26+, native blur elsewhere. */
export function GlassSurface({ style, glassStyle, children }: { style: StyleProp<ViewStyle>; glassStyle?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  return (
    <NativeGlassSurface radius={28} style={[style, glassStyle]}>
      {children}
    </NativeGlassSurface>
  );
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
 * Round native glass button. Real interactive Apple Liquid Glass on iOS 26+,
 * chrome-material blur elsewhere.
 */
/** Every header button label sits in this same box, so all the glass circles come out the same diameter. */
const HEADER_LABEL_BOX = 22;

/**
 * Claude-style two-line menu icon, drawn natively in SwiftUI: top line longer, bottom
 * line shorter, both left-aligned with rounded caps.
 */
export function TwoLineMenuLabel({ color = '#FFFFFF' }: { color?: string }) {
  return (
    <VStack alignment="leading" spacing={6} modifiers={[frame({ width: HEADER_LABEL_BOX, height: HEADER_LABEL_BOX })]}>
      <Capsule cornerStyle="circular" modifiers={[frame({ width: 18, height: 2 }), foregroundStyle(color)]} />
      <Capsule cornerStyle="circular" modifiers={[frame({ width: 11.5, height: 2 }), foregroundStyle(color)]} />
    </VStack>
  );
}

/**
 * Claude-style ghost icon for Private Chat, drawn as SVG and hosted inside the native
 * SwiftUI glass button (SF Symbols has no ghost). Outline when off, filled when on.
 */
export function GhostLabel({ size = 22, color = '#FFFFFF', filled = false }: { size?: number; color?: string; filled?: boolean }) {
  const body = 'M12 3.2c-4.1 0-6.9 3-6.9 7v8.9c0 .8.9 1.2 1.5.7l1.5-1.3c.4-.3.9-.3 1.3 0l1.3 1.1c.4.4 1 .4 1.4 0l1.2-1.1c.4-.3.9-.3 1.3 0l1.5 1.3c.6.5 1.5.1 1.5-.7v-8.9c0-4-2.8-7-6.9-7Z';
  return (
    <VStack modifiers={[frame({ width: HEADER_LABEL_BOX, height: HEADER_LABEL_BOX })]}>
    <RNHostView matchContents>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {filled
          ? <Path d={body} fill={color} />
          : <Path d={body} stroke={color} strokeWidth={1.9} strokeLinejoin="round" fill="none" />}
        <Circle cx={9.4} cy={10.4} r={1.25} fill={filled ? '#000000' : color} />
        <Circle cx={14.6} cy={10.4} r={1.25} fill={filled ? '#000000' : color} />
      </Svg>
    </RNHostView>
    </VStack>
  );
}

/** SF Symbol drawn natively as a SwiftUI button label, sized and weighted to match Claude's header icons. */
export function SymbolLabel({ systemName, size = 19, color = '#FFFFFF' }: { systemName: string; size?: number; color?: string }) {
  return (
    <SwiftUIImage
      systemName={systemName as any}
      modifiers={[font({ size, weight: 'medium' }), foregroundStyle(color), frame({ width: HEADER_LABEL_BOX, height: HEADER_LABEL_BOX })]}
    />
  );
}

export function GlassCircleButton({ systemImage, glyph, label, onPress, size = 44, iconSize = 20, color = '#F4F4F5', nativeIcon, children, reduceTransparency }: {
  /** A custom native SwiftUI label rendered inside the real `.buttonStyle(.glass)` button on iOS 26+. */
  nativeIcon?: React.ReactNode;
  systemImage: string; glyph: string; label: string; onPress: () => void; size?: number; iconSize?: number; color?: string;
  /** A custom icon. When given, it replaces the system image. */
  children?: React.ReactNode;
  /** Use the blur fallback while a parent is sliding, if needed. */
  reduceTransparency?: boolean;
}) {
  const icon = children ?? (isIOS
    ? <SymbolView name={systemImage as any} size={iconSize} tintColor={color} />
    : <Text style={{ color, fontSize: iconSize, textAlign: 'center' }}>{glyph}</Text>);
  return (
    <GlassButton
      onPress={onPress}
      label={label}
      systemImage={systemImage}
      nativeLabel={nativeIcon}
      width={size}
      height={size}
      radius={size / 2}
    >
      {icon}
    </GlassButton>
  );
}

/** Round send button. Prominent green Liquid Glass when active; untinted Liquid Glass when disabled/busy. */
export function SendButton({ onPress, onStop, isDisabled, busy, size = 44 }: {
  onPress: () => void; onStop?: () => void; isDisabled?: boolean; busy?: boolean; size?: number;
}) {
  const off = !busy && isDisabled;
  const activeSend = !busy && !isDisabled;
  const color = isDisabled && !busy ? 'rgba(255,255,255,0.45)' : '#FFFFFF';
  return (
    <GlassButton
      onPress={() => { if (busy) onStop?.(); else onPress(); }}
      disabled={off}
      label={busy ? 'Stop' : 'Send message'}
      systemImage={busy ? 'stop.fill' : 'arrow.up'}
      width={size}
      height={size}
      radius={size / 2}
      hitSlop={8}
      prominent={activeSend}
      tintColor={activeSend ? '#0DB14B' : undefined}
      fallbackBg={busy ? 'rgba(255,255,255,0.16)' : activeSend ? '#0DB14B' : undefined}
    >
      <Svg width={size * 0.5} height={size * 0.5} viewBox="0 0 24 24" fill="none">
        {busy
          ? <Rect x="7" y="7" width="10" height="10" rx="2" fill={color} />
          : <Path d="M12 19V5M6 11l6-6 6 6" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />}
      </Svg>
    </GlassButton>
  );
}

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
