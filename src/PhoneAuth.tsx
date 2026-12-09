import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import * as Haptics from 'expo-haptics';
import { ApiError, startPhoneSignIn, verifyPhoneCode, type StartResult } from './api';
import { useAuth } from './auth';
import { COUNTRIES, type Country } from './countries';

const tap = () => { Haptics.selectionAsync().catch(() => undefined); };

function Glyph({ ios, android, size = 18, color = '#F4F4F5' }: { ios: string; android: string; size?: number; color?: string }) {
  if (Platform.OS === 'ios') return <SymbolView name={ios as never} size={size} tintColor={color} />;
  return <Text style={{ color, fontSize: size - 1, lineHeight: size + 2 }}>{android}</Text>;
}

function prettyPhone(e164: string) {
  if (e164.length < 6) return e164;
  return `${e164.slice(0, e164.length - 4)} •••• ${e164.slice(-2)}`;
}

export function PhoneAuth({ onCancel }: { onCancel: () => void }) {
  const insets = useSafeAreaInsets();
  const { commit } = useAuth();

  const [step, setStep] = useState<'number' | 'code'>('number');
  const [country, setCountry] = useState<Country>(COUNTRIES[0] as Country);
  const [number, setNumber] = useState('');
  const [pending, setPending] = useState<StartResult | null>(null);
  const [sentAt, setSentAt] = useState(0);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [picker, setPicker] = useState(false);
  const [search, setSearch] = useState('');
  const [clock, setClock] = useState(Date.now());
  const verifying = useRef(false);

  useEffect(() => {
    if (step !== 'code') return;
    const timer = setInterval(() => setClock(Date.now()), 500);
    return () => clearInterval(timer);
  }, [step]);

  const expiresAt = pending ? Date.parse(pending.expiresAt) : 0;
  const secondsLeft = pending ? Math.max(0, Math.ceil((expiresAt - clock) / 1000)) : 0;
  const resendLeft = pending ? Math.max(0, Math.ceil((sentAt + pending.resendAfterSeconds * 1000 - clock) / 1000)) : 0;
  const isExpired = expired || (pending ? secondsLeft <= 0 : false);

  const describe = (err: unknown) => {
    if (err instanceof ApiError) return err.message;
    return 'Something went wrong. Please try again.';
  };

  const sendCode = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await startPhoneSignIn(country.code, number);
      setPending(result);
      setSentAt(Date.now());
      setCode('');
      setExpired(false);
      setBlocked(false);
      setStep('code');
      setClock(Date.now());
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }, [busy, country.code, number]);

  const verify = async () => {
    if (!pending || busy || verifying.current) return;
    if (isExpired) { setError('That code expired. Send a new one.'); return; }
    if (blocked) { setError('Too many tries. Send a new code.'); return; }
    if (code.length !== pending.codeLength) { setError(`Enter the ${pending.codeLength}-digit code.`); return; }
    verifying.current = true;
    setBusy(true);
    setError('');
    try {
      const session = await verifyPhoneCode(pending.requestId, code);
      await commit(session);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'code_expired' || err.code === 'code_not_found') setExpired(true);
        if (err.code === 'code_max_attempts') setBlocked(true);
        if (err.code === 'code_invalid' || err.code === 'code_not_found') setCode('');
        setError(
          err.code === 'rate_limited' && err.retryAfterSeconds
            ? `Too many requests. Try again in ${Math.ceil(err.retryAfterSeconds)} seconds.`
            : err.message,
        );
      } else {
        setError('Something went wrong. Please try again.');
      }
    } finally {
      verifying.current = false;
      setBusy(false);
    }
  };

  const changeNumber = () => {
    tap();
    setStep('number');
    setPending(null);
    setCode('');
    setError('');
    setExpired(false);
    setBlocked(false);
  };

  const back = () => {
    tap();
    if (step === 'code') changeNumber();
    else onCancel();
  };

  const filtered = COUNTRIES.filter(c => {
    const q = search.trim().toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.code.startsWith(q.replace('+', ''));
  });

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
          <Pressable onPress={back} hitSlop={12} accessibilityRole="button" accessibilityLabel={step === 'code' ? 'Change number' : 'Back'}>
            <Glyph ios="chevron.left" android="‹" size={22} color="#F4F4F5" />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={[styles.wrap, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {step === 'number' ? (
            <>
              <Text style={styles.title}>Your phone number</Text>
              <Text style={styles.subtitle}>We’ll send a 6-digit code to your Telegram.</Text>

              <View style={styles.field}>
                <Pressable onPress={() => { tap(); setPicker(true); }} style={styles.country} accessibilityRole="button" accessibilityLabel="Choose country code">
                  <Text style={styles.flag}>{country.flag}</Text>
                  <Text style={styles.countryCode}>+{country.code}</Text>
                  <Glyph ios="chevron.down" android="▾" size={13} color="#8E8E93" />
                </Pressable>
                <View style={styles.divider} />
                <TextInput
                  value={number}
                  onChangeText={t => setNumber(t.replace(/[^\d]/g, ''))}
                  placeholder="Phone number"
                  placeholderTextColor="#6E6E73"
                  style={styles.numberInput}
                  keyboardType="phone-pad"
                  keyboardAppearance="dark"
                  textContentType="telephoneNumber"
                  autoComplete="tel"
                  maxLength={15}
                  accessibilityLabel="Phone number"
                  onSubmitEditing={sendCode}
                  returnKeyType="go"
                />
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable
                onPress={sendCode}
                disabled={busy || number.length < 5}
                style={({ pressed }) => [styles.primary, (busy || number.length < 5) && styles.primaryDisabled, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Send code"
              >
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>Send code</Text>}
              </Pressable>
              <Text style={styles.hint}>The code arrives in Telegram. You need a Telegram account on this number.</Text>
            </>
          ) : (
            <>
              <Text style={styles.title}>Enter your code</Text>
              <Text style={styles.subtitle}>Sent to {pending ? prettyPhone(pending.phone) : 'your phone'} on Telegram.</Text>

              <TextInput
                value={code}
                onChangeText={t => { setCode(t.replace(/[^\d]/g, '').slice(0, pending?.codeLength || 6)); if (error) setError(''); }}
                placeholder="000000"
                placeholderTextColor="#3A3A3E"
                style={[styles.codeInput, isExpired && styles.codeInputDisabled]}
                keyboardType="number-pad"
                keyboardAppearance="dark"
                textContentType="oneTimeCode"
                autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
                maxLength={pending?.codeLength || 6}
                autoFocus
                accessibilityLabel="Verification code"
                onSubmitEditing={verify}
                returnKeyType="go"
              />

              {pending?.devCode ? <Text style={styles.dev}>Development code: {pending.devCode}</Text> : null}
              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Pressable
                onPress={verify}
                disabled={busy || code.length !== (pending?.codeLength || 6) || isExpired || blocked}
                style={({ pressed }) => [
                  styles.primary,
                  (busy || code.length !== (pending?.codeLength || 6) || isExpired || blocked) && styles.primaryDisabled,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Verify code"
              >
                {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{isExpired ? 'Code expired' : 'Continue'}</Text>}
              </Pressable>

              <View style={styles.links}>
                <Pressable
                  onPress={sendCode}
                  disabled={busy || resendLeft > 0}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Resend code"
                >
                  <Text style={[styles.link, resendLeft > 0 && styles.linkMuted]}>
                    {resendLeft > 0 ? `Resend in 0:${String(resendLeft).padStart(2, '0')}` : 'Resend code'}
                  </Text>
                </Pressable>
                <Pressable onPress={changeNumber} hitSlop={8} accessibilityRole="button" accessibilityLabel="Change number">
                  <Text style={styles.link}>Change number</Text>
                </Pressable>
              </View>

              {pending && !isExpired ? <Text style={styles.hint}>The code works for {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')} more.</Text> : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={picker} animationType="slide" transparent onRequestClose={() => setPicker(false)}>
        <View style={styles.sheetBackdrop}>
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>Country code</Text>
              <Pressable onPress={() => setPicker(false)} hitSlop={10} accessibilityLabel="Close">
                <Glyph ios="xmark" android="✕" size={18} color="#8E8E93" />
              </Pressable>
            </View>
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search country"
              placeholderTextColor="#6E6E73"
              style={styles.search}
              keyboardAppearance="dark"
              autoCorrect={false}
            />
            <FlatList
              data={filtered}
              keyExtractor={c => `${c.name}-${c.code}`}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: 380 }}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => {
                    tap();
                    setCountry(item);
                    setSearch('');
                    setPicker(false);
                  }}
                  style={({ pressed }) => [styles.countryRow, pressed && styles.countryRowPressed]}
                >
                  <Text style={styles.flag}>{item.flag}</Text>
                  <Text style={styles.countryName}>{item.name}</Text>
                  <Text style={styles.countryCode}>+{item.code}</Text>
                </Pressable>
              )}
              ListEmptyComponent={<Text style={styles.empty}>No country matches that search.</Text>}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B0B0B' },
  header: { paddingHorizontal: 20, paddingBottom: 6 },
  wrap: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 18 },
  title: { color: '#F4F4F5', fontSize: 30, fontWeight: '700', letterSpacing: -0.6 },
  subtitle: { color: '#8E8E93', fontSize: 16, marginTop: 8, marginBottom: 26, lineHeight: 22 },
  field: { flexDirection: 'row', alignItems: 'center', height: 58, borderRadius: 18, backgroundColor: '#1A1A1C', borderWidth: StyleSheet.hairlineWidth, borderColor: '#2E2E33', paddingHorizontal: 12 },
  country: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 },
  flag: { fontSize: 20 },
  countryCode: { color: '#F4F4F5', fontSize: 17, fontWeight: '600' },
  divider: { width: StyleSheet.hairlineWidth, height: 26, backgroundColor: '#3A3A3E', marginRight: 12 },
  numberInput: { flex: 1, color: '#F4F4F5', fontSize: 17, paddingVertical: 0 },
  codeInput: { height: 66, borderRadius: 18, backgroundColor: '#1A1A1C', borderWidth: StyleSheet.hairlineWidth, borderColor: '#2E2E33', color: '#F4F4F5', fontSize: 28, fontWeight: '600', textAlign: 'center', letterSpacing: 10 },
  codeInputDisabled: { opacity: 0.5 },
  error: { color: '#FF6B6B', fontSize: 14, marginTop: 14, lineHeight: 19 },
  dev: { color: '#A7F3C0', fontSize: 13, marginTop: 12 },
  primary: { height: 56, borderRadius: 28, backgroundColor: '#00B33C', alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  primaryDisabled: { backgroundColor: '#1C2A20' },
  primaryText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  pressed: { opacity: 0.9, transform: [{ scale: 0.99 }] },
  links: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 22, paddingHorizontal: 4 },
  link: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  linkMuted: { color: '#71717A' },
  hint: { color: '#71717A', fontSize: 13, marginTop: 18, lineHeight: 18 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#141416', borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 18, paddingTop: 18 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  sheetTitle: { color: '#F4F4F5', fontSize: 20, fontWeight: '700' },
  search: { height: 44, borderRadius: 14, backgroundColor: '#1C1C1F', color: '#F4F4F5', paddingHorizontal: 14, fontSize: 16, marginBottom: 8 },
  countryRow: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 50, paddingHorizontal: 6, borderRadius: 12 },
  countryRowPressed: { backgroundColor: '#232326' },
  countryName: { flex: 1, color: '#E4E4E7', fontSize: 16 },
  empty: { color: '#71717A', fontSize: 15, paddingVertical: 18, textAlign: 'center' },
});
