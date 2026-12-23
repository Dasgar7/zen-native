/**
 * Native iOS glass for Zen.
 *
 * iOS 26+:
 *   - Buttons (`GlassButton` with `systemImage`): Real native SwiftUI `Button` via
 *     `@expo/ui/swift-ui` with `.buttonStyle(.glass)` / `.buttonStyle(.glassProminent)`
 *     and `.buttonBorderShape(.circle)` — Apple's genuine iOS 26 Liquid Glass button
 *     with native gel-stretch, soft swipe deformation, specular rim, and optical refraction.
 *   - Surfaces (`GlassFill`, `GlassSurface`, and custom-child `GlassButton`): Real
 *     `expo-glass-effect` `GlassView` (`UIGlassEffect`) with `borderRadius` directly on
 *     `GlassView`, untinted by default, unclipped, and `isInteractive`.
 * Older iOS / Android / Reduce Transparency: expo-blur `BlurView` fallback.
 */
import React, { useRef, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo, Animated, Platform, Pressable, StyleSheet, View,
  type ColorValue, type StyleProp, type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Host, Button as SwiftUIButton } from '@expo/ui/swift-ui';
import {
  accessibilityLabel, buttonBorderShape, buttonStyle, controlSize, disabled as disabledMod, labelStyle, tint,
} from '@expo/ui/swift-ui/modifiers';
import * as Haptics from 'expo-haptics';

const isIOS = Platform.OS === 'ios';

/** Hairline specular rim used ONLY on the non-iOS-26 blur/reduce-transparency fallback. */
export const GLASS_RIM = 'rgba(255,255,255,0.14)';
export const GLASS_RIM_LIGHT = 'rgba(0,0,0,0.08)';

export function liquidGlassAvailable(): boolean {
  if (!isIOS) return false;
  try {
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
}

let reduceTransparency = false;
let watchingReduce = false;
const reduceListeners = new Set<() => void>();

function watchReduceTransparency() {
  if (watchingReduce) return;
  watchingReduce = true;
  AccessibilityInfo.isReduceTransparencyEnabled()
    .then(value => {
      reduceTransparency = !!value;
      reduceListeners.forEach(fn => fn());
    })
    .catch(() => undefined);
  AccessibilityInfo.addEventListener('reduceTransparencyChanged', value => {
    reduceTransparency = !!value;
    reduceListeners.forEach(fn => fn());
  });
}

export function useReduceTransparency() {
  return useSyncExternalStore(
    onStoreChange => {
      watchReduceTransparency();
      const listener = () => onStoreChange();
      reduceListeners.add(listener);
      return () => { reduceListeners.delete(listener); };
    },
    () => reduceTransparency,
    () => false,
  );
}

export function tapHaptic() {
  Haptics.selectionAsync().catch(() => undefined);
}

/** True when this surface should render Apple Liquid Glass. */
export function useLiquidGlass(forceFallback = false) {
  const reduce = useReduceTransparency();
  return liquidGlassAvailable() && !reduce && !forceFallback;
}

/**
 * Absolute-fill glass plate (for animated containers like the expanding message bar).
 * On iOS 26+, renders `GlassView` directly with `borderRadius` so UIKit computes the
 * real Liquid Glass specular rim and refraction without clipping or blocking touches.
 */
export function GlassFill({
  radius, light, interactive, tintColor, forceFallback, style,
}: {
  radius: number;
  light?: boolean;
  interactive?: boolean;
  tintColor?: ColorValue;
  /** Use the blur fallback even on iOS 26. */
  forceFallback?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const glass = useLiquidGlass(forceFallback);
  const reduce = useReduceTransparency();
  const rim = light ? GLASS_RIM_LIGHT : GLASS_RIM;
  const plate: ViewStyle = {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    borderRadius: radius,
    overflow: 'hidden',
  };

  if (glass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={light ? 'light' : 'dark'}
        isInteractive={interactive}
        tintColor={tintColor}
        style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: 'transparent' }, style]}
      />
    );
  }

  if (reduce) {
    return (
      <View pointerEvents="none" style={[plate, style, { backgroundColor: light ? 'rgba(242,242,247,0.96)' : 'rgba(28,28,30,0.94)' }]}>
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.rim, { borderRadius: radius, borderColor: rim }]} />
      </View>
    );
  }

  return (
    <View pointerEvents="none" style={[plate, style]}>
      <BlurView
        tint={light ? 'systemChromeMaterialLight' : (isIOS ? 'systemChromeMaterialDark' : 'dark')}
        intensity={64}
        style={StyleSheet.absoluteFill}
      />
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: light ? 'rgba(255,255,255,0.22)' : 'rgba(10,10,12,0.28)' }]}
      />
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.rim, { borderRadius: radius, borderColor: rim }]} />
      <View pointerEvents="none" style={[styles.highlight, light && styles.highlightLight]} />
    </View>
  );
}

/**
 * Glass pill / rounded rectangle that wraps children (search fields, tool bars).
 * On iOS 26+, renders `GlassView` directly as the container so children mount inside
 * `glassEffectView.contentView` with unclipped native Liquid Glass.
 */
