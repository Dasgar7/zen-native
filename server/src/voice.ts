/**
 * Voice messages for Zen voice mode.
 *
 * The app records a short clip and posts it here as base64. The server asks
 * Gemini (free tier, audio input) for the words and sends back only the text.
 * The app then sends that text into the normal chat path, so the answer gets
 * the same prompt and the same search step as a typed question.
 */
import type { FastifyInstance } from 'fastify';
import type { Env } from './env.js';
import { verifySession } from './token.js';

type VoiceLog = { warn: (m: string) => void };

const VOICE_MODEL = 'gemini-3.5-flash-lite';

/** Gemini takes m4a as audio/mp4; keep the rest as it comes. */
const geminiMime = (mime: string) => (mime === 'audio/m4a' || mime === 'audio/x-m4a' ? 'audio/mp4' : mime);

export function registerVoiceRoutes(app: FastifyInstance, env: Env, log: VoiceLog): void {
  // Turn one recording into text. Needs a signed in user, like /api/chat.
  app.post('/api/voice', { bodyLimit: 8 * 1024 * 1024 }, async (request, reply) => {
    const header = request.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    if (!token) return reply.status(401).send({ error: 'Sign in first.' });
    const claims = await verifySession(env, token);
    if (!claims) return reply.status(401).send({ error: 'Your session expired. Sign in again.' });
    if (!env.geminiApiKey) return reply.status(503).send({ error: 'Voice is not configured yet.' });

    const body = (request.body || {}) as Record<string, unknown>;
    const audio = typeof body.audio === 'string' ? body.audio.replace(/^data:[^,]+,/, '') : '';
    const rawMime = typeof body.mime === 'string' ? body.mime.toLowerCase() : '';
    const mime = /^audio\/[a-z0-9.+-]+$/.test(rawMime) ? rawMime : 'audio/mp4';
    if (!audio) return reply.status(400).send({ error: 'Send the recording.' });
    if (audio.length > 7_000_000) return reply.status(413).send({ error: 'That recording is too long. Keep it under a minute.' });

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${VOICE_MODEL}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            contents: [{
              role: 'user',
              parts: [
                { inlineData: { mimeType: geminiMime(mime), data: audio } },
                { text: 'Transcribe this voice message exactly, in the language the person speaks. Reply with only the transcript text. No notes, no quotes, no extra words.' },
              ],
            }],
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );
      if (!res.ok) {
        log.warn(`Voice transcription failed: HTTP ${res.status}`);
        return reply.status(502).send({ error: 'Zen could not hear that. Try again.' });
      }
      const json = await res.json() as any;
      const parts = json?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts)
        ? parts.map((part: any) => (typeof part?.text === 'string' && !part.thought ? part.text : '')).join('').trim()
        : '';
      if (!text) return reply.status(422).send({ error: 'Zen did not catch any words. Try again.' });
      return reply.send({ text: text.slice(0, 2000) });
    } catch (err) {
      log.warn(`Voice transcription failed: ${err instanceof Error ? err.message : String(err)}`);
      return reply.status(502).send({ error: 'Zen could not hear that. Try again.' });
    }
  });
}
