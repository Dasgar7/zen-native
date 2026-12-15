/**
 * Zen voice mode: talk to Zen, Zen talks back.
 *
 * One big circle. Zen listens, the words go to the chat, the answer is spoken
 * aloud, then Zen listens again, until the user closes the screen. The
 * microphone is the phone's own recorder (expo-audio) and the voice is the
 * phone's own speech (expo-speech): no paid service, no key.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Speech from 'expo-speech';
import { AudioModule, RecordingPresets, useAudioRecorder, useAudioRecorderState } from 'expo-audio';
import { recordingToBase64, speechText, transcribe, voiceFor } from './voice';

type Phase = 'ask' | 'listening' | 'thinking' | 'speaking' | 'error';

const MAX_LISTEN_MS = 15_000;
/** Below this level the room is quiet; three quiet checks end the recording. */
const QUIET_LEVEL = -42;
const QUIET_CHECKS = 4;

export function VoiceMode({ token, onAsk, onClose }: {
  token: string;
  /** Sends the heard words into the chat and gives back the answer text. */
  onAsk: (text: string) => Promise<string>;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const state = useAudioRecorderState(recorder, 250);
  const [phase, setPhase] = useState<Phase>('ask');
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [note, setNote] = useState('');
  /** True when the user said no to the microphone: show a Settings button. */
  const [denied, setDenied] = useState(false);

  const closed = useRef(false);
  const busy = useRef(false);
  const autoStop = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAt = useRef(0);
  const quiet = useRef(0);
  const pulse = useRef(new Animated.Value(0)).current;

  // The circle breathes while Zen listens or talks.
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(pulse, { toValue: 1, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(pulse, { toValue: 0, duration: 800, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const speak = useCallback((text: string) => new Promise<void>(resolve => {
    const clean = speechText(text).slice(0, 600);
    if (!clean) { resolve(); return; }
    setPhase('speaking');
    Speech.stop().catch(() => undefined);
    Speech.speak(clean, {
      language: voiceFor(clean),
      rate: 1.0,
      onDone: () => resolve(),
      onStopped: () => resolve(),
      onError: () => resolve(),
    });
  }), []);

  const listen = useCallback(async () => {
    if (closed.current) return;
    busy.current = true;
    quiet.current = 0;
    setNote('');
    setDenied(false);
    setPhase('listening');
    try {
      // Ask for the microphone first, then set the iOS audio session to record.
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setDenied(true);
        setNote('Zen needs the microphone for voice mode. Turn it on in Settings.');
        setPhase('error');
        busy.current = false;
        return;
      }
      await AudioModule.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      // A stopped or half-started recorder from a failed try is cleared first.
      try { if (recorder.isRecording) await recorder.stop(); } catch { /* not recording */ }
      await recorder.prepareToRecordAsync();
      recorder.record();
      startedAt.current = Date.now();
      if (autoStop.current) clearTimeout(autoStop.current);
      autoStop.current = setTimeout(() => { finishRef.current(); }, MAX_LISTEN_MS);
      busy.current = false;
    } catch {
      setNote('The microphone did not start. Tap to try again.');
      setPhase('error');
      busy.current = false;
    }
  }, [recorder]);

  const finish = useCallback(async () => {
    if (closed.current) return;
    if (busy.current) return;
    if (!recorder.isRecording && phase !== 'listening') return;
    busy.current = true;
    if (autoStop.current) { clearTimeout(autoStop.current); autoStop.current = null; }
    try { await recorder.stop(); } catch { /* not recording */ }
    const uri = recorder.uri;
    if (!uri) {
      busy.current = false;
      setNote('No recording was made. Tap to try again.');
      setPhase('error');
      return;
    }
    setPhase('thinking');
    try {
      const base64 = await recordingToBase64(uri);
      const text = await transcribe(token, base64, 'audio/m4a');
      if (closed.current) return;
      setHeard(text);
      const answer = await onAsk(text);
      if (closed.current) return;
      setReply(answer);
      setNote('');
      await speak(answer);
      if (closed.current) return;
      busy.current = false;
      listen();
    } catch (err) {
      busy.current = false;
      if (closed.current) return;
      setNote(err instanceof Error ? err.message : 'Something went wrong. Tap to try again.');
      setPhase('error');
    }
  }, [recorder, token, onAsk, speak, listen, phase]);

  // finish() is called from timers; keep the newest one in a ref.
  const finishRef = useRef(finish);
  finishRef.current = finish;

  // Silence detect: while recording, steady quiet ends the turn early.
  useEffect(() => {
    if (phase !== 'listening' || !state.isRecording) return;
    const level = typeof state.metering === 'number' ? state.metering : null;
    if (level === null) return; // no meter on this phone: tap or the 15 s cap ends it
    if (Date.now() - startedAt.current < 1500) return;
    if (level < QUIET_LEVEL) {
      quiet.current += 1;
      if (quiet.current >= QUIET_CHECKS) finishRef.current();
    } else {
      quiet.current = 0;
    }
  }, [state, phase]);

  // Ask for the microphone first: the recorder starts only after the user taps
  // the big circle and the system gives permission.
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (autoStop.current) clearTimeout(autoStop.current);
      Speech.stop().catch(() => undefined);
      recorder.stop().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onCircle = () => {
    if (phase === 'ask') {
      listen();
    } else if (phase === 'speaking') {
      Speech.stop().catch(() => undefined); // the loop starts listening again
    } else if (phase === 'listening') {
      // Still waiting for the recorder to start, or recording: a tap restarts
      // a mic that failed, and ends a live recording.
      if (recorder.isRecording || state.isRecording) finishRef.current();
      else { busy.current = false; listen(); }
    } else if (phase === 'error') {
      // A real retry: clear the old timer and the busy flag, then start again.
      busy.current = false;
      if (autoStop.current) { clearTimeout(autoStop.current); autoStop.current = null; }
      listen();
    }
  };

  const openSettings = () => {
    if (Platform.OS === 'ios') Linking.openURL('app-settings:').catch(() => undefined);
    else Linking.openSettings().catch(() => undefined);
  };

  const close = () => {
    closed.current = true;
    if (autoStop.current) clearTimeout(autoStop.current);
    Speech.stop().catch(() => undefined);
    recorder.stop().catch(() => undefined);
    onClose();
  };

  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, phase === 'listening' ? 1.08 : 1.04] });
  const label = phase === 'ask' ? 'Voice mode' : phase === 'listening' ? 'Listening…' : phase === 'thinking' ? 'Thinking…' : phase === 'speaking' ? 'Speaking…' : 'Try again';
  const hint = phase === 'ask' ? 'Tap to turn on your microphone' : phase === 'listening' ? 'Tap to send' : phase === 'speaking' ? 'Tap to stop Zen' : phase === 'error' ? 'Tap to listen again' : '';

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 10, paddingBottom: insets.bottom + 20 }]}>
      <View style={styles.topRow}>
        <Text style={styles.brand}>Zen voice</Text>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close voice mode" style={styles.closeBtn}>
          <Text style={styles.closeText}>✕</Text>
        </Pressable>
      </View>

      <View style={styles.middle}>
        <Text style={styles.phase}>{label}</Text>
        <Pressable onPress={onCircle} accessibilityRole="button" accessibilityLabel={phase === 'ask' ? 'Turn on the microphone' : label} style={styles.circleWrap}>
          <Animated.View style={[styles.halo, { transform: [{ scale }] }]} />
          <View style={[styles.circle, phase === 'error' && styles.circleError]}>
            <View style={styles.bars}>
              <View style={[styles.bar, styles.barShort]} />
              <View style={[styles.bar, styles.barTall]} />
              <View style={[styles.bar, styles.barMid]} />
              <View style={[styles.bar, styles.barShort]} />
            </View>
          </View>
        </Pressable>
        {note ? <Text style={styles.note}>{note}</Text> : <Text style={styles.hint}>{hint}</Text>}
        {phase === 'ask' ? <Text style={styles.askText}>Zen voice needs your microphone to listen and answer you out loud. Nothing is recorded until you tap.</Text> : null}
        {denied ? (
          <Pressable onPress={openSettings} accessibilityRole="button" accessibilityLabel="Open Settings" style={({ pressed }) => [styles.settingsBtn, pressed && { opacity: 0.7 }]}>
            <Text style={styles.settingsBtnText}>Open Settings</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.transcript}>
        {heard ? (
          <View style={styles.line}>
            <Text style={styles.who}>You</Text>
            <Text style={styles.heard} numberOfLines={3}>{heard}</Text>
          </View>
        ) : null}
        {reply ? (
          <View style={styles.line}>
            <Text style={styles.who}>Zen</Text>
            <Text style={styles.reply} numberOfLines={6}>{reply}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#000000', paddingHorizontal: 22 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brand: { color: '#8E8E93', fontSize: 15, fontWeight: '600' },
  closeBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: '#1C1C1E', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#F4F4F5', fontSize: 16, fontWeight: '600' },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 26 },
  phase: { color: '#F4F4F5', fontSize: 24, fontWeight: '600', letterSpacing: -0.2 },
  circleWrap: { width: 210, height: 210, alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', width: 200, height: 200, borderRadius: 100, backgroundColor: 'rgba(13,177,75,0.16)' },
  circle: { width: 156, height: 156, borderRadius: 78, backgroundColor: '#141416', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  circleError: { borderColor: 'rgba(255,138,138,0.5)' },
  bars: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 48 },
  bar: { width: 7, borderRadius: 4, backgroundColor: '#F4F4F5' },
  barShort: { height: 18 },
  barMid: { height: 28 },
  barTall: { height: 44 },
  hint: { color: '#8E8E93', fontSize: 15 },
  askText: { color: '#8E8E93', fontSize: 14, lineHeight: 20, textAlign: 'center', paddingHorizontal: 18 },
  note: { color: '#FF8A8A', fontSize: 15, textAlign: 'center', paddingHorizontal: 10 },
  settingsBtn: { height: 44, paddingHorizontal: 22, borderRadius: 22, backgroundColor: '#1C1C1E', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  settingsBtnText: { color: '#F4F4F5', fontSize: 16, fontWeight: '600' },
  transcript: { minHeight: 130, gap: 14 },
  line: { gap: 4 },
  who: { color: '#71717A', fontSize: 12, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  heard: { color: '#A1A1AA', fontSize: 16, lineHeight: 22 },
  reply: { color: '#F4F4F5', fontSize: 17, lineHeight: 24 },
});