export function GlassSurface({
  radius, light, interactive, tintColor, forceFallback, style, children,
}: {
  radius: number;
  light?: boolean;
  interactive?: boolean;
  tintColor?: ColorValue;
  forceFallback?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const glass = useLiquidGlass(forceFallback);
  if (glass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={light ? 'light' : 'dark'}
        isInteractive={interactive}
        tintColor={tintColor}
        style={[{ borderRadius: radius, backgroundColor: 'transparent' }, style]}
      >
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
      <GlassFill radius={radius} light={light} interactive={interactive} tintColor={tintColor} forceFallback={forceFallback} />
      {children}
    </View>
  );
}

/**
 * Interactive native Liquid Glass circle button.
 * On iOS 26+ when `systemImage` is provided: renders a real SwiftUI `Button` with
 * `.buttonStyle(.glass)` / `.buttonStyle(.glassProminent)` and `.buttonBorderShape(.circle)`,
 * giving Apple's genuine iOS 26 gel-stretch, soft-swipe interaction, and specular refraction.
 */
export function GlassButton({
  onPress, label, systemImage, nativeLabel, width, height, radius, light, disabled, hitSlop = 6, prominent, tintColor, fallbackBg, forceFallback, style, children,
}: {
  onPress: () => void;
  label: string;
  systemImage?: string;
  /**
   * Custom SwiftUI label (e.g. the two-line Claude menu icon) drawn inside the real native
   * SwiftUI `.buttonStyle(.glass)` button on iOS 26+. Takes priority over `systemImage`.
   */
  nativeLabel?: React.ReactNode;
  width: number;
  height: number;
  radius: number;
  light?: boolean;
  disabled?: boolean;
  hitSlop?: number;
  prominent?: boolean;
  tintColor?: string;
  fallbackBg?: ColorValue;
  forceFallback?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  const glass = useLiquidGlass(forceFallback);
  if (glass && (systemImage || nativeLabel)) {
    const ctrlSize = width <= 38 ? 'regular' : 'large';
    return (
      <View style={[{ width, height, alignItems: 'center', justifyContent: 'center' }, style]}>
        <Host matchContents colorScheme={light ? 'light' : 'dark'}>
          <SwiftUIButton
            systemImage={nativeLabel ? undefined : (systemImage as any)}
            label={nativeLabel ? undefined : label}
            onPress={() => { if (disabled) return; tapHaptic(); onPress(); }}
            modifiers={[
              buttonStyle(prominent ? 'glassProminent' : 'glass'),
              buttonBorderShape('circle'),
              labelStyle('iconOnly'),
              controlSize(ctrlSize),
              accessibilityLabel(label),
              ...(prominent && tintColor ? [tint(tintColor)] : []),
              ...(disabled ? [disabledMod(true)] : []),
            ]}
          >
            {nativeLabel as React.ReactElement | undefined}
          </SwiftUIButton>
        </Host>
      </View>
    );
  }

  if (glass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme={light ? 'light' : 'dark'}
        isInteractive={!disabled}
        tintColor={tintColor}
        style={[{ width, height, borderRadius: radius, backgroundColor: 'transparent' }, style]}
      >
        <Pressable
          onPress={() => { if (disabled) return; tapHaptic(); onPress(); }}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !!disabled }}
          hitSlop={hitSlop}
          style={styles.fillCenter}
        >
          {children}
        </Pressable>
      </GlassView>
    );
  }

  return (
    <GlassPressable onPress={onPress} label={label} disabled={disabled} hitSlop={hitSlop} style={[{ width, height }, style]}>
      <View
        style={{
          width,
          height,
          borderRadius: radius,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          backgroundColor: fallbackBg ?? 'transparent',
        }}
      >
        {!fallbackBg ? <GlassFill radius={radius} light={light} forceFallback={forceFallback} /> : null}
        {children}
      </View>
    </GlassPressable>
  );
}

/** Pressable with a native-feeling spring scale and a light haptic (used for non-iOS-26 fallbacks). */
export function GlassPressable({
  onPress, label, disabled, hitSlop = 6, style, children,
}: {
  onPress: () => void;
  label: string;
  disabled?: boolean;
  hitSlop?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const scaleRef = useRef(new Animated.Value(1));
  const spring = (to: number) => {
    Animated.spring(scaleRef.current, {
      toValue: to,
      useNativeDriver: true,
      speed: to < 1 ? 42 : 28,
      bounciness: to < 1 ? 4 : 7,
    }).start();
  };
  return (
    <Animated.View style={{ transform: [{ scale: scaleRef.current }] }}>
      <Pressable
        onPress={() => { if (disabled) return; tapHaptic(); onPress(); }}
        onPressIn={() => { if (!disabled) spring(0.94); }}
        onPressOut={() => spring(1)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!disabled }}
        hitSlop={hitSlop}
        style={style}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fillCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  rim: { borderWidth: StyleSheet.hairlineWidth },
  highlight: {
    position: 'absolute',
    left: 10,
    right: 10,
    top: 0,
    height: StyleSheet.hairlineWidth * 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  highlightLight: { backgroundColor: 'rgba(255,255,255,0.55)' },
});
