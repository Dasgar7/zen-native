import React, { useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { supabase } from './supabase';
import { ACCENT } from './config';

export function AuthScreen() {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const submit = async () => {
    setError(''); setNotice('');
    const e = email.trim().toLowerCase();
    if (!e || !password) { setError('Enter your email and password.'); return; }
    if (mode === 'signup' && password.length < 6) { setError('Use at least 6 characters for your password.'); return; }
    setBusy(true);
    Haptics.selectionAsync().catch(() => {});
    try {
      if (mode === 'signin') {
        const { error: err } = await supabase.auth.signInWithPassword({ email: e, password });
        if (err) throw err;
      } else {
        const { data, error: err } = await supabase.auth.signUp({ email: e, password, options: { data: { full_name: name.trim() || undefined, name: name.trim() || undefined } } });
        if (err) throw err;
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setMode('signin');
          setError('This email already has a Zen account (you signed in with Google on the web). Open Zen on the web, go to Settings → Set password, then sign in here with that password.');
        } else if (!data.session) setNotice('Check your email to confirm your account, then sign in.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.root} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.wrap, { paddingTop: insets.top + 60, paddingBottom: insets.bottom + 30 }]} keyboardShouldPersistTaps="handled">
        <Image source={require('../assets/logo.png')} style={styles.logo} resizeMode="contain" />
        <Text style={styles.title}>{mode === 'signin' ? 'Welcome back' : 'Create your account'}</Text>
        <Text style={styles.subtitle}>Sign in to chat with Zen and keep your chats in sync.</Text>
        {mode === 'signup' && (
          <TextInput value={name} onChangeText={setName} placeholder="Name" placeholderTextColor="#6E6E73" style={styles.input} keyboardAppearance="dark" autoComplete="name" textContentType="name" />
        )}
        <TextInput value={email} onChangeText={setEmail} placeholder="Email" placeholderTextColor="#6E6E73" style={styles.input} keyboardAppearance="dark" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
        <TextInput value={password} onChangeText={setPassword} placeholder="Password" placeholderTextColor="#6E6E73" style={styles.input} keyboardAppearance="dark" secureTextEntry autoComplete={mode === 'signin' ? 'password' : 'new-password'} textContentType={mode === 'signin' ? 'password' : 'newPassword'} onSubmitEditing={submit} returnKeyType="go" />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        <Pressable onPress={submit} disabled={busy} style={({ pressed }) => [styles.primary, pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] }]}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryText}>{mode === 'signin' ? 'Sign in' : 'Create account'}</Text>}
        </Pressable>
        <Pressable onPress={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setError(''); setNotice(''); }} hitSlop={10} style={styles.switch}>
          <Text style={styles.switchText}>{mode === 'signin' ? 'New to Zen? ' : 'Already have an account? '}<Text style={{ color: '#FFFFFF', fontWeight: '600' }}>{mode === 'signin' ? 'Create an account' : 'Sign in'}</Text></Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B0B0B' },
  wrap: { paddingHorizontal: 24, alignItems: 'stretch' },
  logo: { width: 64, height: 64, alignSelf: 'center', marginBottom: 22 },
  title: { color: '#F4F4F5', fontSize: 28, fontWeight: '700', textAlign: 'center' },
  subtitle: { color: '#8E8E93', fontSize: 16, textAlign: 'center', marginTop: 8, marginBottom: 28, lineHeight: 22 },
  input: { backgroundColor: '#1A1A1C', borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: '#2E2E33', color: '#F4F4F5', fontSize: 17, paddingHorizontal: 16, height: 54, marginBottom: 12 },
  error: { color: '#FF6B6B', fontSize: 14, marginBottom: 10, textAlign: 'center' },
  notice: { color: '#A7F3C0', fontSize: 14, marginBottom: 10, textAlign: 'center' },
  primary: { backgroundColor: ACCENT, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  primaryText: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  switch: { alignSelf: 'center', marginTop: 22 },
  switchText: { color: '#8E8E93', fontSize: 15 },
});
