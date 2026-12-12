import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, Easing, FlatList, Image, Keyboard, KeyboardAvoidingView, Linking, Modal, PanResponder,
  Platform, Pressable, SafeAreaView, ScrollView, Share, StatusBar, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as Speech from 'expo-speech';
import { SymbolView } from 'expo-symbols';
import * as SplashScreen from 'expo-splash-screen';
import { BlurView } from 'expo-blur';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { GlassCircleButton, type ChatMode } from './NativeControls';
import { AuroraGlow, GlassOrb, WinterSendOrb, WinterSurface, useAuroraSpin, useReduceMotion } from './src/WinterBar';
import { PREVIEW_MODE } from './src/preview';
import { supabase, type Thread } from './src/supabase';
import { domainOf, faviconOf, fromParts, newId, streamChat, type ChatMessage, type Source } from './src/chat';
import { Markdown } from './src/Markdown';
import { AuthScreen } from './src/AuthScreen';
import { AuthProvider, useAuth } from './src/auth';
import { SettingsScreen } from './src/Settings';
import { ToolsScreen } from './src/Tools';
import { Onboarding } from './src/Onboarding';
import { PhoneAuth } from './src/PhoneAuth';
import { ThemeProvider, useTheme } from './src/theme';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from './src/api';
import { ACCENT } from './src/config';
import { API_BASE } from './src/env';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const tap = () => { Haptics.selectionAsync().catch(() => undefined); };

function Icon({ name, glyph, size = 20, color = '#F4F4F5' }: { name: string; glyph: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={name as any} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 2, width: size + 2, textAlign: 'center' }}>{glyph}</Text>;
}

// ---- Line icons (menu, new chat, plus, mic, wave) ----
const stroke = (color: string) => ({ stroke: color, strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const });

// Two lines, the top one longer, like the ChatGPT menu icon.
function MenuGlyph({ size = 22, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 8.5h16" {...stroke(color)} />
      <Path d="M4 15.5h10" {...stroke(color)} />
    </Svg>
  );
}

function ComposeGlyph({ size = 22, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" {...stroke(color)} />
      <Path d="M18.375 2.625a2.121 2.121 0 1 1 3 3L12 15l-4 1 1-4Z" {...stroke(color)} />
    </Svg>
  );
}

function PlusGlyph({ size = 22, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 5v14" {...stroke(color)} />
      <Path d="M5 12h14" {...stroke(color)} />
    </Svg>
  );
}

function MicGlyph({ size = 22, color = '#FFFFFF' }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3Z" {...stroke(color)} />
      <Path d="M5 11a7 7 0 0 0 14 0" {...stroke(color)} />
      <Path d="M12 18v3" {...stroke(color)} />
    </Svg>
  );
}

/** Round frosted-glass button: blurred dark disk, hairline edge, white icon. */
function GlassCircle({ size, label, onPress, children, style }: {
  size: number; label: string; onPress: () => void; children: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const r = size / 2;
  return (
    <Pressable
      onPress={() => { tap(); onPress(); }}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      style={({ pressed }) => [{ width: size, height: size, borderRadius: r, opacity: pressed ? 0.7 : 1 }, style]}
    >
      <BlurView tint="dark" intensity={60} style={[styles.glassDisk, { borderRadius: r }]}>
        {children}
      </BlurView>
    </Pressable>
  );
}

function greeting(name: string) {
  const h = new Date().getHours();
  const part = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return name ? `${part}, ${name}` : part;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider><Root /></AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const { status, session } = useAuth();
  const { scheme } = useTheme();
  const barStyle = scheme === 'dark' ? 'light-content' : 'dark-content';
  const ready = status !== 'loading';

  // Keep the splash up until the session check is done and the first screen
  // is on screen. Then it fades out over 250 ms.
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => { SplashScreen.hideAsync().catch(() => undefined); }, 0);
    return () => clearTimeout(timer);
  }, [ready]);

  // The black view sits under the splash, so there is no white frame.
  if (!ready) return <View style={styles.boot}><StatusBar barStyle="light-content" /></View>;
  return <>
    <StatusBar barStyle={barStyle} />
    {session ? <ZenApp key={session.user.id} session={session} /> : <AuthScreen />}
  </>;
}

