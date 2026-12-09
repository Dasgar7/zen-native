/**
 * Supabase client for chats. Auth now comes from the Zen server, so the client
 * reads our session JWT instead of managing its own session.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { SUPABASE_KEY, SUPABASE_URL } from './config';

let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { storage: AsyncStorage, persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  accessToken: async () => accessToken,
});

export type Thread = { id: string; title: string; updated_at: string; is_pinned: boolean | null };
