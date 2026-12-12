/**
 * The winter message bar, built from the approved HTML design.
 *
 * Every moving part runs on the native driver: the aurora wheel is a static
 * SVG that only rotates, the snow and stars are native opacity and transform
 * loops. Nothing is measured or laid out per frame.
 *
 * Closed state is not here: the plain dark bar stays in App.tsx. These parts
 * fade in when the bar is tall (focused, or with text in it).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import * as Haptics from 'expo-haptics';

const tap = () => { Haptics.selectionAsync().catch(() => undefined); };
const TAU = Math.PI * 2;

/** The three aurora colours of the design. */
const AURORA = ['#00e676', '#29d9ff', '#8b7bff', '#29d9ff', '#00e676'];
const AURORA_RGB = AURORA.map(hex => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
});

/** Colour of the conic gradient at t (0..1), the same five stops as the CSS. */
function auroraAt(t: number) {
  const x = (((t % 1) + 1) % 1) * 4;
  const i = Math.min(3, Math.floor(x));
  const f = x - i;
  const a = AURORA_RGB[i];
  const b = AURORA_RGB[i + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `rgb(${r},${g},${bl})`;
}

const pt = (cx: number, cy: number, r: number, a: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;

/** A pie slice of a disk, from angle a0 to a1. */
function diskPath(cx: number, cy: number, r: number, a0: number, a1: number) {
  const [x1, y1] = pt(cx, cy, r, a0);
  const [x2, y2] = pt(cx, cy, r, a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${cx} ${cy}L${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}Z`;
}

/** The conic wheel as flat slices. Drawn once; only the wrapper rotates. */
function useWheel(steps: number) {
  return useMemo(() => {
    const out: { d: string; fill: string }[] = [];
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps;
      const t1 = (i + 1) / steps;
      // A hair of overlap, so no seam shows between the slices.
      out.push({ d: diskPath(1, 1, 1, t0 * TAU - 0.02, t1 * TAU + 0.02), fill: auroraAt((t0 + t1) / 2) });
    }
    return out;
  }, [steps]);
}

/** True when the phone asks for less motion. Colours stay, movement stops. */
export function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduce(value); }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { alive = false; sub.remove(); };
  }, []);
  return reduce;
}

/** One 9 s linear turn, shared by the glow, the rim and the orbs. */
export function useAuroraSpin(active: boolean, reduce: boolean) {
  const spin = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active || reduce) { spin.stopAnimation(); return; }
    const loop = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 9000, easing: Easing.linear, useNativeDriver: true }));
    spin.setValue(0);
    loop.start();
    return () => { loop.stop(); };
  }, [active, reduce, spin]);
  return spin;
}

const turn = (spin: Animated.Value, backwards = false) => spin.interpolate({
  inputRange: [0, 1],
  outputRange: backwards ? ['0deg', '-360deg'] : ['0deg', '360deg'],
});

/** A rotating conic wheel, clipped to a rounded box. */
function Wheel({ size, spin, radius, children }: { size: number; spin: Animated.Value; radius: number; children?: React.ReactNode }) {
  const wheel = useWheel(size > 200 ? 48 : 72);
  const rotate = turn(spin);
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      <Animated.View style={{ position: 'absolute', width: size, height: size, left: '50%', top: '50%', marginLeft: -size / 2, marginTop: -size / 2, transform: [{ rotate }] }}>
        <Svg width={size} height={size} viewBox="0 0 2 2">
          {wheel.map((w, i) => <Path key={i} d={w.d} fill={w.fill} />)}
        </Svg>
      </Animated.View>
      {children}
    </View>
  );
}

/**
 * The aurora halo behind the bar: a conic wheel blurred by three soft copies.
 * Brightens from .45 to .8 while the field has focus.
 */
export function AuroraGlow({ width, height, radius, focused, spin, reduce }: {
  width: number; height: number; radius: number; focused: boolean; spin: Animated.Value; reduce: boolean;
}) {
  const focus = useRef(new Animated.Value(focused ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(focus, { toValue: focused ? 1 : 0, duration: 400, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, [focused, focus]);
  const opacity = focus.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0.8] });
  const box = { position: 'absolute' as const, left: -10, top: -10, right: -10, bottom: -10 };
  // Three layers, each a little bigger and fainter: a cheap, smooth blur.
  const layers = [
    { pad: 0, alpha: 1 },
    { pad: 5, alpha: 0.5 },
    { pad: 10, alpha: 0.22 },
  ];
  const size = Math.ceil(Math.hypot(width, height)) + 24;
  const rotate = turn(spin);
  return (
    <Animated.View pointerEvents="none" style={[box, { opacity }]}>
      {layers.map(layer => (
        <View
          key={layer.pad}
          style={{
            position: 'absolute',
            left: -layer.pad, top: -layer.pad, right: -layer.pad, bottom: -layer.pad,
            borderRadius: radius + 8 + layer.pad, overflow: 'hidden', opacity: layer.alpha,
          }}
        >
          <Animated.View style={{ position: 'absolute', width: size, height: size, left: '50%', top: '50%', marginLeft: -size / 2, marginTop: -size / 2, transform: [{ rotate }] }}>
            <Svg width={size} height={size} viewBox="0 0 2 2">
              <GlowWheel />
            </Svg>
          </Animated.View>
        </View>
      ))}
    </Animated.View>
  );
}

function GlowWheel() {
  const wheel = useWheel(48);
  return <G>{wheel.map((w, i) => <Path key={i} d={w.d} fill={w.fill} />)}</G>;
}

/* ---------- procedural frost, the same PRNG and recursion as the design ---------- */

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clusterPath(ox: number, oy: number, base: number, seed: number, size: number) {
  const r = mulberry32(seed);
  let d = '';
  const branch = (x: number, y: number, a: number, len: number, depth: number) => {
    if (depth === 0 || len < 3) return;
    const x2 = x + Math.cos(a) * len;
    const y2 = y + Math.sin(a) * len;
    d += `M${x.toFixed(1)} ${y.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
    for (let i = 1; i <= 3; i++) {
      const t = i / 4;
      const bx = x + (x2 - x) * t;
      const by = y + (y2 - y) * t;
      branch(bx, by, a + 0.75, len * 0.36 * (1 - t * 0.25), depth - 1);
      branch(bx, by, a - 0.75, len * 0.36 * (1 - t * 0.25), depth - 1);
    }
    branch(x2, y2, a + (r() - 0.5) * 0.35, len * 0.55, depth - 1);
  };
  for (let i = 0; i < 5; i++) branch(ox, oy, base + (i - 2) * 0.32 + (r() - 0.5) * 0.1, size * (0.7 + r() * 0.4), 3);
  return d;
}

/* ---------- snow and stars ---------- */

type Flake = { x: number; size: number; duration: number; delay: number; near: boolean; sway: number; swayDuration: number; opacity: number };

function useFlakes(width: number, count: number): Flake[] {
  return useMemo(() => Array.from({ length: count }, (_, i) => {
    const near = i % 3 === 0;
    return {
      x: Math.random() * Math.max(1, width),
      size: near ? 1.2 + Math.random() * 1.6 : 0.4 + Math.random() * 0.7,
      duration: near ? 9000 + Math.random() * 6000 : 14000 + Math.random() * 9000,
      delay: Math.random() * 6000,
      near,
      sway: near ? 5 + Math.random() * 5 : 1.5 + Math.random() * 2.5,
      swayDuration: 2400 + Math.random() * 1600,
      opacity: near ? 0.75 : 0.28,
    };
  }), [width, count]);
}

/** Snow, its sine sway and the five twinkling stars, drawn over the bar. */
function SnowLayer({ width, height, reduce }: { width: number; height: number; reduce: boolean }) {
  const flakes = useFlakes(width, 12);
  const anims = useMemo(() => flakes.map(() => ({ y: new Animated.Value(0), x: new Animated.Value(0) })), [flakes]);

  useEffect(() => {
    if (reduce) return;
    const loops: Animated.CompositeAnimation[] = [];
    flakes.forEach((flake, i) => {
      const a = anims[i];
      const fall = Animated.loop(Animated.sequence([
        Animated.delay(flake.delay),
        Animated.timing(a.y, { toValue: 1, duration: flake.duration, easing: Easing.linear, useNativeDriver: true }),
      ]));
      const swayLoop = Animated.loop(Animated.sequence([
        Animated.timing(a.x, { toValue: 1, duration: flake.swayDuration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(a.x, { toValue: 0, duration: flake.swayDuration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]));
      fall.start();
      swayLoop.start();
      loops.push(fall, swayLoop);
    });
    return () => loops.forEach(loop => loop.stop());
  }, [anims, flakes, reduce]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {flakes.map((flake, i) => {
        const a = anims[i];
        const translateY = a.y.interpolate({ inputRange: [0, 1], outputRange: [-4, height + 6] });
        const translateX = a.x.interpolate({ inputRange: [0, 1], outputRange: [-flake.sway, flake.sway] });
        return (
          <Animated.View
            key={i}
            style={{
              position: 'absolute', left: flake.x, top: 0, width: flake.size * 2, height: flake.size * 2, borderRadius: flake.size,
              backgroundColor: flake.near ? '#FFFFFF' : '#D8EEFF', opacity: flake.opacity,
              transform: [{ translateY }, { translateX }],
            }}
          />
        );
      })}
    </View>
  );
}

function Stars({ width, height, reduce }: { width: number; height: number; reduce: boolean }) {
  const stars = useMemo(() => Array.from({ length: 5 }, () => ({
    x: width * 0.1 + Math.random() * width * 0.8,
    y: height * 0.1 + Math.random() * height * 0.8,
    s: 2 + Math.random() * 1.5,
    duration: 1400 + Math.random() * 1600,
  })), [width, height]);
  const fades = useMemo(() => stars.map(() => new Animated.Value(0)), [stars]);

  useEffect(() => {
    if (reduce) return;
    const loops = fades.map((value, i) => Animated.loop(Animated.sequence([
      Animated.timing(value, { toValue: 1, duration: stars[i].duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(value, { toValue: 0, duration: stars[i].duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ])));
    loops.forEach(loop => loop.start());
    return () => loops.forEach(loop => loop.stop());
  }, [fades, stars, reduce]);

  return (
    <>
      {stars.map((star, i) => {
        const opacity = fades[i].interpolate({ inputRange: [0, 1], outputRange: [0.12, 0.85] });
        return (
          <Animated.View key={i} style={{ position: 'absolute', left: star.x, top: star.y, opacity }} pointerEvents="none">
            <Svg width={star.s * 3} height={star.s * 3}>
              <Path
                d={`M${star.s * 1.5} 0V${star.s * 3}M0 ${star.s * 1.5}H${star.s * 3}`}
                stroke="#eaf7ff" strokeWidth={1} strokeLinecap="round"
              />
            </Svg>
          </Animated.View>
        );
      })}
    </>
  );
}

/**
 * Everything that sits on the tall bar: the 1.5 px aurora rim, the three ice
 * facets, the frost crystals, the snow and the stars.
 */
export function WinterSurface({ width, height, radius, spin, reduce, base }: {
  width: number; height: number; radius: number; spin: Animated.Value; reduce: boolean; base: string;
}) {
  const size = Math.ceil(Math.hypot(width, height)) + 16;
  const frost = useMemo(() => {
    const s = Math.min(width, height * 2.2) * 0.2;
    return `${clusterPath(0, 0, Math.PI / 4, 7, s)}${clusterPath(width, height, Math.PI * 1.25, 19, s * 0.85)}`;
  }, [width, height]);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Aurora rim: the wheel shows through a 1.5 px gap around a dark face. */}
      <Wheel size={size} spin={spin} radius={radius}>
        <View
          style={{
            position: 'absolute', left: 1.5, top: 1.5, right: 1.5, bottom: 1.5,
            borderRadius: Math.max(0, radius - 1.5), backgroundColor: base,
          }}
        />
      </Wheel>

      {/* Ice facets over the surface. */}
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <LinearGradient id="zenFacet1" x1="0.15" y1="0" x2="0.85" y2="1">
            <Stop offset="0.58" stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset="0.58" stopColor="#FFFFFF" stopOpacity={0.035} />
            <Stop offset="0.76" stopColor="#FFFFFF" stopOpacity={0.035} />
            <Stop offset="0.76" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id="zenFacet2" x1="0.7" y1="0" x2="0.2" y2="1">
            <Stop offset="0.82" stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset="0.82" stopColor="#FFFFFF" stopOpacity={0.05} />
            <Stop offset="0.91" stopColor="#FFFFFF" stopOpacity={0.05} />
            <Stop offset="0.91" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id="zenFacet3" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.07} />
            <Stop offset="0.3" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#zenFacet1)" />
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#zenFacet2)" />
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#zenFacet3)" />
      </Svg>

      {/* Frost crystals in two corners. */}
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Path d={frost} stroke="#96D7FF" strokeOpacity={0.13} strokeWidth={3.2} fill="none" strokeLinecap="round" />
        <Path d={frost} stroke="#E1F3FF" strokeOpacity={0.22} strokeWidth={1.4} fill="none" strokeLinecap="round" />
      </Svg>

      <SnowLayer width={width} height={height} reduce={reduce} />
    </View>
  );
}

/** 46 px glass orb: top light, inner shadow, counter-rotating rim, glint, press .93. */
export function GlassOrb({ size = 46, label, onPress, spin, children }: {
  size?: number; label: string; onPress: () => void; spin: Animated.Value; children: React.ReactNode;
}) {
  const r = size / 2;
  const press = useRef(new Animated.Value(0)).current;
  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.93] });
  const rotate = turn(spin, true);
  const wheel = useWheel(36);
  const inner = size - 2;

  return (
    <Animated.View style={{ width: size, height: size, transform: [{ scale }] }}>
      <Pressable
        onPress={() => { tap(); onPress(); }}
        onPressIn={() => Animated.timing(press, { toValue: 1, duration: 140, useNativeDriver: true }).start()}
        onPressOut={() => Animated.timing(press, { toValue: 0, duration: 180, useNativeDriver: true }).start()}
        accessibilityRole="button"
        accessibilityLabel={label}
        hitSlop={6}
        style={{ width: size, height: size, borderRadius: r }}
      >
        <View style={{ width: size, height: size, borderRadius: r, overflow: 'hidden' }}>
          {/* Counter-rotating rim, seen through the 1 px edge. */}
          <Animated.View style={{ position: 'absolute', width: size, height: size, transform: [{ rotate }] }}>
            <Svg width={size} height={size} viewBox="0 0 2 2">
              <G opacity={0.85}>{wheel.map((w, i) => <Path key={i} d={w.d} fill={w.fill} fillOpacity={0.75} />)}</G>
            </Svg>
          </Animated.View>
          {/* The glass face covers the wheel except the outer pixel. */}
          <Svg width={inner} height={inner} style={{ position: 'absolute', left: 1, top: 1 }}>
            <Defs>
              <RadialGradient id="zenOrbFace" cx="30%" cy="12%" r="120%">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.3} />
                <Stop offset="0.42" stopColor="#FFFFFF" stopOpacity={0.05} />
                <Stop offset="1" stopColor="#050C14" stopOpacity={0.5} />
              </RadialGradient>
              <RadialGradient id="zenOrbInner" cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor="#000000" stopOpacity={0} />
                <Stop offset="0.72" stopColor="#000000" stopOpacity={0} />
                <Stop offset="1" stopColor="#000000" stopOpacity={0.4} />
              </RadialGradient>
              <LinearGradient id="zenOrbGlint" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.55} />
                <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Circle cx={inner / 2} cy={inner / 2} r={inner / 2} fill="#2D465F" fillOpacity={0.35} />
            <Circle cx={inner / 2} cy={inner / 2} r={inner / 2} fill="url(#zenOrbFace)" />
            <Circle cx={inner / 2} cy={inner / 2} r={inner / 2} fill="url(#zenOrbInner)" />
            <Circle cx={inner / 2} cy={inner / 2} r={inner / 2 - 0.5} fill="none" stroke="#FFFFFF" strokeOpacity={0.55} strokeWidth={1} />
            <Ellipse
              cx={inner * 0.41} cy={inner * 0.15} rx={inner * 0.23} ry={inner * 0.12}
              fill="url(#zenOrbGlint)"
              transform={`rotate(-12 ${inner * 0.41} ${inner * 0.15})`}
            />
          </Svg>
        </View>
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          {children}
        </View>
      </Pressable>
    </Animated.View>
  );
}

/**
 * Send button of the design: a dim white arrow when there is nothing to send,
 * a green gradient with a dark green arrow and a green glow when there is.
 */
export function WinterSendOrb({ size = 46, busy, isDisabled, onPress, onStop }: {
  size?: number; busy?: boolean; isDisabled?: boolean; onPress: () => void; onStop?: () => void;
}) {
  const r = size / 2;
  const press = useRef(new Animated.Value(0)).current;
  const scale = press.interpolate({ inputRange: [0, 1], outputRange: [1, 0.93] });
  const on = !busy && !isDisabled;

  return (
    <Animated.View style={[{ width: size, height: size, transform: [{ scale }] }, on ? styles.sendGlow : null]}>
      <Pressable
        onPress={() => { if (!busy && isDisabled) return; tap(); if (busy) onStop?.(); else onPress(); }}
        onPressIn={() => Animated.timing(press, { toValue: 1, duration: 140, useNativeDriver: true }).start()}
        onPressOut={() => Animated.timing(press, { toValue: 0, duration: 180, useNativeDriver: true }).start()}
        accessibilityRole="button"
        accessibilityLabel={busy ? 'Stop' : 'Send message'}
        accessibilityState={{ disabled: !!(!busy && isDisabled) }}
        hitSlop={8}
        style={{ width: size, height: size, borderRadius: r }}
      >
        <Svg width={size} height={size}>
          <Defs>
            <LinearGradient id="zenSendFace" x1="0.1" y1="0" x2="0.9" y2="1">
              <Stop offset="0" stopColor="#0DB14B" />
              <Stop offset="0.5" stopColor="#0DB14B" />
              <Stop offset="1" stopColor="#0DB14B" />
            </LinearGradient>
            <RadialGradient id="zenSendSheen" cx="30%" cy="12%" r="120%">
              <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.75} />
              <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id="zenSendInner" cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor="#006E46" stopOpacity={0} />
              <Stop offset="0.68" stopColor="#006E46" stopOpacity={0} />
              <Stop offset="1" stopColor="#006E46" stopOpacity={0.45} />
            </RadialGradient>
          </Defs>
          {on ? null : <Circle cx={r} cy={r} r={r - 0.5} fill="#2D465F" fillOpacity={0.35} stroke="#FFFFFF" strokeOpacity={0.18} strokeWidth={1} />}
          {on ? <Circle cx={r} cy={r} r={r - 0.5} fill="url(#zenSendFace)" /> : null}
          {on ? <Circle cx={r} cy={r} r={r - 0.5} fill="url(#zenSendSheen)" /> : null}
          {on ? <Circle cx={r} cy={r} r={r - 0.5} fill="url(#zenSendInner)" /> : null}
          {on ? <Circle cx={r} cy={r} r={r - 1} fill="none" stroke="#FFFFFF" strokeOpacity={0.25} strokeWidth={1} /> : null}
        </Svg>
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <Svg width={size * 0.46} height={size * 0.46} viewBox="0 0 24 24" fill="none">
            {busy
              ? <Rect x={7} y={7} width={10} height={10} rx={2} fill={on ? '#032312' : 'rgba(230,244,255,0.5)'} />
              : <Path
                d="M12 19V5M6 11l6-6 6 6"
                stroke={on ? '#032312' : 'rgba(230,244,255,0.85)'}
                strokeWidth={2.4}
                strokeLinecap="round"
                strokeLinejoin="round"
              />}
          </Svg>
        </View>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // The green halo of the send button when it is live.
  sendGlow: { shadowColor: '#0DB14B', shadowOpacity: 0.65, shadowRadius: 13, shadowOffset: { width: 0, height: 3 }, elevation: 6 },
});
