/**
 * Native iOS glass for Zen.
 *
 * iOS 26+: Apple Liquid Glass via expo-glass-effect (`GlassView`).
 * Older iOS / Android / Reduce Transparency: expo-blur `BlurView` with a
 * dark chrome material, a light wash, a hairline rim, and a soft top highlight.
 *
 * GlassView must stay at opacity 1 (Apple drops the effect below that), so
 * press feedback is a spring scale, never a fade.
 */
import React, { useRef, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo, Animated, Platform, Pressable, StyleSheet, View,
  type StyleProp, type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from 'expo-haptics';

const isIOS = Platform.OS === 'ios';

/** Hairline specular rim used on every glass surface. */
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
 * Absolute-fill glass plate. Parent must clip with overflow hidden and the
 * same border radius.
 */
export function GlassFill({
  radius, light, interactive, forceFallback, style,
}: {
  radius: number;
  light?: boolean;
  interactive?: boolean;
  /** Use the blur fallback even on iOS 26 (for example while a parent is sliding). */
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
      <View pointerEvents="none" style={[plate, style]}>
        <GlassView
          glassEffectStyle="regular"
          colorScheme={light ? 'light' : 'dark'}
          isInteractive={interactive}
          tintColor={light ? 'rgba(255,255,255,0.22)' : 'rgba(16,16,18,0.32)'}
          style={StyleSheet.absoluteFill}
        />
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.rim, { borderRadius: radius, borderColor: rim }]} />
        <View pointerEvents="none" style={[styles.highlight, light && styles.highlightLight]} />
      </View>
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

/** Glass pill / rounded rectangle that wraps children (composer, search). */
export function GlassSurface({
  radius, light, interactive, forceFallback, style, children,
}: {
  radius: number;
  light?: boolean;
  interactive?: boolean;
  forceFallback?: boolean;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}) {
  return (
    <View style={[{ borderRadius: radius, overflow: 'hidden' }, style]}>
      <GlassFill radius={radius} light={light} interactive={interactive} forceFallback={forceFallback} />
      {children}
    </View>
  );
}

/** Pressable with a native-feeling spring scale and a light haptic. */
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
