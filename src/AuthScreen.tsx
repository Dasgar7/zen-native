import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, Image, Linking, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';
import { API_BASE } from './env';
import { useAuth } from './auth';
import { GoogleContinueButton } from './google';
import { PhoneAuth } from './PhoneAuth';

const tap = () => { Haptics.selectionAsync().catch(() => undefined); };
const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');
const FLAKE_COUNT = 50;

function Glyph({ ios, android, size = 18, color = '#F4F4F5' }: { ios: string; android: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={ios as never} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 1, lineHeight: size + 2 }}>{android}</Text>;
}

/**
 * Quiet winter behind the sign in screen: a cold glow at the top, slow snow,
 * and a little frost at the bottom edge. One animated value drives every flake
 * on the UI thread, and the whole layer ignores touches.
 */
function WinterBackdrop() {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(Animated.timing(progress, {
      toValue: 1,
      duration: 16000,
      easing: Easing.linear,
      useNativeDriver: true,
    }));
    loop.start();
    // The loop stops as soon as the screen goes away (sign in, or the phone flow).
    return () => loop.stop();
  }, [progress]);

  // Flakes are made once, so a re-render never moves them.
  const flakes = useMemo(() => Array.from({ length: FLAKE_COUNT }, (_, index) => {
    const size = 1.5 + Math.random() * 2.5;
    return {
      index,
      left: Math.random() * SCREEN_W,
      size,
      opacity: 0.25 + Math.random() * 0.35,
      drift: (Math.random() - 0.5) * 44,
      start: -40 - Math.random() * SCREEN_H,
    };
  }), []);

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Cold green-white glow behind the swirl logo. */}
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%">
        <Defs>
          <RadialGradient id="zenWinterGlow" cx="50%" cy="0%" r="70%">
            <Stop offset="0" stopColor="#0DB14B" stopOpacity={0.16} />
            <Stop offset="0.45" stopColor="#CFF7DE" stopOpacity={0.05} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#zenWinterGlow)" />
      </Svg>

      {flakes.map(flake => {
        const translateY = progress.interpolate({
          inputRange: [0, 1],
          outputRange: [flake.start, flake.start + SCREEN_H + 80],
        });
        const translateX = progress.interpolate({ inputRange: [0, 1], outputRange: [0, flake.drift] });
        // Fade in at the top and out at the bottom, so the restart is never seen.
        const opacity = progress.interpolate({
          inputRange: [0, 0.08, 0.9, 1],
          outputRange: [0, flake.opacity, flake.opacity, 0],
        });
        return (
          <Animated.View
            key={flake.index}
            style={{
              position: 'absolute',
              left: flake.left,
              top: 0,
              width: flake.size,
              height: flake.size,
              borderRadius: flake.size / 2,
              backgroundColor: '#FFFFFF',
              opacity,
              transform: [{ translateY }, { translateX }],
            }}
          />
        );
      })}

      {/* Light frost at the very bottom edge. */}
      <Svg style={styles.frost} width="100%" height={40}>
        <Defs>
          <LinearGradient id="zenFrost" x1="0" y1="1" x2="0" y2="0">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.1} />
            <Stop offset="1" stopColor="#FFFFFF" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill="url(#zenFrost)" />
      </Svg>
    </View>
  );
}

export function AuthScreen() {
  const insets = useSafeAreaInsets();
  const { commit } = useAuth();
  const [phoneFlow, setPhoneFlow] = useState(false);
  const [error, setError] = useState('');
  // The sign in screen fades in once the session check is done.
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [fade]);

  if (phoneFlow) return <PhoneAuth onCancel={() => setPhoneFlow(false)} />;

  return (
    <Animated.View style={[styles.root, { opacity: fade }]}>
      <StatusBar barStyle="light-content" />
      <WinterBackdrop />
      <ScrollView
        contentContainerStyle={[styles.wrap, { paddingTop: insets.top + 56, paddingBottom: insets.bottom + 20 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.brand}>
          <Image source={require('../assets/logo.png')} style={styles.logo} resizeMode="contain" />
          <Text style={styles.brandName}>Zen</Text>
        </View>

        <View style={styles.hero}>
          <Text style={styles.title}>Chat with Zen</Text>
          <Text style={styles.subtitle}>Ask anything. Get clear answers, with sources.</Text>
        </View>

        <View style={styles.actions}>
          {error ? <Text style={styles.error}>{error}</Text> : null}

          <GoogleContinueButton onSession={(session) => { commit(session).catch(() => undefined); }} onError={setError} />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue with phone"
            onPress={() => { tap(); setError(''); setPhoneFlow(true); }}
            style={({ pressed }) => [styles.phone, pressed && styles.pressed]}
          >
            <Glyph ios="phone.fill" android="✆" size={16} />
            <Text style={styles.phoneText}>Continue with phone</Text>
          </Pressable>
        </View>

        <Text style={styles.terms}>
          By continuing you agree to our{' '}
          <Text style={styles.termsLink} onPress={() => Linking.openURL(`${API_BASE}/terms`).catch(() => undefined)}>Terms</Text>
          {' '}and{' '}
          <Text style={styles.termsLink} onPress={() => Linking.openURL(`${API_BASE}/privacy`).catch(() => undefined)}>Privacy Policy</Text>.
        </Text>
      </ScrollView>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  frost: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  wrap: { flexGrow: 1, paddingHorizontal: 24 },
  brand: { alignItems: 'center' },
  logo: { width: 76, height: 76 },
  brandName: { color: '#F4F4F5', fontSize: 26, fontWeight: '700', marginTop: 10, letterSpacing: -0.3 },
  hero: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 40 },
  title: { color: '#F4F4F5', fontSize: 36, fontWeight: '700', textAlign: 'center', letterSpacing: -0.8 },
  subtitle: { color: '#8E8E93', fontSize: 17, textAlign: 'center', marginTop: 10, lineHeight: 23, maxWidth: 300 },
  actions: { gap: 12 },
  error: { color: '#FF6B6B', fontSize: 14, textAlign: 'center', marginBottom: 4, lineHeight: 19 },
  phone: { height: 56, borderRadius: 28, backgroundColor: '#1C1C1F', borderWidth: StyleSheet.hairlineWidth, borderColor: '#36363B', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  phoneText: { color: '#F4F4F5', fontSize: 17, fontWeight: '600' },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  terms: { color: '#71717A', fontSize: 12, textAlign: 'center', marginTop: 22, lineHeight: 18 },
  termsLink: { color: '#A1A1AA', textDecorationLine: 'underline' },
});
