import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, AppState, Easing, FlatList, Image, Keyboard, KeyboardAvoidingView, Linking, Modal, PanResponder,
  Platform, Pressable, SafeAreaView, ScrollView, Share, StatusBar, StyleSheet, Text, TextInput, View, useWindowDimensions,
  type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as Speech from 'expo-speech';
import { SymbolView } from 'expo-symbols';
import * as SplashScreen from 'expo-splash-screen';
import Svg, { Path, Circle } from 'react-native-svg';
import { GlassCircleButton, SymbolLabel, GhostLabel, type ChatMode } from './NativeControls';
import { ChatHeaderMenu, type ChatMenuAction } from './src/ChatHeaderMenu';
import { GlassFill, GlassSurface } from './src/NativeGlass';
import { GlassTabBar, GenerateScreen, ViewScreen, TAB_BAR_HEIGHT, type ZenTab } from './src/ZenTabs';
import { PREVIEW_EMPTY, PREVIEW_MODE, previewAnswerFor } from './src/preview';
import { domainOf, newId, streamChat, type Attachment, type ChatMessage, type Source } from './src/chat';
import { PlusSheet, type PlusAction } from './src/PlusSheet';
import { pickFile, pickImage, pickVideo } from './src/attachments';
import { ArtifactCard } from './src/ArtifactCard';
import { flushOutbox, messageFromStored, mutateCache, queueMessageInCache, remapChatInCache, storedFromMessage, titleFromText, type Chat, type StoredMessage } from './src/chats';
import { SourceLogo, SourceSheetRow, SourcesPill, openSource } from './src/SearchSources';
import { BareButton, GlassBackdrop, RoundButton, SendButton } from './src/BarButtons';
import { MessageMenu, SelectTextSheet, type MessageMenuAction, type MessageMenuAnchor } from './src/MessageMenu';
import { HtmlCard, HtmlViewer, type HtmlFile } from './src/HtmlCard';
import { ThoughtCard } from './src/ThoughtCard';
import { cacheAvatar, loadAvatar } from './src/avatar';
import { VoiceMode } from './src/VoiceMode';
import { Markdown } from './src/Markdown';
import { AuthScreen } from './src/AuthScreen';
import { AuthProvider, useAuth } from './src/auth';
import { SettingsScreen } from './src/Settings';
import { ToolsScreen } from './src/Tools';
import { Onboarding } from './src/Onboarding';
import { PhoneAuth } from './src/PhoneAuth';
import { ThemeProvider, useTheme } from './src/theme';
import { ImageCard, ImagePendingCard } from './src/ImageCard';
import { ImageEditor } from './src/editor/ImageEditor';
import { ImageApiError, generateImage, type ZenImage } from './src/imageapi';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, createChat, deleteChat, fetchMe, getChat, listChats, renameChat, sendFeedback, type Session } from './src/api';
import { ACCENT } from './src/config';
import { API_BASE } from './src/env';

/** The message bar modes: quick answer, deep think, Build, and create an image. */
type AskMode = ChatMode | 'image' | 'build';

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const byPinnedThenUpdated = (a: { pinned?: boolean; updatedAt: string }, b: { pinned?: boolean; updatedAt: string }) =>
  Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt);

