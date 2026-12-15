/**
 * Voice helpers for Zen voice mode. The recording is made on the phone with
 * expo-audio, sent to our own server (POST /api/voice), and the server asks
 * Gemini for the words. Speech out uses expo-speech on the device: both are
 * free, with no paid speech service.
 */
import * as FileSystem from 'expo-file-system/legacy';
import { API_BASE } from './env';

/** Read a recorded file as base64, the shape the server expects. */
export async function recordingToBase64(uri: string): Promise<string> {
  const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
  if (!base64) throw new Error('The recording is empty. Try again.');
  return base64;
}

/** Turn one recording into text through our server. */
export async function transcribe(token: string, base64: string, mime = 'audio/m4a'): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/voice`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ audio: base64, mime }),
      signal: controller.signal,
    });
  } catch {
    throw new Error('Zen could not hear that. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
  const json = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
  if (!res.ok) throw new Error((json && typeof json.error === 'string' && json.error) || 'Zen could not hear that. Try again.');
  const text = json && typeof json.text === 'string' ? json.text.trim() : '';
  if (!text) throw new Error('Zen did not catch any words. Try again.');
  return text;
}

/** Russian words get the Russian voice, everything else English. */
export function voiceFor(text: string): string {
  return /[\u0400-\u04FF]/.test(text) ? 'ru-RU' : 'en-US';
}

/** The answer as speech: code blocks become words, markdown marks go away. */
export function speechText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' code block ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[(?:Source|sources)[^\]]*\]/gi, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[#*_>|]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