function ZenApp({ session }: { session: Session }) {
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const { signOut: endSession } = useAuth();
  const { c } = useTheme();

  // ---- Settings and Tools pages slide in from the right ----
  const [page, setPage] = useState<'chat' | 'settings' | 'tools'>('chat');
  const [pageVisible, setPageVisible] = useState(false);
  const pageX = useRef(new Animated.Value(screenW)).current;
  const [phoneFlow, setPhoneFlow] = useState(false);
  const openPage = useCallback((next: 'settings' | 'tools') => {
    pageX.setValue(screenW);
    setPage(next);
    setPageVisible(true);
    Animated.timing(pageX, { toValue: 0, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [pageX, screenW]);
  const closePage = useCallback(() => {
    Animated.timing(pageX, { toValue: screenW, duration: 240, easing: Easing.in(Easing.cubic), useNativeDriver: true })
      .start(({ finished }) => { if (finished) { setPageVisible(false); setPage('chat'); } });
  }, [pageX, screenW]);

  // ---- "Make it yours" shows once per account ----
  const [onboard, setOnboard] = useState<'unknown' | 'show' | 'hidden'>('unknown');
  useEffect(() => {
    // The screenshot build has no account, so it never shows "Make it yours".
    if (PREVIEW_MODE) { setOnboard('hidden'); return; }
    AsyncStorage.getItem(`zen.onboarded.${session.user.id}`)
      .then(value => setOnboard(value ? 'hidden' : 'show'))
      .catch(() => setOnboard('hidden'));
  }, [session.user.id]);
  const finishOnboarding = useCallback(() => {
    AsyncStorage.setItem(`zen.onboarded.${session.user.id}`, '1').catch(() => undefined);
    setOnboard('hidden');
  }, [session.user.id]);

  const nameParts = (session.user.name || '').trim();
  const fullName: string = nameParts || session.user.email?.split('@')[0] || session.user.phone || 'You';
  const firstName = nameParts ? nameParts.split(' ')[0] : '';
  const avatarLetter = (nameParts || session.user.email || 'Zen').slice(0, 1).toUpperCase();
  const avatarUrl: string | undefined = session.user.avatarUrl;

  const [threads, setThreads] = useState<Thread[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  // The bar stays tall while it has text, even with the keyboard down.
  const draftHasText = useRef(false);
  draftHasText.current = draft.trim().length > 0;
  // The screenshot build opens on the closed bar, so the flow can tap it.
  useEffect(() => {
    if (PREVIEW_MODE) return;
    const t = setTimeout(() => inputRef.current?.focus(), 450);
    return () => clearTimeout(t);
  }, []);
  const [mode, setMode] = useState<ChatMode>('fast');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [sourcesFor, setSourcesFor] = useState<Source[] | null>(null);
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const abortRef = useRef<AbortController | null>(null);

  // ---- Message bar motion: rests as a pill, grows when the keyboard opens ----
  const expand = useRef(new Animated.Value(0)).current;
  const grow = useCallback((to: number) => {
    Animated.timing(expand, { toValue: to, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [expand]);
  // The content and the bar fade in and settle up by 12 points on mount.
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [fade]);
  const settle = fade.interpolate({ inputRange: [0, 1], outputRange: [12, 0], extrapolate: 'clamp' });
  // The keyboard opening or closing also grows or shrinks the bar.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(Platform.OS === 'ios' ? 52 : 82);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, e => { setKeyboardHeight(e.endCoordinates.height); grow(1); });
    const hide = Keyboard.addListener(hideEvent, () => { setKeyboardHeight(0); grow(draftHasText.current ? 1 : 0); });
    return () => { show.remove(); hide.remove(); };
  }, [grow]);
  // Keep the grown bar fully visible above the keyboard. On a short screen it
  // shrinks to 88 instead of 100.
  const grownBar = useMemo(() => {
    if (!keyboardHeight || !headerHeight) return 102;
    const room = screenH - keyboardHeight - insets.top - headerHeight - 14;
    return room >= 102 ? 102 : 90;
  }, [keyboardHeight, headerHeight, screenH, insets.top]);
  const barHeight = expand.interpolate({ inputRange: [0, 1], outputRange: [58, grownBar], extrapolate: 'clamp' });
  // The tall bar takes the 30 pt radius and the 46 pt orbs of the design.
  const barRadius = expand.interpolate({ inputRange: [0, 1], outputRange: [28, 30], extrapolate: 'clamp' });
  const restFade = expand.interpolate({ inputRange: [0, 0.5], outputRange: [1, 0], extrapolate: 'clamp' });
  const growFade = expand.interpolate({ inputRange: [0.4, 1], outputRange: [0, 1], extrapolate: 'clamp' });
  const secondRowHeight = expand.interpolate({ inputRange: [0, 1], outputRange: [0, grownBar - 58], extrapolate: 'clamp' });

  // ---- Winter bar: only the tall state changes, the closed bar stays plain ----
  const [focused, setFocused] = useState(false);
  const [winterMounted, setWinterMounted] = useState(false);
  const winterFade = useRef(new Animated.Value(0)).current;
  const [barWidth, setBarWidth] = useState(Math.round(screenW - 24));
  const reduceMotion = useReduceMotion();
  const tall = focused || draft.trim().length > 0;
  const winterSpin = useAuroraSpin(tall || winterMounted, reduceMotion);
  useEffect(() => {
    if (tall) setWinterMounted(true);
    const anim = Animated.timing(winterFade, {
      toValue: tall ? 1 : 0,
      duration: tall ? 260 : 200,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => { if (finished && !tall) setWinterMounted(false); });
    return () => anim.stop();
  }, [tall, winterFade]);
  // When the bar is open the "+" leaves the text line, so the text starts at the
  // left edge of the bar (20 pt), in line with the "+" below it.
  const plusWidth = expand.interpolate({ inputRange: [0, 1], outputRange: [44, 0], extrapolate: 'clamp' });

  const loadThreads = useCallback(async () => {
    const { data, error } = await supabase.from('threads').select('id,title,updated_at,is_pinned')
      .order('is_pinned', { ascending: false }).order('updated_at', { ascending: false });
    if (!error && data) setThreads(data as Thread[]);
  }, []);
  useEffect(() => { loadThreads(); }, [loadThreads]);

  // ---- Swipeable sidebar (only the chat slides right, the drawer sits still) ----
  const drawerW = Math.round(Math.min(screenW * 0.82, 360));
  const drawerX = useRef(new Animated.Value(0)).current;
  const openRef = useRef(false);
  const dragStart = useRef(0);
  // The open state lands at the start, so the dim layer and the menu button
  // answer at once and the panel follows the finger without a hop.
  const [drawerActive, setDrawerActive] = useState(false);
  const [drawerSliding, setDrawerSliding] = useState(false);
  // Guards so a double tap cannot start a second run.
  const drawerAnimating = useRef(false);
  const drawerTarget = useRef(false);
  const setDrawer = useCallback((open: boolean, from = -1) => {
    if (drawerAnimating.current && drawerTarget.current === open) return;
    if (!drawerAnimating.current && open === openRef.current && from < 0) return;
    if (open !== openRef.current) tap();
    openRef.current = open;
    drawerAnimating.current = true;
    drawerTarget.current = open;
    setDrawerActive(open);
    setDrawerSliding(true);
    if (!open) { setSearching(false); setSearch(''); Keyboard.dismiss(); }
    Animated.timing(drawerX, {
      toValue: open ? drawerW : 0,
      // A steady 250 ms both ways: no jump at the start, no snap at the end.
      duration: 250,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: true,
    }).start(({ finished }) => {
      drawerAnimating.current = false;
      setDrawerSliding(false);
      if (!finished) return;
      // The chat list loads after the run, so no network re-render lands mid-slide.
      if (open) loadThreads();
    });
  }, [drawerW, drawerX, loadThreads]);
  const pan = useMemo(() => {
    const finish = (dx: number, vx: number) => {
      const pos = clamp(dragStart.current + dx, 0, drawerW);
      const open = vx > 0.35 ? true : vx < -0.35 ? false : pos > drawerW / 2;
      setDrawer(open, pos);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => {
        if (Math.abs(g.dx) < 12 || Math.abs(g.dx) < Math.abs(g.dy) * 1.5) return false;
        return openRef.current ? g.dx < 0 : g.dx > 0;
      },
      onPanResponderGrant: (_, g) => {
        // The finger takes over from the same point on screen.
        drawerAnimating.current = false;
        drawerTarget.current = openRef.current;
        setDrawerSliding(true);
        drawerX.stopAnimation();
        // The responder only starts after 12 px, so the baseline is the value
        // the panel had when the gesture began, not where the finger is now.
        dragStart.current = (openRef.current ? drawerW : 0) - g.dx;
        drawerX.stopAnimation(value => { dragStart.current = value - g.dx; });
      },
      onPanResponderMove: (_, g) => { drawerX.setValue(clamp(dragStart.current + g.dx, 0, drawerW)); },
      onPanResponderRelease: (_, g) => finish(g.dx, g.vx),
      onPanResponderTerminate: (_, g) => finish(g.dx, g.vx),
      onPanResponderTerminationRequest: () => false,
    });
  }, [drawerW, drawerX, setDrawer]);

  const stopStream = useCallback(() => { abortRef.current?.abort(); abortRef.current = null; }, []);
  const stopSpeaking = useCallback(() => { Speech.stop().catch(() => undefined); setSpeakingId(null); }, []);

  const openThread = useCallback(async (id: string) => {
    stopStream(); stopSpeaking();
    setDrawer(false);
    if (id === currentId) return;
    setCurrentId(id); setMessages([]); setDraft(''); setStatus(''); setLoadingThread(true);
    const { data, error } = await supabase.from('messages').select('message_id,role,parts').eq('thread_id', id).order('created_at');
    setLoadingThread(false);
    if (error) { Alert.alert('Couldn’t open chat', error.message); return; }
    setMessages((data || []).map((r: any) => fromParts(r.message_id, r.role, r.parts)));
    setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 60);
  }, [currentId, setDrawer, stopStream, stopSpeaking]);

  const newChat = useCallback(() => {
    tap(); stopStream(); stopSpeaking();
    setCurrentId(null); setMessages([]); setDraft(''); setStatus('');
    if (openRef.current) setDrawer(false);
    setTimeout(() => inputRef.current?.focus(), 300);
  }, [setDrawer, stopStream, stopSpeaking]);
