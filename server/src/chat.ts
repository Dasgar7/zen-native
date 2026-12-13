/**
 * Chat replies from Google Gemini. Free tier only, Node fetch and streams only,
 * so the reply flows to the app while Google is still writing it.
 *
 * If SMITH_URL is set, GNX Smith (our own llama.cpp server) answers instead.
 */

export type ChatMode = 'instant' | 'think';

/** A message as the app sends it: role plus text parts. */
export type ChatMessageInput = { role?: string; parts?: Array<{ type?: string; text?: string }> };

export type GeminiContent = { role: 'user' | 'model'; parts: Array<{ text: string }> };

/** The model behind each app mode. */
export const CHAT_MODELS: Record<ChatMode, string> = {
  instant: 'gemini-3.5-flash-lite',
  think: 'gemini-3.5-flash',
};

/** The Zen voice: short, clear, no filler. */
export function systemPrompt(name?: string): string {
  return [
    `You are GNX Smith, the AI assistant built by Genex, inside the Zen app${name ? `, talking to ${name}` : ''}.`,
    'If asked who you are or who made you, say you are GNX Smith, made by Genex.',
    'Answer short and clear. Do not add filler or repeat the question.',
    'Give steps only when the task needs steps.',
    'Write plain English unless the user writes another language, then answer in that language.',
  ].join(' ');
}

/** Turn the app's messages into Gemini contents. Empty parts and empty turns drop out. */
export function buildContents(messages: ChatMessageInput[]): GeminiContent[] {
  const out: GeminiContent[] = [];
  for (const message of messages) {
    const text = (message.parts || [])
      .filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => (part.text as string).trim())
      .filter(Boolean)
      .join('\n\n');
    if (!text) continue;
    const role: 'user' | 'model' = message.role === 'assistant' ? 'model' : 'user';
    const last = out[out.length - 1];
    if (last && last.role === role) {
      // Gemini expects turns to alternate, so same-role turns join into one.
      last.parts.push({ text });
    } else {
      out.push({ role, parts: [{ text }] });
    }
  }
  // A reply needs a user turn first.
  while (out.length && out[0]!.role !== 'user') out.shift();
  return out;
}

/** The URL for one streamed answer. The key stays in the query string of this call only. */
export const geminiUrl = (model: string, apiKey: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

/**
 * Ask Gemini and call `onDelta` for each piece of text as it arrives.
 * Throws on a bad answer; the caller turns that into one error event.
 */
export async function streamGemini(options: {
  apiKey: string;
  mode: ChatMode;
  systemInstruction: string;
  contents: GeminiContent[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
  /** Tests pass a fake; production uses the global fetch. */
  fetchImpl?: typeof fetch;
  /** Our own OpenAI-compatible server; overrides Gemini when set. */
  smithUrl?: string;
}): Promise<void> {
  const doFetch = options.fetchImpl ?? fetch;
  const smithBase = (options.smithUrl ?? process.env.SMITH_URL ?? '').trim().replace(/\/+$/, '');
  if (smithBase) return streamSmith({ ...options, base: smithBase, doFetch });
  const res = await doFetch(geminiUrl(CHAT_MODELS[options.mode], options.apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: options.systemInstruction }] },
      contents: options.contents,
    }),
    signal: options.signal,
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Gemini answered HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleLine = (line: string) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let event: any;
    try { event = JSON.parse(payload); } catch { return; }
    if (event?.error) throw new Error(`Gemini error: ${event.error.status || event.error.code || 'unknown'}`);
    const parts = event?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      // Thought parts are the model thinking, not the answer.
      if (part && typeof part.text === 'string' && !part.thought) options.onDelta(part.text);
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handleLine(buffer.trim());
}

/** Ask GNX Smith (llama.cpp OpenAI API) and stream its answer the same way. */
async function streamSmith(options: {
  base: string;
  systemInstruction: string;
  contents: GeminiContent[];
  onDelta: (text: string) => void;
  signal?: AbortSignal;
  doFetch: typeof fetch;
}): Promise<void> {
  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: options.systemInstruction },
  ];
  for (const turn of options.contents) {
    const text = turn.parts.map(p => p.text).join('\n\n').trim();
    if (!text) continue;
    messages.push({ role: turn.role === 'model' ? 'assistant' : 'user', content: text });
  }
  // The free server sleeps when it is idle. A 502 or 503 is it waking up, so wait and ask again.
  const body = JSON.stringify({ messages, stream: true, temperature: 0.7, max_tokens: 512 });
  let res = await options.doFetch(`${options.base}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal: options.signal,
  });
  for (let attempt = 0; attempt < 5 && (res.status === 502 || res.status === 503); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 8000));
    res = await options.doFetch(`${options.base}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: options.signal,
    });
  }
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Smith answered HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let event: any;
    try { event = JSON.parse(payload); } catch { return; }
    if (event?.error) throw new Error(`Smith error: ${event.error.message || 'unknown'}`);
    const delta = event?.choices?.[0]?.delta?.content;
    if (typeof delta === 'string' && delta) options.onDelta(delta);
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      handle(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) handle(buffer.trim());
}