/** True when the answer looks cut in the middle: an open code block or an unfinished HTML page. */
function looksCut(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  if (((t.match(/^```/gm) || []).length % 2) === 1) return true;
  if (/<html[\s>]/i.test(t) && !/<\/html>/i.test(t)) return true;
  return false;
}
const tap = () => { Haptics.selectionAsync().catch(() => undefined); };

function Icon({ name, glyph, size = 20, color = '#F4F4F5' }: { name: string; glyph: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={name as any} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 2, width: size + 2, textAlign: 'center' }}>{glyph}</Text>;
}

function GhostGlyph({ size = 22, color = '#FFFFFF', filled = false }: { size?: number; color?: string; filled?: boolean }) {
  const body = 'M12 3.2c-4.1 0-6.9 3-6.9 7v8.9c0 .8.9 1.2 1.5.7l1.5-1.3c.4-.3.9-.3 1.3 0l1.3 1.1c.4.4 1 .4 1.4 0l1.2-1.1c.4-.3.9-.3 1.3 0l1.5 1.3c.6.5 1.5.1 1.5-.7v-8.9c0-4-2.8-7-6.9-7Z';
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {filled ? <Path d={body} fill={color} /> : <Path d={body} stroke={color} strokeWidth={1.9} strokeLinejoin="round" fill="none" />}
      <Circle cx={9.4} cy={10.4} r={1.25} fill={filled ? '#000000' : color} />
      <Circle cx={14.6} cy={10.4} r={1.25} fill={filled ? '#000000' : color} />
    </Svg>
  );
}

// ---- Line icons (menu, new chat, plus, mic, wave) ----
const stroke = (color: string) => ({ stroke: color, strokeWidth: 1.85, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const });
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

/** Drop the HTML from the chat text when the live card shows it. */
function withoutHtmlBlock(text: string, content: string) {
  const head = content.slice(0, 60);
  const strip = (block: string) => (head && block.includes(head) ? '' : block);
  return text
    .replace(/```(?:html|HTML)?[ \t]*\n?[\s\S]*?```/g, strip)
    .replace(/(?:<!DOCTYPE[^>]*>\s*)?<html[\s\S]*?<\/html>/gi, strip)
    .trim();
}

/** Demo answer for the screenshot build only (preview session, no server). */
const PREVIEW_DEMO: ChatMessage = {
  id: 'preview-demo',
  role: 'assistant',
  text: 'Emmanuel Macron is the president of France. He has held the office since May 2017.',
  sources: [
    { url: 'https://en.wikipedia.org/wiki/President_of_France', title: 'President of France', site: 'en.wikipedia.org', logo: 'https://en.wikipedia.org/favicon.ico' },
    { url: 'https://en.wikipedia.org/wiki/List_of_presidents_of_France', title: 'List of presidents of France', site: 'en.wikipedia.org', logo: 'https://en.wikipedia.org/favicon.ico' },
    { url: 'https://www.elysee.fr/en', title: 'Welcome to the official website of the President of France', site: 'elysee.fr', logo: 'https://elysee.fr/favicon.ico' },
    { url: 'https://www.nbcnews.com', title: 'Who is Emmanuel Macron, the new President of France?', site: 'nbcnews.com', logo: 'https://nbcnews.com/favicon.ico' },
    { url: 'https://www.nytimes.com', title: 'Former President of France Loses Appeal in Graft Case', site: 'nytimes.com', logo: 'https://nytimes.com/favicon.ico' },
    { url: 'https://www.reuters.com', title: 'Far-right leader Marine Le Pen to run for president of France', site: 'reuters.com', logo: 'https://reuters.com/favicon.ico' },
  ],
  steps: [],
  thoughts: ['Searching for the France president', 'Reading Wikipedia and news pages', 'Writing the answer'],
  readCount: 2,
  thoughtSeconds: 6,
};

/** Saved chats for the screenshot build only (preview session, no server). */
const PREVIEW_CHATS: Chat[] = [
  { id: 'preview-france', title: 'France president', createdAt: '2026-12-14T10:00:00.000Z', updatedAt: '2026-12-14T10:02:00.000Z', archived: false },
  { id: 'preview-nvidia', title: 'Who is the CEO of NVIDIA?', createdAt: '2026-12-13T09:30:00.000Z', updatedAt: '2026-12-13T09:32:00.000Z', archived: false },
  { id: 'preview-page', title: 'Build a landing page', createdAt: '2026-12-12T18:10:00.000Z', updatedAt: '2026-12-12T18:12:00.000Z', archived: false },
];
const PREVIEW_THREADS: Record<string, { question: string; answer: ChatMessage }> = {
  'preview-france': { question: 'Who is the president of France?', answer: PREVIEW_DEMO },
  'preview-nvidia': {
    question: 'Who is the CEO of NVIDIA?',
    answer: {
      id: 'preview-nvidia-a', role: 'assistant', text: 'Jensen Huang is the founder and CEO of NVIDIA. He has led the company since 1993.', sources: [], steps: [],
      thoughts: ['Searching for the NVIDIA CEO', 'Reading the NVIDIA leadership page'], readCount: 2, thoughtSeconds: 4,
    },
  },
  'preview-page': {
    question: 'Build a landing page for a coffee shop',
    answer: {
      id: 'preview-page-a', role: 'assistant', text: 'Here is a one-page site for the coffee shop, ready to preview.', sources: [], steps: [],
      thoughts: ['Planning the sections', 'Writing the page'], readCount: 1, thoughtSeconds: 5,
    },
  },
};

/** Easter Sunday (Western date) for a year, as month 3–4 and day. */
function easterSunday(year: number): { month: number; day: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return { month: Math.floor(n / 31), day: (n % 31) + 1 };
}

/** Day of the month for the nth weekday (0 = Sunday) of a month (0 = January). */
function nthWeekday(year: number, month: number, weekday: number, n: number): number {
  const first = new Date(year, month, 1).getDay();
  return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
}

/** A holiday greeting for the date, or null on a normal day. */
function holidayGreeting(now: Date): string | null {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  if (month === 1 && day === 1) return 'Happy New Year';
  if (month === 12 && day === 31) return "Happy New Year's Eve";
  if (month === 12 && day === 25) return 'Merry Christmas';
  if (month === 10 && day === 31) return 'Happy Halloween';
  if (month === 2 && day === 14) return "Happy Valentine's Day";
  if (month === 7 && day === 4) return 'Happy Independence Day';
  if (month === 3 && day === 17) return "Happy St. Patrick's Day";
  const easter = easterSunday(year);
  if (month === easter.month && day === easter.day) return 'Happy Easter';
  if (month === 5 && day === nthWeekday(year, 4, 0, 2)) return "Happy Mother's Day";
  if (month === 6 && day === nthWeekday(year, 5, 0, 3)) return "Happy Father's Day";
  if (month === 11 && day === nthWeekday(year, 10, 4, 4)) return 'Happy Thanksgiving';
  return null;
}

function greeting(name: string) {
  const now = new Date();
  const holiday = holidayGreeting(now);
  if (holiday) return name ? `${holiday}, ${name}` : holiday;
  const h = now.getHours();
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
  const { signOut: endSession, patchUser } = useAuth();
  const { c } = useTheme();

  // ---- Settings and Tools pages slide in from the right ----
  const [page, setPage] = useState<'chat' | 'settings' | 'tools'>('chat');
  const [tab, setTab] = useState<ZenTab>('chat');
  const [generated, setGenerated] = useState<ZenImage[]>([]);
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
  // The photo: local cache first (works offline), then the account URL.
  const [localAvatar, setLocalAvatar] = useState<string | null>(null);
  useEffect(() => {
    if (PREVIEW_MODE) return;
    let alive = true;
    const uid = session.user.id;
    (async () => {
      const cached = await loadAvatar(uid);
      if (alive && cached) setLocalAvatar(cached);
      if (session.user.avatarUrl && !session.user.avatarUrl.startsWith('data:')) {
        const fresh = await cacheAvatar(uid, session.user.avatarUrl);
        if (alive && fresh) setLocalAvatar(fresh);
      }
    })();
    return () => { alive = false; };
  }, [session.user.id, session.user.avatarUrl]);
  // Refresh name and photo from the account on the server.
  useEffect(() => {
    if (PREVIEW_MODE) return;
    let alive = true;
    fetchMe(session.token)
      .then(res => {
        if (!alive) return;
        const next: Partial<Session['user']> = {};
        if (res.user.name && res.user.name !== session.user.name) next.name = res.user.name;
        if (res.user.avatarUrl && res.user.avatarUrl !== session.user.avatarUrl) next.avatarUrl = res.user.avatarUrl;
        if (Object.keys(next).length) patchUser(next);
      })
      .catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.token]);
  const avatarUrl: string | undefined = localAvatar || session.user.avatarUrl;

  const [threads, setThreads] = useState<Chat[]>([]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [privateChat, setPrivateChat] = useState(false);
  const privateChatRef = useRef(false);
  const currentIdRef = useRef<string | null>(null);
  useEffect(() => { currentIdRef.current = currentId; }, [currentId]);
  const [messages, setMessages] = useState<ChatMessage[]>(() => (PREVIEW_MODE && !PREVIEW_EMPTY ? [PREVIEW_DEMO] : []));
  const [loadingThread, setLoadingThread] = useState(false);
  const [draft, setDraft] = useState('');
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<MessageMenuAnchor | null>(null);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatQuery, setChatQuery] = useState('');
  const [selectText, setSelectText] = useState<string | null>(null);
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const chatSearchRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  // The bar stays tall while it has text, even with the keyboard down.
  const draftHasText = useRef(false);
  draftHasText.current = draft.trim().length > 0;
  // The screenshot build opens on the closed bar, so the flow can tap it.
  useEffect(() => {
    if (PREVIEW_MODE) return;
    const t = setTimeout(() => inputRef.current?.focus(), 450);
    return () => clearTimeout(t);
  }, []);
  const [mode, setMode] = useState<AskMode>('fast');
  /** The plus menu: photos, camera, files, videos and creation modes. */
  const [plusOpen, setPlusOpen] = useState(false);
  /** Photos, videos and files waiting to go with the next message. */
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [sourcesFor, setSourcesFor] = useState<Source[] | null>(null);
  /** The picture that the editor is open on. */
  const [editing, setEditing] = useState<ZenImage | null>(null);
  /** Voice mode: talk to Zen and hear the answer. */
  const [voiceOpen, setVoiceOpen] = useState(false);
  /** The HTML page that is open in the viewer. */
  const [viewing, setViewing] = useState<{ id: string; file: HtmlFile } | null>(null);
  /** The answer whose like/dislike box is open, and what he chose. */
  const [feedbackFor, setFeedbackFor] = useState<string | null>(null);
  const [feedbackVerdict, setFeedbackVerdict] = useState<'like' | 'dislike'>('like');
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState('');
  /** The thumb he tapped for each answer: like or dislike. */
  const [votes, setVotes] = useState<Record<string, 'like' | 'dislike'>>({});
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** An answer the server is still writing: the chat and the answer message id. */
  const pendingAnswerRef = useRef<{ chatId: string; assistantId: string } | null>(null);
  const appActiveRef = useRef(AppState.currentState === 'active');
  const resumePollRef = useRef<ReturnType<typeof setInterval> | null>(null);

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
  const [headerHeight, setHeaderHeight] = useState(Platform.OS === 'ios' ? Math.round(insets.top + 56) : 82);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, e => {
      setKeyboardHeight(e.endCoordinates.height);
      Animated.timing(expand, { toValue: 1, duration: e.duration || 250, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    });
    const hide = Keyboard.addListener(hideEvent, e => {
      setKeyboardHeight(0);
      Animated.timing(expand, { toValue: draftHasText.current ? 1 : 0, duration: e.duration || 220, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    });
    return () => { show.remove(); hide.remove(); };
  }, [grow]);
  // Keep the grown bar fully visible above the keyboard. On a short screen it
  // shrinks to 88 instead of 100.
  const grownBar = useMemo(() => {
    if (!keyboardHeight || !headerHeight) return 102;
    const room = screenH - keyboardHeight - headerHeight - 14;
    return room >= 102 ? 102 : 90;
  }, [keyboardHeight, headerHeight, screenH]);
  const barHeight = expand.interpolate({ inputRange: [0, 1], outputRange: [58, grownBar], extrapolate: 'clamp' });
  // Closed pill is a capsule; the tall bar keeps the same 27 pt rounded shape.
  const barRadius = expand.interpolate({ inputRange: [0, 1], outputRange: [27, 27], extrapolate: 'clamp' });
  const secondRowHeight = expand.interpolate({ inputRange: [0, 1], outputRange: [0, grownBar - 58], extrapolate: 'clamp' });

  // ---- Tall bar: same dark glass as the closed bar, with a soft dark tint ----
  const [focused, setFocused] = useState(false);
  const tall = focused || draft.trim().length > 0;
  // When the bar is open the "+" leaves the text line, so the text starts at the
  // left edge of the bar (20 pt), in line with the "+" below it.
  const plusWidth = expand.interpolate({ inputRange: [0, 1], outputRange: [46, 0], extrapolate: 'clamp' });

  /** The chat list: the phone copy first (works offline), then the account's list from the server. */
  const loadThreads = useCallback(async () => {
    if (PREVIEW_MODE) { setThreads(PREVIEW_CHATS); return; }
    const uid = session.user.id;
    try {
      const cached = await mutateCache(uid, c => c.chats.slice());
      setThreads(cached);
    } catch { /* no local copy yet */ }
    if (!session.token) return;
    try {
      const { chats: server } = await listChats(session.token);
      const merged = await mutateCache(uid, c => {
        const pendingIds = new Set(c.chats.filter(t => t.pending || t.id.startsWith('local-') || c.outbox.some(o => o.chatId === t.id)).map(t => t.id));
        const pinnedIds = new Set(c.chats.filter(t => t.pinned).map(t => t.id));
        const localPending = c.chats.filter(t => pendingIds.has(t.id));
        const serverIds = new Set(server.map(s => s.id));
        const nextList: Chat[] = [
          ...server.map(s => ({ ...s, pending: pendingIds.has(s.id), ...(pinnedIds.has(s.id) ? { pinned: true } : {}) })),
          ...localPending.filter(t => !serverIds.has(t.id)),
        ].sort(byPinnedThenUpdated);
        for (const s of server) if (!c.messages[s.id]) c.messages[s.id] = [];
        c.chats = nextList;
        return nextList.slice();
      });
      setThreads(merged);
    } catch { /* offline or server down: the local list stays */ }
  }, [session.token, session.user.id]);

  /** Send the retry queue, then reload the list. A local chat that gets its server id keeps the screen on it. */
  const syncPending = useCallback(async () => {
    if (PREVIEW_MODE || !session.token) return;
    try {
      const res = await flushOutbox(session.user.id, session.token);
      if (res.changed) {
        const mapped = currentIdRef.current ? res.remapped[currentIdRef.current] : undefined;
        if (mapped) setCurrentId(mapped);
        await loadThreads();
      }
    } catch { /* still offline: the next retry picks it up */ }
  }, [loadThreads, session.token, session.user.id]);

  useEffect(() => { loadThreads(); }, [loadThreads]);
  useEffect(() => { void syncPending(); }, [syncPending]);
  // While anything is "not saved yet", try again every 10 seconds.
  useEffect(() => {
    if (!threads.some(t => t.pending)) return;
    const timer = setInterval(() => { void syncPending(); }, 10_000);
    return () => clearInterval(timer);
  }, [threads, syncPending]);

  /** The chat for a new turn: reuses the open chat, or makes a local chat and creates it on the server when it can be reached. */
  const ensureChatForSend = useCallback(async (text: string, userStored: StoredMessage): Promise<string | null> => {
    // Private Chat: never create a chat or queue messages, on the phone or on the server.
    if (privateChatRef.current) return null;
    const uid = session.user.id;
    const token = session.token;
    let chatId = currentId;
    if (!chatId) {
      const localId = `local-${newId()}`;
      const now = new Date().toISOString();
      const localChat: Chat = { id: localId, title: titleFromText(text), createdAt: now, updatedAt: now, archived: false, pending: true };
      chatId = localId;
      setCurrentId(localId);
      await mutateCache(uid, c => {
        c.chats = [localChat, ...c.chats.filter(t => t.id !== localId)];
        c.messages[localId] = [userStored];
        queueMessageInCache(c, localId, userStored);
      });
      setThreads(list => [localChat, ...list.filter(t => t.id !== localId)]);
      if (token) {
        try {
          const { chat } = await createChat(token, localChat.title);
          await mutateCache(uid, c => remapChatInCache(c, localId, chat));
          chatId = chat.id;
          setCurrentId(chat.id);
        } catch { /* stays local and pending; the retry queue saves it later */ }
      }
      return chatId;
    }
    await mutateCache(uid, c => {
      queueMessageInCache(c, chatId!, userStored);
      const row = c.chats.find(t => t.id === chatId);
      if (row) row.pending = true;
    });
    setThreads(list => list.map(t => (t.id === chatId ? { ...t, pending: true } : t)));
    return chatId;
  }, [currentId, session.token, session.user.id]);

  // ---- Swipeable sidebar (only the chat slides right, the drawer sits still) ----
  const drawerW = Math.round(Math.min(screenW * 0.82, 360));
  const drawerX = useRef(new Animated.Value(0)).current;
  const openRef = useRef(false);
  const dragStart = useRef(0);
  // The open state lands at the start, so the dim layer and the menu button
  // answer at once and the panel follows the finger without a hop.
  const [drawerActive, setDrawerActive] = useState(false);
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
    if (!open) { setSearching(false); setSearch(''); Keyboard.dismiss(); }
    // Smooth native-driven iOS spring on translateX (backdrop opacity follows the same value).
    Animated.spring(drawerX, {
      toValue: open ? drawerW : 0,
      damping: 26,
      stiffness: 280,
      mass: 0.9,
      overshootClamping: true,
      restDisplacementThreshold: 0.3,
      restSpeedThreshold: 0.3,
      useNativeDriver: true,
    }).start(({ finished }) => {
      drawerAnimating.current = false;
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
    privateChatRef.current = false; setPrivateChat(false);
    setDrawer(false);
    if (id === currentId) return;
    const uid = session.user.id;
    const token = session.token;
    setCurrentId(id); setMessages([]); setDraft(''); setStatus(''); setChatSearchOpen(false); setChatQuery('');
    if (PREVIEW_MODE) {
      const row = PREVIEW_THREADS[id];
      setMessages(row ? [{ id: `${id}-q`, role: 'user', text: row.question, sources: [], steps: [] }, row.answer] : []);
      setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 60);
      return;
    }
    setLoadingThread(true);
    // The phone copy shows at once, so an old chat opens offline too.
    const cached = await mutateCache(uid, c => (c.messages[id] || []).slice());
    if (cached.length) setMessages(cached.map(messageFromStored));
    try {
      if (id.startsWith('local-') || !token) return;
      const res = await getChat(token, id);
      await mutateCache(uid, c => {
        const existing = c.chats.find(t => t.id === id);
        const pending = Boolean(existing && existing.pending && c.outbox.some(o => o.chatId === id));
        if (existing) Object.assign(existing, res.chat, { pending });
        else c.chats.unshift({ ...res.chat, pending });
        c.messages[id] = res.messages;
      });
      if (currentIdRef.current !== id) return;
      setMessages(res.messages.map(messageFromStored));
      setTimeout(() => listRef.current?.scrollToEnd({ animated: false }), 60);
    } catch (err) {
      if (!cached.length && currentIdRef.current === id && err instanceof ApiError && err.status === 404) {
        Alert.alert('Couldn’t open chat', 'This chat is no longer on the server.');
      }
      // Offline or server down: the phone copy stays on screen.
    } finally {
      setLoadingThread(false);
    }
  }, [currentId, session.token, session.user.id, setDrawer, stopStream, stopSpeaking]);

  const newChat = useCallback(() => {
    tap(); stopStream(); stopSpeaking();
    privateChatRef.current = false; setPrivateChat(false);
    setCurrentId(null); setMessages([]); setDraft(''); setStatus(''); setChatSearchOpen(false); setChatQuery('');
    if (openRef.current) setDrawer(false);
    setTimeout(() => inputRef.current?.focus(), 300);
  }, [setDrawer, stopStream, stopSpeaking]);

  /** Top-right ghost: turns Private Chat on (fresh, unsaved chat) or off (back to a normal new chat). */
  const togglePrivateChat = useCallback(() => {
    tap(); stopStream(); stopSpeaking();
    const next = !privateChatRef.current;
    privateChatRef.current = next; setPrivateChat(next);
    setCurrentId(null); setMessages([]); setDraft(''); setStatus(''); setChatSearchOpen(false); setChatQuery('');
    if (openRef.current) setDrawer(false);
  }, [setDrawer, stopStream, stopSpeaking]);

  const renameThread = useCallback((t: Chat) => {
    const apply = async (value: string) => {
      const title = value.trim().slice(0, 80);
      if (!title) return;
      const uid = session.user.id;
      const localOnly = t.id.startsWith('local-') || !session.token;
      if (!localOnly) {
        try {
          const res = await renameChat(session.token!, t.id, title);
          await mutateCache(uid, c => {
            const row = c.chats.find(x => x.id === t.id);
            if (row) { row.title = res.chat.title || title; row.updatedAt = res.chat.updatedAt || new Date().toISOString(); }
          });
          loadThreads();
          return;
        } catch (err) {
          Alert.alert('Couldn’t rename chat', err instanceof Error ? err.message : 'Try again.');
          return;
        }
      }
      await mutateCache(uid, c => {
        const row = c.chats.find(x => x.id === t.id);
        if (row) { row.title = title; row.updatedAt = new Date().toISOString(); }
      });
      loadThreads();
    };
    if (Platform.OS !== 'ios' || typeof Alert.prompt !== 'function') {
      Alert.alert('Rename chat', 'Renaming a chat is available on iPhone.');
      return;
    }
    Alert.prompt('Rename chat', undefined, (value: string) => { void apply(value || ''); }, undefined, t.title || '');
  }, [loadThreads, session.token, session.user.id]);

  /** Pin or unpin a chat at the top of the sidebar. The phone keeps the flag. */
  const togglePin = useCallback(async (t: Chat) => {
    const next = !t.pinned;
    const sort = (list: Chat[]) => list.slice().sort(byPinnedThenUpdated);
    setThreads(list => sort(list.map(x => (x.id === t.id ? { ...x, pinned: next } : x))));
    await mutateCache(session.user.id, c => {
      const row = c.chats.find(x => x.id === t.id);
      if (row) row.pinned = next;
      c.chats = sort(c.chats);
    });
  }, [session.user.id]);

  const removeThread = useCallback(async (t: Chat) => {
    const uid = session.user.id;
    const dropLocal = () => mutateCache(uid, c => {
      c.chats = c.chats.filter(x => x.id !== t.id);
      delete c.messages[t.id];
      c.outbox = c.outbox.filter(o => o.chatId !== t.id);
    });
    if (t.id.startsWith('local-') || !session.token) {
      await dropLocal();
    } else {
      try {
        await deleteChat(session.token, t.id);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) {
          Alert.alert('Couldn’t delete chat', err instanceof Error ? err.message : 'Try again.');
          return;
        }
      }
      await dropLocal();
    }
    if (t.id === currentId) newChat();
    loadThreads();
  }, [currentId, loadThreads, newChat, session.token, session.user.id]);

  const threadActions = useCallback((t: Chat) => {
    tap();
    Alert.alert(t.title || 'Chat', undefined, [
      { text: 'Rename', onPress: () => renameThread(t) },
      { text: 'Delete', style: 'destructive', onPress: () => Alert.alert('Delete chat?', `“${t.title}” will be deleted everywhere you use Zen.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => { void removeThread(t); } },
      ]) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [removeThread, renameThread]);

  /** Ask the image route for a picture and show it as a card in the chat. */
  const sendImage = useCallback(async (prompt: string) => {
    const uid = session.user.id;
    const token = session.token;
    const userMsg: ChatMessage = { id: newId(), role: 'user', text: prompt, sources: [], steps: [] };
    const cardId = newId();
    const userStored = storedFromMessage(userMsg);
    setMessages(list => [...list.filter(m => !(m.role === 'assistant' && m.error)), userMsg,
      { id: cardId, role: 'assistant', text: '', sources: [], steps: [], pendingImage: prompt }]);
    setBusy(true);
    setStatus('Painting');
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
    const chatId = PREVIEW_MODE ? currentId : await ensureChatForSend(prompt, userStored);
    let finalAssistant: ChatMessage | null = null;
    try {
      if (!token) throw new Error('Please sign in again.');
      let made: ZenImage | null = null;
      for (let attempt = 0; attempt < 4 && !made; attempt++) {
        try {
          made = await generateImage(token, prompt);
        } catch (err) {
          const wait = err instanceof ImageApiError && err.code === 'image_busy'
            ? Math.max(5, Math.min(60, err.retryAfterSeconds ?? 50))
            : 0;
          if (!wait) throw err;
          setStatus(`The free slot is busy. Waiting ${wait}s`);
          await new Promise(resolve => setTimeout(resolve, wait * 1000));
        }
      }
      if (!made) throw new Error('Zen could not make a picture now. Try again in a minute.');
      const picture = made;
      finalAssistant = { id: cardId, role: 'assistant', text: '', sources: [], steps: [], image: picture };
      setMessages(list => list.map(m => (m.id === cardId ? { ...m, pendingImage: undefined, image: picture } : m)));
      setStatus('');
    } catch (err) {
      const message = err instanceof ImageApiError && err.code === 'image_offline'
        ? 'GNX Image is still learning this one'
        : err instanceof Error ? err.message : 'Zen could not make a picture.';
      setMessages(list => list.map(m => (m.id === cardId ? { ...m, pendingImage: undefined, error: true, text: message } : m)));
    } finally {
      setBusy(false);
      setStatus('');
      if (!PREVIEW_MODE && chatId && finalAssistant) {
        const assistantStored = storedFromMessage(finalAssistant);
        await mutateCache(uid, c => {
          const list = c.messages[chatId] || (c.messages[chatId] = []);
          const upsert = (msg: StoredMessage) => {
            const i = list.findIndex(x => x.id === msg.id);
            if (i >= 0) list[i] = msg; else list.push(msg);
          };
          upsert(userStored);
          upsert(assistantStored);
          queueMessageInCache(c, chatId, userStored);
          queueMessageInCache(c, chatId, assistantStored);
        });
      }
      loadThreads();
      if (!PREVIEW_MODE && token && chatId) void syncPending();
    }
  }, [currentId, ensureChatForSend, loadThreads, session.token, session.user.id, syncPending]);

  /**
   * Pick up an answer the server finished after the app went away. It asks the
   * saved chat every 3 seconds until the answer message is there.
   */
  const resumeAnswer = useCallback(() => {
    const pending = pendingAnswerRef.current;
    const token = session.token;
    if (!pending || !token || resumePollRef.current) return;
    const uid = session.user.id;
    let tries = 0;
    const check = async () => {
      tries += 1;
      try {
        const res = await getChat(token, pending.chatId);
        const list = res.messages || [];
        const exact = list.find(m => m.id === pending.assistantId && m.role === 'assistant');
        const last = [...list].reverse().find(m => m.role === 'assistant');
        const answer = exact || (last && last.content && last.content.trim() ? last : undefined);
        if (answer && answer.content && answer.content.trim()) {
          const mapped = list.map(messageFromStored);
          await mutateCache(uid, c => {
            c.messages[pending.chatId] = list;
            const row = c.chats.find(t => t.id === pending.chatId);
            if (row) row.pending = false;
            c.outbox = c.outbox.filter(o => !(o.chatId === pending.chatId && o.message.id === pending.assistantId));
          });
          if (currentIdRef.current === pending.chatId) setMessages(mapped);
          if (resumePollRef.current) { clearInterval(resumePollRef.current); resumePollRef.current = null; }
          pendingAnswerRef.current = null;
          setBusy(false); setStatus('');
          loadThreads();
          return;
        }
      } catch { /* server still working or offline; try again */ }
      if (tries >= 100 && resumePollRef.current) {
        clearInterval(resumePollRef.current); resumePollRef.current = null;
        pendingAnswerRef.current = null;
        setBusy(false); setStatus('');
        if (currentIdRef.current === pending.chatId) {
          setMessages(m => m.map(x => x.id === pending.assistantId ? { ...x, error: true, text: x.text || 'Zen took too long. Tap to try again.' } : x));
        }
      }
    };
    void check();
    resumePollRef.current = setInterval(() => { void check(); }, 3000);
  }, [loadThreads, session.token, session.user.id]);

  // Back in the app: fetch any answer that finished while it was closed.
  useEffect(() => {
    const sub = AppState.addEventListener('change', next => {
      const was = appActiveRef.current;
      appActiveRef.current = next === 'active';
      if (next === 'active' && !was && pendingAnswerRef.current) resumeAnswer();
    });
    return () => { sub.remove(); if (resumePollRef.current) { clearInterval(resumePollRef.current); resumePollRef.current = null; } };
  }, [resumeAnswer]);

  const send = useCallback(async (override?: string, retry = false) => {
    const typed = (override ?? draft).trim();
    const attached = override === undefined || retry ? attachments : [];
    if ((!typed && !attached.length) || busy) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    stopSpeaking();
    setDraft('');
    setAttachments([]);
    const text = typed || (attached.some(a => a.kind === 'image' || a.kind === 'video') ? (mode === 'build' ? 'Build something from this.' : 'Look at this.') : 'Use this file.');
    if (mode === 'image' && !attached.length) {
      await sendImage(text);
      return;
    }
    const uid = session.user.id;
    const token = session.token;
    const userMsg: ChatMessage = { id: newId(), role: 'user', text, sources: [], steps: [], ...(attached.length ? { attachments: attached } : {}) };
    const assistantId = newId();
    // A retry keeps the user turn that is already on screen, and drops the
    // failed answer, so the list never shows the same question twice.
    const cleaned = messagesRef.current.filter(m => !(m.role === 'assistant' && m.error));
    const history = retry ? cleaned : [...cleaned, userMsg];
    const answerMsg: ChatMessage = { id: assistantId, role: 'assistant', text: '', sources: [], steps: [], thoughts: [], thoughtSeconds: undefined };
    setMessages([...history, answerMsg]);
    setBusy(true); setStatus(mode === 'thinking' ? 'Thinking' : 'Working');
    const startedAt = Date.now();
    let seconds: number | undefined;
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);

    // The typed text goes into the phone cache before anything touches the network.
    const userStored = storedFromMessage(userMsg);
    const chatId = PREVIEW_MODE ? currentId : await ensureChatForSend(text, userStored);
    const saveChatId = chatId && !chatId.startsWith('local-') ? chatId : undefined;
    if (saveChatId) pendingAnswerRef.current = { chatId: saveChatId, assistantId };

    let assistant: ChatMessage = answerMsg;
    const patch = (fn: (m: ChatMessage) => ChatMessage) => {
      assistant = fn(assistant);
      const snapshot = assistant;
      setMessages(list => list.map(m => (m.id === assistantId ? snapshot : m)));
    };
    let answer = '';
    let shown = 0;
    let savedOnServer: boolean | undefined;
    // Smooth typewriter: show the answer letter by letter every frame instead of
    // dropping whole server chunks at once.
    const flush = () => { if (shown < answer.length) { shown = answer.length; patch(m => ({ ...m, text: answer })); } };
    const timer = setInterval(() => {
      if (shown >= answer.length) return;
      const backlog = answer.length - shown;
      const step = backlog > 48 ? Math.ceil(backlog * 0.2) : (backlog > 16 ? 3 : (backlog > 4 ? 2 : 1));
      shown = Math.min(answer.length, shown + step);
      patch(m => ({ ...m, text: answer.slice(0, shown) }));
    }, 16);
    const controller = new AbortController();
    abortRef.current = controller;
    let failed = false;
    try {
      if (PREVIEW_MODE) {
        // Preview builds have no server: stream a local test answer.
        const reply = previewAnswerFor(text);
        const chunks = reply.match(/[\s\S]{1,16}/g) || [reply];
        for (const chunk of chunks) {
          if (controller.signal.aborted) break;
          answer += chunk;
          await new Promise<void>(resolve => setTimeout(resolve, 32));
        }
        flush();
        setStatus('');
        if (abortRef.current === controller) abortRef.current = null;
        if (!controller.signal.aborted) setBusy(false);
        return;
      }
      if (!token) throw new Error('Please sign in again.');
      await streamChat({
        token, threadId: chatId || '', mode: mode === 'thinking' ? 'think' : mode === 'build' ? 'build' : 'instant', history, signal: controller.signal,
        chatId: saveChatId,
        userMessageId: saveChatId ? userMsg.id : undefined,
        assistantMessageId: saveChatId ? assistantId : undefined,
        onSaved: saved => { savedOnServer = saved; },
        onMemory: line => patch(m => ({ ...m, memoryUpdates: [...(m.memoryUpdates || []), line] })),
        onText: d => {
          if (!d) return;
          if (seconds === undefined) {
            seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
            patch(m => ({ ...m, thoughtSeconds: seconds }));
          }
          answer += d; setStatus('');
        },
        onSource: src => patch(m => m.sources.some(x => x.url === src.url) ? m : { ...m, sources: [...m.sources, src] }),
        onStatus: text => { setStatus(text); patch(m => ({ ...m, searchNote: text })); },
        onThought: text => patch(m => ({ ...m, thoughts: [...(m.thoughts || []), text] })),
        onFound: (items, count) => patch(m => ({ ...m, found: items, sources: items.slice(0, count) })),
        onRead: count => patch(m => ({ ...m, readCount: count })),
        onSources: items => patch(m => ({ ...m, sources: items })),
        onFile: file => patch(m => ({ ...m, html: file })),
        onArtifact: artifact => patch(m => ({ ...m, artifacts: [...(m.artifacts || []), artifact] })),
        onLimit: () => patch(m => ({ ...m, limited: true })),
        onStep: step => {
          setStatus(step.kind === 'search' ? `Searching “${step.query || 'the web'}”` : `Reading ${domainOf(step.url || '')}`);
          patch(m => ({ ...m, steps: [...m.steps.filter(x => x.id !== step.id), step] }));
        },
        onUpgrade: () => patch(m => ({ ...m, upgrade: true })),
      });
      flush();
      if (saveChatId && pendingAnswerRef.current?.assistantId === assistantId) pendingAnswerRef.current = null;
    } catch (err: any) {
      flush();
      const lost = err?.name === 'AbortError' || err?.name === 'TypeError' || /network|connect|fetch|timed out|abort|socket/i.test(String(err?.message || ''));
      if (saveChatId && pendingAnswerRef.current?.assistantId === assistantId && lost && !controller.signal.aborted) {
        // The phone left the app or lost the network. The server keeps writing
        // the answer and saves it to this chat; pick it up when it is ready.
        patch(m => ({ ...m, error: false }));
        setStatus('Still answering');
        resumeAnswer();
      } else if (!controller.signal.aborted && err?.name !== 'AbortError') {
        failed = true;
        patch(m => ({ ...m, error: true, text: m.text || (err instanceof Error ? err.message : 'Something went wrong. Please try again.') }));
      }
    } finally {
      clearInterval(timer);
      flush();
      const aborted = controller.signal.aborted;
      const finalAssistant = assistant;
      const waiting = !failed && !aborted && Boolean(saveChatId) && pendingAnswerRef.current?.assistantId === assistantId && Boolean(resumePollRef.current || !appActiveRef.current);
      if (!waiting) {
        if (saveChatId && pendingAnswerRef.current?.assistantId === assistantId) pendingAnswerRef.current = null;
        setMessages(list => list.filter(m => !(m.id === assistantId && !m.text.trim())));
      }
      if (abortRef.current === controller) abortRef.current = null;
      if (!waiting) { setBusy(false); setStatus(''); }
      // Keep the phone copy current, and queue whatever the server did not save for a retry.
      if (!waiting && !PREVIEW_MODE && uid && chatId) {
        const assistantOk = !failed && !aborted && Boolean(finalAssistant.text.trim());
        const assistantStored = assistantOk ? storedFromMessage({ ...finalAssistant, error: undefined }) : null;
        const savedOk = savedOnServer === true && !failed && !aborted;
        await mutateCache(uid, c => {
          const list = (c.messages[chatId] || (c.messages[chatId] = [])).filter(x => !(x.role === 'assistant' && x.meta?.error));
          c.messages[chatId] = list;
          const upsert = (msg: StoredMessage) => {
            const i = list.findIndex(x => x.id === msg.id);
            if (i >= 0) list[i] = msg; else list.push(msg);
          };
          if (!retry) upsert(userStored);
          if (assistantStored) upsert(assistantStored);
          const row = c.chats.find(t => t.id === chatId);
          if (savedOk) {
            c.outbox = c.outbox.filter(o => !(o.chatId === chatId && (o.message.id === userMsg.id || o.message.id === assistantId)));
            if (row && !chatId.startsWith('local-') && !c.outbox.some(o => o.chatId === chatId)) row.pending = false;
          } else {
            if (!retry) queueMessageInCache(c, chatId, userStored);
            if (assistantStored) queueMessageInCache(c, chatId, assistantStored);
            if (row) row.pending = true;
          }
        });
      }
      if (!waiting) { loadThreads(); setTimeout(loadThreads, 2500); }
      if (!waiting && !PREVIEW_MODE && session.token && uid && chatId) void syncPending();
    }
  }, [draft, attachments, busy, messages, mode, currentId, session.user.id, session.token, loadThreads, stopSpeaking, sendImage, ensureChatForSend, syncPending, resumeAnswer]);

  const speak = useCallback((m: ChatMessage) => {
    tap();
    if (speakingId === m.id) { stopSpeaking(); return; }
    Speech.stop().catch(() => undefined);
    const clean = m.text.replace(/```[\s\S]*?```/g, ' code block ').replace(/[#*`>_]/g, '');
    setSpeakingId(m.id);
    Speech.speak(clean, { rate: 1.0, onDone: () => setSpeakingId(null), onStopped: () => setSpeakingId(null), onError: () => setSpeakingId(null) });
  }, [speakingId, stopSpeaking]);

  /** One spoken question: sent like a typed one, then the answer text comes back to voice mode. */
  const askVoice = useCallback(async (text: string): Promise<string> => {
    const question = text.trim();
    if (!question) return '';
    const uid = session.user.id;
    const token = session.token;
    const userMsg: ChatMessage = { id: newId(), role: 'user', text: question, sources: [], steps: [] };
    const assistantId = newId();
    const history = [...messages.filter(m => !(m.role === 'assistant' && m.error)), userMsg];
    const answerMsg: ChatMessage = { id: assistantId, role: 'assistant', text: '', sources: [], steps: [] };
    setMessages([...history, answerMsg]);
    setBusy(true);
    let assistant: ChatMessage = answerMsg;
    const patch = (fn: (m: ChatMessage) => ChatMessage) => {
      assistant = fn(assistant);
      const snapshot = assistant;
      setMessages(list => list.map(m => (m.id === assistantId ? snapshot : m)));
    };
    let answer = '';
    let savedOnServer: boolean | undefined;
    const controller = new AbortController();
    abortRef.current = controller;
    let failed = false;
    const userStored = storedFromMessage(userMsg);
    const chatId = PREVIEW_MODE ? currentId : await ensureChatForSend(question, userStored);
    const saveChatId = chatId && !chatId.startsWith('local-') ? chatId : undefined;
    try {
      if (!token) throw new Error('Please sign in again.');
      await streamChat({
        token, threadId: chatId || '', mode: mode === 'thinking' ? 'think' : mode === 'build' ? 'build' : 'instant', history, signal: controller.signal,
        chatId: saveChatId,
        userMessageId: saveChatId ? userMsg.id : undefined,
        assistantMessageId: saveChatId ? assistantId : undefined,
        onSaved: saved => { savedOnServer = saved; },
        onMemory: line => patch(m => ({ ...m, memoryUpdates: [...(m.memoryUpdates || []), line] })),
        onText: d => { answer += d; patch(m => ({ ...m, text: answer })); },
        onSource: src => patch(m => (m.sources.some(x => x.url === src.url) ? m : { ...m, sources: [...m.sources, src] })),
        onStatus: t => patch(m => ({ ...m, searchNote: t })),
        onThought: text => patch(m => ({ ...m, thoughts: [...(m.thoughts || []), text] })),
        onFound: (items, count) => patch(m => ({ ...m, found: items, sources: items.slice(0, count) })),
        onRead: count => patch(m => ({ ...m, readCount: count })),
        onSources: items => patch(m => ({ ...m, sources: items })),
        onFile: file => patch(m => ({ ...m, html: file })),
        onStep: () => undefined,
        onUpgrade: () => undefined,
      });
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
      return answer.trim() || 'Zen did not answer. Try again.';
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong. Please try again.';
      failed = true;
      patch(m => ({ ...m, error: true, text: m.text || message }));
      return message;
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
      const aborted = controller.signal.aborted;
      const finalAssistant = assistant;
      if (!PREVIEW_MODE && uid && chatId) {
        const assistantOk = !failed && !aborted && Boolean(finalAssistant.text.trim());
        const assistantStored = assistantOk ? storedFromMessage({ ...finalAssistant, error: undefined }) : null;
        const savedOk = savedOnServer === true && !failed && !aborted;
        await mutateCache(uid, c => {
          const list = (c.messages[chatId] || (c.messages[chatId] = [])).filter(x => !(x.role === 'assistant' && x.meta?.error));
          c.messages[chatId] = list;
          const upsert = (msg: StoredMessage) => {
            const i = list.findIndex(x => x.id === msg.id);
            if (i >= 0) list[i] = msg; else list.push(msg);
          };
          upsert(userStored);
          if (assistantStored) upsert(assistantStored);
          const row = c.chats.find(t => t.id === chatId);
          if (savedOk) {
            c.outbox = c.outbox.filter(o => !(o.chatId === chatId && (o.message.id === userMsg.id || o.message.id === assistantId)));
            if (row && !chatId.startsWith('local-') && !c.outbox.some(o => o.chatId === chatId)) row.pending = false;
          } else {
            queueMessageInCache(c, chatId, userStored);
            if (assistantStored) queueMessageInCache(c, chatId, assistantStored);
            if (row) row.pending = true;
          }
        });
      }
      loadThreads();
      if (!PREVIEW_MODE && token && uid && chatId) void syncPending();
    }
  }, [currentId, messages, mode, session.user.id, session.token, loadThreads, ensureChatForSend, syncPending]);

  const openVoice = useCallback(() => {
    tap();
    stopSpeaking();
    setVoiceOpen(true);
  }, [stopSpeaking]);

  /** Send the last question again after a failure. */
  const retryLast = useCallback(() => {
    const last = [...messages].reverse().find(m => m.role === 'user');
    if (!last || busy) return;
    send(last.text, true);
  }, [messages, busy, send]);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    setAtBottom(contentSize.height - contentOffset.y - layoutMeasurement.height < 120);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads.filter(t => !q || (t.title || '').toLowerCase().includes(q));
  }, [threads, search]);
  const current = threads.find(t => t.id === currentId);
  const visibleMessages = useMemo(() => {
    const q = chatQuery.trim().toLowerCase();
    if (!chatSearchOpen || !q) return messages;
    return messages.filter(m => (m.text || '').toLowerCase().includes(q));
  }, [messages, chatSearchOpen, chatQuery]);

  // The backdrop fades on the same value as the slide, so they move together.
  const dimOpacity = drawerX.interpolate({ inputRange: [0, drawerW], outputRange: [0, 1], extrapolate: 'clamp' });
  const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
  messagesRef.current = messages;

  const openMessageMenu = (item: ChatMessage, pageX: number, pageY: number) => {
    if (!item.text?.trim() || (busy && item.id === lastAssistant?.id)) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setMenuAnchor({ x: Math.max(16, pageX - 24), y: Math.max(72, pageY - 18), width: 120, height: 36 });
    setMenuFor(item);
  };

  const retryTurn = (item: ChatMessage) => {
    if (busy) return;
    const list = messagesRef.current;
    const index = list.findIndex(message => message.id === item.id);
    if (index < 0) return;
    let userIndex = item.role === 'user' ? index : -1;
    if (userIndex < 0) {
      for (let i = index; i >= 0; i--) if (list[i]?.role === 'user') { userIndex = i; break; }
    }
    const user = userIndex >= 0 ? list[userIndex] : undefined;
    if (!user?.text.trim()) return;
    messagesRef.current = list.slice(0, userIndex);
    setMessages(messagesRef.current);
    void send(user.text);
  };

  const runMenuAction = (action: MessageMenuAction) => {
    const item = menuFor;
    setMenuFor(null);
    if (!item) return;
    if (action === 'copy') {
      Clipboard.setStringAsync(item.text).catch(() => undefined);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      return;
    }
    if (action === 'send') {
      Share.share({ message: item.text }).catch(() => undefined);
      return;
    }
    if (action === 'select') {
      setSelectText(item.text);
      return;
    }
    if (action === 'edit' && item.role === 'user') {
      setDraft(item.text);
      setFocused(true);
      grow(1);
      setTimeout(() => inputRef.current?.focus(), 40);
      return;
    }
    if (action === 'retry') retryTurn(item);
  };

  /** One choice from the three-dots menu in the chat header. */
  const runChatAction = (action: ChatMenuAction) => {
    setChatMenuOpen(false);
    const t = current;
    if (action === 'pin') {
      if (t) void togglePin(t);
      return;
    }
    if (action === 'rename') {
      if (t) renameThread(t);
      return;
    }
    if (action === 'share') {
      const text = messages.filter(m => m.text.trim()).map(m => `${m.role === 'user' ? 'You' : 'Zen'}: ${m.text}`).join('\n\n');
      if (text) Share.share({ title: current?.title || 'Zen chat', message: text }).catch(() => undefined);
      return;
    }
    if (action === 'search') {
      setChatSearchOpen(true);
      setChatQuery('');
      setTimeout(() => chatSearchRef.current?.focus(), 120);
      return;
    }
    if (action === 'delete') {
      if (!t) { if (messages.length) newChat(); return; }
      const title = t.title || 'This chat';
      Alert.alert('Delete chat?', `“${title}” will be deleted everywhere you use Zen.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => { void removeThread(t); } },
      ]);
    }
  };

  /** The plus orb opens the menu: attach media or pick a creation mode. */
  const cycleMode = useCallback(() => {
    tap();
    setPlusOpen(true);
  }, []);

  /** One choice from the plus menu. */
  const onPlus = useCallback(async (action: PlusAction) => {
    setPlusOpen(false);
    try {
      if (action === 'photos' || action === 'camera') {
        const a = await pickImage(action);
        if (a) setAttachments(list => [...list, a]);
        setTimeout(() => inputRef.current?.focus(), 150);
      } else if (action === 'videos') {
        const a = await pickVideo();
        if (a) setAttachments(list => [...list, a]);
        setTimeout(() => inputRef.current?.focus(), 150);
      } else if (action === 'files') {
        const a = await pickFile();
        if (a) setAttachments(list => [...list, a]);
        setTimeout(() => inputRef.current?.focus(), 150);
      } else if (action === 'create-images') {
        setMode('image');
        setTimeout(() => inputRef.current?.focus(), 150);
      } else if (action === 'create-videos') {
        setMode('build');
        setDraft(d => (d.trim() ? d : 'Create a short video: '));
        setTimeout(() => inputRef.current?.focus(), 150);
      } else if (action === 'build') {
        setMode('build');
        setTimeout(() => inputRef.current?.focus(), 150);
      } else {
        setMode('thinking');
        setTimeout(() => inputRef.current?.focus(), 150);
      }
    } catch (err) {
      Alert.alert('Could not attach', err instanceof Error ? err.message : 'Try again.');
    }
  }, []);

  const openEditor = useCallback((picture: ZenImage) => {
    setEditing(picture);
  }, []);

  /** Add an "Updating memory…" line to an answer, on screen and in the phone cache. */
  const addMemoryLine = useCallback((messageId: string, line: string) => {
    setMessages(list => list.map(m => (m.id === messageId && !(m.memoryUpdates || []).includes(line) ? { ...m, memoryUpdates: [...(m.memoryUpdates || []), line] } : m)));
    if (PREVIEW_MODE) return;
    const uid = session.user.id;
    const chatId = currentId;
    if (!chatId || chatId.startsWith('local-')) return;
    void mutateCache(uid, c => {
      const row = c.messages[chatId]?.find(x => x.id === messageId);
      if (row) {
        const old = Array.isArray(row.meta.memoryUpdates) ? row.meta.memoryUpdates as string[] : [];
        row.meta = { ...row.meta, memoryUpdates: [...old, line] };
      }
    }).catch(() => undefined);
  }, [currentId, session.user.id]);

  /** Send a like or dislike (with or without the feedback text) and show the memory line when Zen saves one. */
  const sendVote = useCallback(async (item: ChatMessage, verdict: 'like' | 'dislike', withText: boolean) => {
    tap();
    const text = withText ? feedbackText.trim() : '';
    setVotes(v => ({ ...v, [item.id]: verdict }));
    setFeedbackFor(null);
    setFeedbackText('');
    setFeedbackError('');
    if (PREVIEW_MODE) {
      if (text) addMemoryLine(item.id, verdict === 'dislike' ? 'Updating memory… your game graphics taste' : 'Updating memory… your app style');
      return;
    }
    if (!session.token) return;
    const index = messages.findIndex(m => m.id === item.id);
    let question = '';
    for (let i = index - 1; i >= 0; i--) {
      if (messages[i]!.role === 'user') { question = messages[i]!.text; break; }
    }
    setFeedbackSending(true);
    try {
      const res = await sendFeedback(session.token, {
        verdict,
        ...(text ? { feedback: text } : {}),
        ...(question ? { question } : {}),
        answer: item.text.slice(0, 4000),
        ...(currentId && !currentId.startsWith('local-') ? { chatId: currentId, messageId: item.id } : {}),
      });
      if (res.saved && res.line) addMemoryLine(item.id, res.line);
    } catch {
      // Keep the box open with the typed text, so nothing is lost.
      setFeedbackFor(item.id);
      setFeedbackVerdict(verdict);
      setFeedbackText(text);
      setFeedbackError('Could not send your feedback. Check your connection and try again.');
    } finally {
      setFeedbackSending(false);
    }
  }, [addMemoryLine, currentId, feedbackText, messages, session.token]);

  const renderMessage = ({ item }: { item: ChatMessage }) => {
    if (item.image) {
      return <ImageCard image={item.image} token={session.token} onOpen={openEditor} />;
    }
    if (item.pendingImage) {
      return <ImagePendingCard prompt={item.pendingImage} note={status || undefined} />;
    }
    if (item.sentImageUri) {
      return (
        <View style={styles.sentWrap}>
          <Image source={{ uri: item.sentImageUri }} style={styles.sentImage} resizeMode="cover" />
          <Text style={styles.sentNote}>Sent from the editor</Text>
        </View>
      );
    }
    if (item.role === 'user') {
      return (
        <View style={styles.userRow}>
          <Pressable
            onLongPress={event => openMessageMenu(item, event.nativeEvent.pageX, event.nativeEvent.pageY)}
            delayLongPress={350}
            style={styles.userBubble}
            accessibilityLabel="Message"
          >
            {item.attachments && item.attachments.length ? (
              <View style={styles.attachPreviews}>
                {item.attachments.map(a => (
                  a.kind === 'image'
                    ? <Image key={a.id} source={{ uri: a.uri }} style={styles.attachPreviewImg} resizeMode="cover" />
                    : <View key={a.id} style={styles.attachFileChip}><Text style={styles.attachFileText} numberOfLines={1}>{a.kind === 'video' ? '🎬 ' : '📄 '}{a.name}</Text></View>
                ))}
              </View>
            ) : null}
            {item.text ? <Text style={styles.userText}>{item.text}</Text> : null}
          </Pressable>
        </View>
      );
    }
    const streaming = busy && item.id === lastAssistant?.id;
    const hasProcess = Boolean((item.thoughts && item.thoughts.length) || (item.found && item.found.length) || (item.memoryUpdates && item.memoryUpdates.length));
    if (!item.text && streaming) {
      return (
        <View style={styles.assistantBlock}>
          {hasProcess ? (
            <ThoughtCard thoughts={item.thoughts || []} sources={item.found || item.sources} readCount={item.readCount} seconds={item.thoughtSeconds ?? 0} streaming memoryUpdates={item.memoryUpdates} />
          ) : null}
          <View style={styles.thinkingRow}>
            <ActivityIndicator size="small" color={ACCENT} />
            <Text style={styles.thinkingText} numberOfLines={2}>{status || item.searchNote || 'Thinking'}</Text>
          </View>
        </View>
      );
    }
    // One plain line, and a tap sends the last question again.
    if (item.error) {
      return (
        <Pressable style={styles.retryRow} onPress={retryLast} accessibilityRole="button" accessibilityLabel="Try again">
          <Text style={styles.retryText}>{item.text ? `${item.text} Tap to try again.` : 'Zen could not answer. Tap to try again.'}</Text>
        </Pressable>
      );
    }
    return (
      <View style={styles.assistantBlock}>
        {hasProcess ? (
          <ThoughtCard thoughts={item.thoughts || []} sources={item.found || item.sources} readCount={item.readCount} seconds={item.thoughtSeconds ?? 0} streaming={streaming} memoryUpdates={item.memoryUpdates} />
        ) : null}
        {item.searchNote && streaming && !hasProcess ? (
          <Text style={styles.searchNote} numberOfLines={2}>{item.searchNote}</Text>
        ) : null}
        <Pressable
          onLongPress={event => openMessageMenu(item, event.nativeEvent.pageX, event.nativeEvent.pageY)}
          delayLongPress={350}
        >
          <Markdown text={item.html ? withoutHtmlBlock(item.text, item.html.content) : item.text} color="#F4F4F5" />
        </Pressable>
        {item.html ? (
          <HtmlCard file={item.html} token={session.token} onEdit={content => setMessages(list => list.map(m => (m.id === item.id && m.html ? { ...m, html: { ...m.html, content } } : m)))} onOpen={() => { tap(); setViewing({ id: item.id, file: item.html! }); }} />
        ) : null}
        {(item.artifacts || []).map((artifact, ai) => <ArtifactCard key={`${item.id}-${ai}`} artifact={artifact} />)}
        {!streaming && !item.error && (item.limited || looksCut(item.text)) ? (
          <Pressable
            disabled={busy}
            onPress={() => {
              tap();
              setMessages(list => list.map(m => (m.limited ? { ...m, limited: false } : m)));
              void send('Continue');
            }}
            style={({ pressed }) => [styles.continueBtn, pressed && { opacity: 0.7 }, busy && { opacity: 0.5 }]}
            accessibilityRole="button"
            accessibilityLabel="Continue answer"
          >
            <Text style={styles.continueText}>Continue</Text>
          </Pressable>
        ) : null}
        {!streaming && !item.error ? (
          <View style={styles.actions}>
            <Pressable hitSlop={8} style={styles.action} onPress={() => { Clipboard.setStringAsync(item.text).catch(() => undefined); Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined); }} accessibilityLabel="Copy">
              <Icon name="doc.on.doc" glyph="⧉" size={17} color="#A1A1AA" />
            </Pressable>
            <Pressable hitSlop={8} style={styles.action} onPress={() => speak(item)} accessibilityLabel={speakingId === item.id ? 'Stop reading' : 'Read aloud'}>
              <Icon name={speakingId === item.id ? 'stop.circle' : 'speaker.wave.2'} glyph={speakingId === item.id ? '■' : '🔈'} size={17} color={speakingId === item.id ? ACCENT : '#A1A1AA'} />
            </Pressable>
            <Pressable hitSlop={8} style={styles.action} onPress={() => { tap(); Share.share({ message: item.text }).catch(() => undefined); }} accessibilityLabel="Share">
              <Icon name="square.and.arrow.up" glyph="⇪" size={17} color="#A1A1AA" />
            </Pressable>
            <Pressable hitSlop={8} style={styles.action} onPress={() => { tap(); setFeedbackFor(item.id); setFeedbackVerdict('like'); setFeedbackText(''); setFeedbackError(''); }} accessibilityRole="button" accessibilityLabel="Like answer">
              <Icon name="hand.thumbsup" glyph="👍" size={17} color={votes[item.id] === 'like' ? ACCENT : '#A1A1AA'} />
            </Pressable>
            <Pressable hitSlop={8} style={styles.action} onPress={() => { tap(); setFeedbackFor(item.id); setFeedbackVerdict('dislike'); setFeedbackText(''); setFeedbackError(''); }} accessibilityRole="button" accessibilityLabel="Dislike answer">
              <Icon name="hand.thumbsdown" glyph="👎" size={17} color={votes[item.id] === 'dislike' ? ACCENT : '#A1A1AA'} />
            </Pressable>
            {item.sources.length ? (
              <SourcesPill items={item.sources} onPress={() => { tap(); setSourcesFor(item.sources); }} />
            ) : null}
          </View>
        ) : null}
        {!streaming && !item.error && feedbackFor === item.id ? (
          <View style={styles.feedbackBox}>
            <Text style={styles.feedbackTitle}>{feedbackVerdict === 'like' ? 'What did you like?' : 'What should Zen remember?'}</Text>
            <TextInput
              value={feedbackText}
              onChangeText={t => { setFeedbackText(t); if (feedbackError) setFeedbackError(''); }}
              placeholder={feedbackVerdict === 'like' ? 'Tell Zen what you liked… (optional)' : 'Tell Zen what to avoid next time… (optional)'}
              placeholderTextColor="#71717A"
              style={styles.feedbackInput}
              multiline
              keyboardAppearance="dark"
              accessibilityLabel="Feedback"
            />
            {feedbackError ? <Text style={styles.feedbackError}>{feedbackError}</Text> : null}
            <View style={styles.feedbackActions}>
              <Pressable disabled={feedbackSending} onPress={() => { void sendVote(item, feedbackVerdict, true); }} style={({ pressed }) => [styles.feedbackSend, pressed && { opacity: 0.75 }]} accessibilityRole="button" accessibilityLabel="Send feedback">
                <Text style={styles.feedbackSendText}>{feedbackSending ? 'Sending…' : 'Send'}</Text>
              </Pressable>
              <Pressable disabled={feedbackSending} onPress={() => { void sendVote(item, feedbackVerdict, false); }} style={({ pressed }) => [styles.feedbackSkip, pressed && { opacity: 0.75 }]} accessibilityRole="button" accessibilityLabel="Skip feedback">
                <Text style={styles.feedbackSkipText}>Skip</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: c.bg }]} {...pan.panHandlers}>
      {/* Sidebar */}
      <Animated.View style={[styles.drawer, { width: drawerW, paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 10), backgroundColor: c.panel }]} pointerEvents={drawerActive ? 'auto' : 'none'}>
        {/* Claude-style sidebar top row: Liquid Glass search pill + circular glass compose button. */}
        <View style={styles.drawerHeader}>
          <GlassSurface radius={22} interactive style={styles.searchField}>
            <Icon name="magnifyingglass" glyph="⌕" size={17} color="#A1A1AA" />
            <TextInput value={search} onChangeText={setSearch} placeholder="Search" placeholderTextColor="#8E8E93" style={styles.searchInput} keyboardAppearance="dark" returnKeyType="search" accessibilityLabel="Search chats" />
            {search ? (
              <Pressable onPress={() => { setSearch(''); Keyboard.dismiss(); }} hitSlop={10} accessibilityLabel="Clear search"><Icon name="xmark.circle.fill" glyph="✕" size={18} color="#71717A" /></Pressable>
            ) : null}
          </GlassSurface>
          <GlassCircleButton size={44} iconSize={20} systemImage="square.and.pencil" glyph="✎" label="New chat" nativeIcon={<SymbolLabel systemName="square.and.pencil" size={19} />} onPress={newChat}>
            <ComposeGlyph size={20} />
          </GlassCircleButton>
        </View>
        <Pressable onPress={newChat} style={({ pressed }) => [styles.drawerNew, pressed && styles.chatRowPressed]} accessibilityLabel="New chat">
          <Icon name="square.and.pencil" glyph="✎" size={19} color={c.text} />
          <Text style={[styles.drawerNewText, { color: c.text }]}>New chat</Text>
        </Pressable>
        <Pressable onPress={() => { tap(); openPage('tools'); }} style={({ pressed }) => [styles.drawerNew, pressed && styles.chatRowPressed]} accessibilityLabel="Tools">
          <Icon name="square.grid.2x2" glyph="▦" size={18} color={c.text} />
          <Text style={[styles.drawerNewText, { color: c.text }]}>Tools</Text>
        </Pressable>
        <Text style={[styles.drawerSection, { color: c.sub }]}>Recents</Text>
        <FlatList
          data={filtered}
          keyExtractor={t => t.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.drawerList}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={<Text style={styles.drawerEmpty}>{search ? 'No chats match your search.' : 'Your chats will appear here.'}</Text>}
          renderItem={({ item }) => (
            <Pressable onPress={() => openThread(item.id)} onLongPress={() => threadActions(item)} delayLongPress={350} style={({ pressed }) => [styles.chatRow, item.id === currentId && styles.chatRowActive, pressed && styles.chatRowPressed]}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.chatRowText, { color: c.text }]} numberOfLines={1}>{item.title || 'New chat'}</Text>
                {item.pending ? <Text style={styles.chatPending}>Not saved yet</Text> : null}
              </View>
            </Pressable>
          )}
        />
        <Pressable onPress={() => { tap(); openPage('settings'); }} style={({ pressed }) => [styles.profileRow, pressed && styles.chatRowPressed]} accessibilityLabel="Settings">
          {avatarUrl ? <Image source={{ uri: avatarUrl }} style={styles.avatar} /> : <View style={[styles.avatar, styles.avatarFallback]}><Text style={styles.avatarLetter}>{avatarLetter}</Text></View>}
          <View style={{ flex: 1 }}>
            <Text style={[styles.profileName, { color: c.text }]} numberOfLines={1}>{fullName}</Text>
            <Text style={[styles.profileEmail, { color: c.sub }]} numberOfLines={1}>{session.user.phone || session.user.email || 'Signed in'}</Text>
          </View>
          <Icon name="gearshape" glyph="⚙" size={17} color={c.sub} />
        </Pressable>
      </Animated.View>

      {/* Main. The shadow sits on a still view: iOS would redraw it every frame
          on the view that slides. */}
      <View style={styles.mainShadow} pointerEvents="box-none">
        <Animated.View style={[styles.main, { backgroundColor: c.bg, transform: [{ translateX: drawerX }] }]}>
          <View style={styles.safe}>
            {/* Edge-to-edge frosted header: the glass reaches the top edge and sits under the status bar. */}
            <View style={[styles.headerGlassWrap, { paddingTop: Platform.OS === 'android' ? 36 : insets.top + 4 }]} onLayout={e => setHeaderHeight(Math.round(e.nativeEvent.layout.height))}>
              <GlassFill radius={0} />
              <View style={styles.header}>
              {/* No glass on the sidebar button: just the icon. */}
              <Pressable
                onPress={() => { tap(); setDrawer(!openRef.current); }}
                accessibilityRole="button"
                accessibilityLabel="Open chats"
                hitSlop={10}
                style={({ pressed }) => [styles.headerBareButton, pressed && { opacity: 0.6 }]}
              >
                <MenuGlyph size={26} color={c.text} />
              </Pressable>
              {privateChat ? (
                <View style={styles.headerCenter}>
                  <Text style={[styles.headerTitle, styles.headerTitleTight, { color: c.text }]} numberOfLines={1}>Private chat</Text>
                  <Text style={[styles.headerPrivateSub, { color: c.sub }]} numberOfLines={1}>Not saved to history</Text>
                </View>
              ) : (
                <Text style={[styles.headerTitle, { color: c.text }]} numberOfLines={1}>{current?.title || 'Dasgar'}</Text>
              )}
              {/* Empty chat: the ghost for Private Chat. With messages: new chat and the three-dots menu in one shared glass pill. */}
              <View style={styles.headerRight}>
                {messages.length > 0 ? (
                  <GlassSurface radius={22} interactive style={styles.headerPill}>
                    <View style={styles.headerPillRow}>
                      <Pressable
                        onPress={newChat}
                        testID="header-new-chat"
                        accessibilityRole="button"
                        accessibilityLabel="New chat"
                        hitSlop={6}
                        style={({ pressed }) => [styles.headerPillButton, pressed && { opacity: 0.6 }]}
                      >
                        <ComposeGlyph size={21} color={c.text} />
                      </Pressable>
                      <Pressable
                        onPress={() => { tap(); setChatMenuOpen(true); }}
                        testID="header-chat-options"
                        accessibilityRole="button"
                        accessibilityLabel="Chat options"
                        hitSlop={6}
                        style={({ pressed }) => [styles.headerPillButton, pressed && { opacity: 0.6 }]}
                      >
                        <Icon name="ellipsis" glyph="⋯" size={22} color={c.text} />
                      </Pressable>
                    </View>
                  </GlassSurface>
                ) : (
                  <GlassCircleButton size={44} iconSize={20} systemImage="eye.slash" glyph="◉" label={privateChat ? 'Turn off Private Chat' : 'Private Chat'} nativeIcon={<GhostLabel filled={privateChat} color={privateChat ? '#C9B8FF' : '#FFFFFF'} />} onPress={togglePrivateChat}>
                    <GhostGlyph size={21} color={privateChat ? '#C9B8FF' : '#FFFFFF'} filled={privateChat} />
                  </GlassCircleButton>
                )}
              </View>
              </View>
            </View>
            {tab === 'chat' && chatSearchOpen ? (
              <View style={styles.chatSearchBar}>
                <Icon name="magnifyingglass" glyph="⌕" size={16} color="#A1A1AA" />
                <TextInput
                  ref={chatSearchRef}
                  value={chatQuery}
                  onChangeText={setChatQuery}
                  placeholder="Search conversation"
                  placeholderTextColor="#8E8E93"
                  style={styles.chatSearchInput}
                  keyboardAppearance="dark"
                  returnKeyType="search"
                  autoCorrect={false}
                  accessibilityLabel="Search conversation"
                />
                {chatQuery.trim() ? <Text style={styles.chatSearchCount}>{visibleMessages.length} {visibleMessages.length === 1 ? 'result' : 'results'}</Text> : null}
                <Pressable onPress={() => { setChatSearchOpen(false); setChatQuery(''); Keyboard.dismiss(); }} hitSlop={10} accessibilityLabel="Close search">
                  <Text style={styles.chatSearchClose}>Done</Text>
                </Pressable>
              </View>
            ) : null}
            <Animated.View style={{ flex: 1, transform: [{ translateY: settle }] }}>
              <KeyboardAvoidingView
                style={{ flex: 1 }}
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                keyboardVerticalOffset={Platform.OS === 'ios' ? headerHeight : 0}
              >
                {tab === 'generate' ? (
                  <GenerateScreen
                    token={session.token}
                    top={4}
                    bottom={TAB_BAR_HEIGHT + 24}
                    items={generated}
                    onMade={img => setGenerated(list => [img, ...list.filter(x => x.id !== img.id)])}
                    onOpen={openEditor}
                  />
                ) : tab === 'view' ? (
                  <ViewScreen
                    token={session.token}
                    top={4}
                    bottom={TAB_BAR_HEIGHT + 24}
                    messages={messages}
                    generated={generated}
                    onOpenImage={openEditor}
                    onOpenHtml={file => { tap(); setViewing({ id: 'view-tab', file }); }}
                  />
                ) : messages.length === 0 ? (
                  <ScrollView style={{ flex: 1 }} contentContainerStyle={styles.welcome} scrollEnabled={false} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                    {loadingThread ? <ActivityIndicator color={ACCENT} /> : <>
                      <Image source={require('./assets/logo.png')} style={styles.heroLogo} resizeMode="contain" />
                      <Text style={[styles.heroTitle, { color: c.text }]}>{greeting(firstName)}</Text>
                      {privateChat ? (
                        <View style={styles.privateNote}>
                          <GhostGlyph size={18} color={c.sub} />
                          <Text style={[styles.privateNoteText, { color: c.sub }]}>You’re in Private Chat. This chat won’t be saved to your history, and nothing from it is used to train models.</Text>
                        </View>
                      ) : null}
                    </>}
                  </ScrollView>
                ) : (
                  <View style={{ flex: 1 }}>
                    <FlatList
                      ref={listRef}
                      data={visibleMessages}
                      keyExtractor={m => m.id}
                      renderItem={renderMessage}
                      contentContainerStyle={styles.messageList}
                      keyboardDismissMode="interactive"
                      keyboardShouldPersistTaps="handled"
                      ListEmptyComponent={chatQuery.trim() ? <Text style={styles.chatSearchEmpty}>No messages match “{chatQuery.trim()}”.</Text> : undefined}
                      onScroll={onScroll}
                      scrollEventThrottle={32}
                      onContentSizeChange={() => { if (atBottom) listRef.current?.scrollToEnd({ animated: busy }); }}
                    />
                    {!atBottom ? (
                      <View style={styles.scrollDownWrap} pointerEvents="box-none">
                        <GlassCircleButton systemImage="arrow.down" glyph="↓" label="Scroll to latest" size={38} iconSize={16} onPress={() => listRef.current?.scrollToEnd({ animated: true })} />
                      </View>
                    ) : null}
                  </View>
                )}

                {/* Message bar, pinned to the bottom */}
                {tab === 'chat' ? (
                <View style={styles.composerWrap}>
                  {attachments.length ? (
                    <View style={styles.attachRow}>
                      {attachments.map(a => (
                        <View key={a.id} style={styles.attachChip}>
                          {a.kind === 'image' ? <Image source={{ uri: a.uri }} style={styles.attachThumb} resizeMode="cover" /> : <Text style={{ fontSize: 15 }}>{a.kind === 'video' ? '🎬' : '📄'}</Text>}
                          <Text style={styles.attachChipText} numberOfLines={1}>{a.name}</Text>
                          <Pressable onPress={() => setAttachments(list => list.filter(x => x.id !== a.id))} hitSlop={8} accessibilityLabel={`Remove ${a.name}`}>
                            <Text style={styles.attachRemove}>✕</Text>
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  {mode !== 'fast' ? (
                    <View style={styles.modePill} pointerEvents="none">
                      <Text style={styles.modeText}>{mode === 'image' ? 'Create image' : mode === 'build' ? 'Build' : 'Deep think'}</Text>
                    </View>
                  ) : null}
                  <View style={styles.barShadow}>
                    <Animated.View style={[styles.bar, { height: barHeight, borderRadius: barRadius }]}>
                      {/* Real glass: Liquid Glass on iOS 26+, chrome-material blur below it. */}
                      {/* Soft interactive press stays on the glass bar; child buttons keep their own hits. */}
                      <GlassBackdrop radius={27} light={c.bar === '#FFFFFF'} interactive />
                      {/* The tall state only: a soft dark tint over the same dark frosted glass. */}
                      {tall ? (
                        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 27, backgroundColor: 'rgba(6,10,16,0.30)' }]} />
                      ) : null}
                      <View style={styles.barRow}>
                        <Animated.View style={{ width: plusWidth, alignItems: 'flex-start', overflow: 'hidden' }} pointerEvents="box-none">
                          <RoundButton size={42} label="Open plus menu" onPress={cycleMode} light={c.bar === '#FFFFFF'}>
                            <PlusGlyph size={22} />
                          </RoundButton>
                        </Animated.View>
                        <TextInput
                          ref={inputRef}
                          value={draft}
                          onChangeText={setDraft}
                          onFocus={() => { setFocused(true); grow(1); }}
                          onBlur={() => { setFocused(false); grow(draft.trim() ? 1 : 0); }}
                          placeholder={mode === 'image' ? 'Describe a picture' : mode === 'build' ? 'Describe what to build' : 'Ask Zen'}
                          placeholderTextColor={tall ? 'rgba(244,244,245,0.6)' : c.sub}
                          selectionColor="#0DB14B"
                          cursorColor="#0DB14B"
                          multiline
                          maxLength={20000}
                          style={[styles.input, {
                            color: tall ? '#EEF6FF' : c.text,
                            fontSize: tall ? 19 : 17,
                            lineHeight: tall ? 26 : 22,
                            maxHeight: tall ? 160 : 120,
                          }]}
                          keyboardAppearance="dark"
                          accessibilityLabel="Message Zen"
                          testID="message-input"
                        />
                        <Animated.View style={{ width: expand.interpolate({ inputRange: [0, 1], outputRange: [46, 0], extrapolate: 'clamp' }), overflow: 'hidden', alignItems: 'flex-end' }} pointerEvents="box-none">
                          <SendButton size={42} hasText={!!draft.trim()} busy={busy} onPress={() => { if (draft.trim()) send(); else openVoice(); }} onStop={stopStream} />
                        </Animated.View>
                      </View>
                      <Animated.View style={[styles.barRow, styles.barSecond, { height: secondRowHeight }]} pointerEvents="box-none">
                        <BareButton size={44} label="Open plus menu" onPress={cycleMode}>
                          <PlusGlyph size={22} />
                        </BareButton>
                        <View style={{ flex: 1 }} />
                        <BareButton size={44} label="Voice input" onPress={openVoice}>
                          <MicGlyph size={21} />
                        </BareButton>
                        <SendButton size={40} tall hasText={!!draft.trim()} busy={busy} onPress={() => { if (draft.trim()) send(); }} onStop={stopStream} />
                      </Animated.View>
                    </Animated.View>
                  </View>
                </View>
                ) : null}
              </KeyboardAvoidingView>
              {/* Claude-style floating Liquid Glass tab bar; hidden while the keyboard is up so the composer docks right above the keyboard. */}
              {keyboardHeight === 0 && !focused ? (
                <GlassTabBar tab={tab} onChange={setTab} bottom={4} />
              ) : null}
              {tab === 'chat' && keyboardHeight === 0 && !focused ? <View style={{ height: TAB_BAR_HEIGHT + 6 }} pointerEvents="none" /> : null}
            </Animated.View>
          </View>
          <Animated.View pointerEvents={drawerActive ? 'auto' : 'none'} style={[styles.dim, { opacity: dimOpacity }]}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setDrawer(false)} accessibilityLabel="Close chats" />
          </Animated.View>
        </Animated.View>
      </View>

      <PlusSheet visible={plusOpen} onClose={() => setPlusOpen(false)} onPick={onPlus} />

      {/* Sources sheet */}
      <Modal
        visible={!!sourcesFor} animationType="slide" presentationStyle="pageSheet" transparent={Platform.OS !== 'ios'} onRequestClose={() => setSourcesFor(null)}>
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Sources</Text>
            <Pressable onPress={() => setSourcesFor(null)} hitSlop={10} accessibilityLabel="Close"><Icon name="xmark.circle.fill" glyph="✕" size={26} color="#5A5A60" /></Pressable>
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
            {(sourcesFor || []).map(s => <SourceSheetRow key={s.url} source={s} />)}
          </ScrollView>
        </View>
      </Modal>

      {/* Settings and Tools slide in from the right */}
      {pageVisible ? (
        <Animated.View style={[styles.page, { backgroundColor: c.bg, transform: [{ translateX: pageX }] }]}>
          {page === 'settings' ? (
            <SettingsScreen
              onClose={closePage}
              onSignOut={() => { stopStream(); endSession().catch(() => undefined); }}
              onChangePhone={() => setPhoneFlow(true)}
            />
          ) : (
            <ToolsScreen onClose={closePage} />
          )}
        </Animated.View>
      ) : null}

      {/* The image editor opens on the picture card, one tap */}
      {editing ? (
        <View style={styles.page}>
          <ImageEditor
            image={editing}
            token={session.token}
            onClose={() => setEditing(null)}
            onSaved={next => {
              setEditing(next);
              setMessages(list => list.map(m => (m.image && m.image.id === next.id ? { ...m, image: next } : m)));
            }}
            onSendToChat={uri => {
              setMessages(list => [...list, { id: newId(), role: 'assistant', text: '', sources: [], steps: [], sentImageUri: uri }]);
              setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 120);
            }}
          />
        </View>
      ) : null}

      {phoneFlow ? (
        <View style={styles.page}>
          <PhoneAuth onCancel={() => setPhoneFlow(false)} />
        </View>
      ) : null}
      {viewing ? (
        <View style={[styles.page, { backgroundColor: c.bg, paddingTop: insets.top }]}>
          <HtmlViewer
            file={viewing.file}
            onSave={content => setMessages(list => list.map(m => (m.id === viewing.id && m.html ? { ...m, html: { ...m.html, content } } : m)))}
            onClose={() => setViewing(null)}
          />
        </View>
      ) : null}
      {voiceOpen ? (
        <View style={[styles.page, { backgroundColor: '#000000' }]}>
          <VoiceMode token={session.token} onAsk={askVoice} onClose={() => setVoiceOpen(false)} />
        </View>
      ) : null}
      <ChatHeaderMenu
        visible={chatMenuOpen}
        top={headerHeight}
        pinned={!!current?.pinned}
        onClose={() => setChatMenuOpen(false)}
        onAction={runChatAction}
      />
      <MessageMenu
        visible={!!menuFor}
        anchor={menuAnchor}
        isUser={menuFor?.role === 'user'}
        onClose={() => setMenuFor(null)}
        onAction={runMenuAction}
      />
      {selectText ? <SelectTextSheet text={selectText} onClose={() => setSelectText(null)} /> : null}
      {onboard === 'show' ? <Onboarding onDone={finishOnboarding} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  boot: { flex: 1, backgroundColor: '#000000' },
  root: { flex: 1, backgroundColor: '#000000' },
  main: { flex: 1, backgroundColor: '#000000' },
  mainShadow: { flex: 1, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 18, shadowOffset: { width: -4, height: 0 } },
  safe: { flex: 1 },
  dim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.45)' },
  page: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 20, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: -3, height: 0 } },

  headerGlassWrap: { backgroundColor: 'transparent' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 8, gap: 10, backgroundColor: 'transparent', minHeight: 52 },
  headerBareButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerPill: { width: 88, height: 44, borderRadius: 22, backgroundColor: 'transparent' },
  headerPillRow: { flexDirection: 'row', alignItems: 'center', height: 44, paddingHorizontal: 2 },
  headerPillButton: { width: 42, height: 44, alignItems: 'center', justifyContent: 'center' },
  chatSearchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, height: 40, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.08)' },
  chatSearchInput: { flex: 1, color: '#F4F4F5', fontSize: 15, paddingVertical: 0 },
  chatSearchCount: { color: '#8E8E93', fontSize: 12 },
  chatSearchClose: { color: '#0A84FF', fontSize: 15, fontWeight: '600' },
  chatSearchEmpty: { color: '#8E8E93', fontSize: 15, textAlign: 'center', marginTop: 28 },
  headerCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', marginHorizontal: 8 },
  headerTitleTight: { flex: 0, marginHorizontal: 0 },
  headerPrivateSub: { fontSize: 12, marginTop: 1 },
  privateNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 22, marginHorizontal: 36, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.05)' },
  privateNoteText: { flex: 1, fontSize: 13.5, lineHeight: 19, textAlign: 'left' },
  headerTitle: { flex: 1, textAlign: 'center', color: '#F4F4F5', fontSize: 17, fontWeight: '600', marginHorizontal: 8, letterSpacing: -0.2 },

  welcome: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28, paddingBottom: 28 },
  heroLogo: { width: 52, height: 52, marginBottom: 16 },
  heroTitle: { color: '#F4F4F5', fontSize: 28, fontWeight: '600', textAlign: 'center', letterSpacing: -0.5, lineHeight: 34 },

  messageList: { paddingHorizontal: 18, paddingTop: 8, paddingBottom: 18 },
  userRow: { alignItems: 'flex-end', marginVertical: 10 },
  userBubble: { maxWidth: '82%', backgroundColor: '#2F2F2F', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 11 },
  userText: { color: '#FFFFFF', fontSize: 17, lineHeight: 24 },
  assistantBlock: { marginTop: 6, marginBottom: 14 },
  retryRow: { alignSelf: 'flex-start', marginTop: 6, marginBottom: 14, paddingVertical: 9, paddingHorizontal: 14, borderRadius: 16, backgroundColor: 'rgba(255,69,58,0.12)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,69,58,0.4)' },
  retryText: { color: '#FF8A8A', fontSize: 15 },
  thinkingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginVertical: 14 },
  thinkingText: { color: '#A1A1AA', fontSize: 15 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  action: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17 },
  feedbackBox: { marginTop: 8, padding: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.055)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.09)' },
  feedbackTitle: { color: '#D4D4D8', fontSize: 14, fontWeight: '600', marginBottom: 8 },
  feedbackInput: { minHeight: 38, maxHeight: 96, color: '#F4F4F5', fontSize: 15, lineHeight: 20, padding: 0, margin: 0 },
  feedbackError: { color: '#FF8A8A', fontSize: 13, marginTop: 6 },
  feedbackActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  feedbackSend: { height: 34, paddingHorizontal: 18, borderRadius: 17, backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center' },
  feedbackSendText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  feedbackSkip: { height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center' },
  feedbackSkipText: { color: '#D4D4D8', fontSize: 14, fontWeight: '600' },
  searchNote: { color: '#A1A1AA', fontSize: 15, lineHeight: 21, marginBottom: 4 },
  continueBtn: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', height: 36, paddingHorizontal: 18, borderRadius: 18, marginTop: 10, backgroundColor: 'rgba(13,177,75,0.14)', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(13,177,75,0.65)' },
  continueText: { color: '#0DB14B', fontSize: 15, fontWeight: '700' },
  sourcesPill: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 6, paddingHorizontal: 10, height: 32, borderRadius: 16, backgroundColor: '#1C1C1F' },
  favStack: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#FFFFFF', borderWidth: 1.5, borderColor: '#1C1C1F' },
  sourcesText: { color: '#D4D4D8', fontSize: 14, fontWeight: '600' },
  upgradeBtn: { alignSelf: 'flex-start', backgroundColor: ACCENT, borderRadius: 18, paddingHorizontal: 18, height: 36, justifyContent: 'center', marginBottom: 10 },
  upgradeText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  scrollDownWrap: { position: 'absolute', bottom: 10, left: 0, right: 0, alignItems: 'center' },

  composerWrap: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  modePill: { alignSelf: 'center', marginBottom: 6, paddingHorizontal: 12, height: 26, borderRadius: 13, backgroundColor: 'rgba(28,28,30,0.72)', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)' },
  modeText: { color: '#A1A1AA', fontSize: 12, fontWeight: '600' },
  barShadow: { borderRadius: 27, shadowColor: '#000000', shadowOpacity: 0.28, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 8 },
  bar: { backgroundColor: 'transparent', paddingHorizontal: 8, paddingTop: 5, paddingBottom: 5 },
  barGlass: { borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)' },
  barRow: { flexDirection: 'row', alignItems: 'center', height: 48 },
  barSecond: { overflow: 'hidden', gap: 4 },
  input: { flex: 1, color: '#F4F4F5', fontSize: 17, lineHeight: 22, maxHeight: 120, minHeight: 26, paddingLeft: 8, paddingRight: 10, paddingTop: 0, paddingBottom: 0 },

  drawer: { position: 'absolute', top: 0, bottom: 0, left: 0, backgroundColor: '#0B0B0B', paddingHorizontal: 14 },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginBottom: 14, paddingHorizontal: 2 },
  drawerBrand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  drawerLogo: { width: 30, height: 30 },
  drawerTitle: { color: '#F4F4F5', fontSize: 22, fontWeight: '700' },
  searchField: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 22, paddingHorizontal: 14 },
  searchInput: { flex: 1, color: '#F4F4F5', fontSize: 16 },
  drawerNew: { flexDirection: 'row', alignItems: 'center', gap: 14, height: 48, paddingHorizontal: 12, borderRadius: 14 },
  drawerNewText: { color: '#F4F4F5', fontSize: 17, fontWeight: '500' },
  drawerSection: { color: '#8E8E93', fontSize: 13, fontWeight: '500', marginTop: 18, marginBottom: 6, paddingHorizontal: 12 },
  drawerList: { paddingBottom: 20 },
  drawerEmpty: { color: '#71717A', fontSize: 15, paddingHorizontal: 12, paddingTop: 10 },
  chatRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 46, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 12, marginBottom: 2 },
  chatPending: { color: '#8E8E93', fontSize: 11, marginTop: 2 },
  chatRowActive: { backgroundColor: 'rgba(255,255,255,0.08)' },
  chatRowPressed: { backgroundColor: '#232326' },
  chatRowText: { flex: 1, color: '#E4E4E7', fontSize: 16.5, fontWeight: '400' },
  profileRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, paddingVertical: 10, marginTop: 6, borderRadius: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: 'rgba(255,255,255,0.08)' },
  avatar: { width: 36, height: 36, borderRadius: 18 },
  avatarFallback: { backgroundColor: ACCENT, alignItems: 'center', justifyContent: 'center' },
  avatarLetter: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
  profileName: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  profileEmail: { color: '#8E8E93', fontSize: 13 },
  sheet: { flex: 1, backgroundColor: '#141416', paddingHorizontal: 18, paddingTop: 18, marginTop: Platform.OS === 'ios' ? 0 : 80, borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sheetTitle: { color: '#F4F4F5', fontSize: 20, fontWeight: '700' },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#26262A' },
  sourceFav: { width: 28, height: 28, borderRadius: 8, backgroundColor: '#FFFFFF' },
  sourceDomain: { color: '#8E8E93', fontSize: 13 },
  sourceTitle: { color: '#F4F4F5', fontSize: 15, marginTop: 2 },
  sentWrap: { marginTop: 8, marginBottom: 14, alignSelf: 'flex-start' },
  sentImage: { width: 240, height: 240, borderRadius: 18, backgroundColor: '#1C1C1F' },
  sentNote: { color: '#8E8E93', fontSize: 12, marginTop: 6 },
  attachRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8, paddingHorizontal: 4 },
  attachChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(44,44,48,0.92)', borderRadius: 16, paddingHorizontal: 8, paddingVertical: 6, maxWidth: 210, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.12)' },
  attachThumb: { width: 28, height: 28, borderRadius: 8 },
  attachChipText: { color: '#F4F4F5', fontSize: 13, flexShrink: 1 },
  attachRemove: { color: '#A1A1AA', fontSize: 13, paddingHorizontal: 2 },
  attachPreviews: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 6 },
  attachPreviewImg: { width: 150, height: 150, borderRadius: 14 },
  attachFileChip: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, maxWidth: 220 },
  attachFileText: { color: '#F4F4F5', fontSize: 13 },
});
