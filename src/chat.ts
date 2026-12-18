import { fetch as expoFetch } from 'expo/fetch';
import { API_BASE } from './env';
import type { ZenImage } from './imageapi';
import type { HtmlFile } from './HtmlCard';

export type Source = { url: string; title?: string; site?: string; logo?: string };
export type Attachment = { id: string; kind: 'image' | 'video' | 'file'; name: string; uri: string; mimeType: string; data?: string; text?: string };
export type BuildArtifact = { name: string; mime: string; content?: string; data?: string };
export type Step = { id: string; kind: 'search' | 'page'; status: string; query?: string; url?: string; title?: string };
export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  sources: Source[];
  steps: Step[];
  model?: string;
  upgrade?: boolean;
  error?: boolean;
  /** A picture that came back from the image route. */
  image?: ZenImage;
  /** A prompt that is still being painted. */
  pendingImage?: string;
  /** A picture made on the phone and sent into the chat. */
  sentImageUri?: string;
  /** Photos, videos and files the user attached to this message. */
  attachments?: Attachment[];
  /** Files Build mode delivered: a project zip or an SVG drawing. */
  artifacts?: BuildArtifact[];
  /** The short status line the model wrote for the screen, e.g. "Searching the web". */
  searchNote?: string;
  /** Short thinking lines of the process block. */
  thoughts?: string[];
  /** The web pages found for this answer (the process block shows them). */
  found?: Source[];
  /** How many pages were read for the answer. */
  readCount?: number;
  /** Seconds the thinking took, shown as "Thought for N seconds". */
  thoughtSeconds?: number;
  /** A full HTML page from the answer, for the preview card. */
  html?: HtmlFile;
  /** "Updating memory… <topic>" lines shown in the process block. */
  memoryUpdates?: string[];
  /** The answer stopped at the model's output limit; show a Continue button. */
  limited?: boolean;
};

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/** Convert stored UI message parts (from the database) into a native chat message. */
export function fromParts(id: string, role: string, parts: unknown): ChatMessage {
  const list = Array.isArray(parts) ? (parts as Array<Record<string, any>>) : [];
  const msg: ChatMessage = { id, role: role === 'user' ? 'user' : 'assistant', text: '', sources: [], steps: [] };
  for (const p of list) {
    if (p?.type === 'text' && typeof p.text === 'string') msg.text += (msg.text ? '\n\n' : '') + p.text;
    else if (p?.type === 'source-url' && typeof p.url === 'string') msg.sources.push({ url: p.url, title: p.title });
    else if (p?.type === 'data-research-step' && p.data) msg.steps.push(p.data as Step);
    else if (p?.type === 'data-model' && p.data?.model) msg.model = String(p.data.model);
    else if (p?.type === 'data-upgrade') msg.upgrade = true;
    else if (p?.type === 'data-image' && p.data?.id) msg.image = p.data as ZenImage;
  }
  return msg;
}

type Handlers = {
  onText: (delta: string) => void;
  onSource: (s: Source) => void;
  onStep: (s: Step) => void;
  onUpgrade: () => void;
  /** The search line that shows before the answer. */
  onStatus?: (text: string) => void;
  /** The complete list of pages, sent once the answer is done. */
  onSources?: (items: Source[]) => void;
  /** A full HTML page inside the answer, for the preview card. */
  onFile?: (file: HtmlFile) => void;
  /** One short thinking line of the process block. */
  onThought?: (text: string) => void;
  /** The web pages found, with the count, for the process block. */
  onFound?: (items: Source[], count: number) => void;
  /** How many pages were read, for the process block. */
  onRead?: (count: number) => void;
  /** True when the server saved both turns of this exchange. */
  onSaved?: (saved: boolean) => void;
  /** A memory line from the process block, e.g. "Updating memory… your game graphics taste". */
  onMemory?: (line: string, topic: string) => void;
  /** The answer hit the output limit even after continuing. */
  onLimit?: () => void;
  /** A file Build mode delivered (project zip or SVG). */
  onArtifact?: (artifact: BuildArtifact) => void;
};

/** Streams a reply from Zen's /api/chat (AI SDK UI message stream over SSE). */
export async function streamChat(opts: {
  token: string;
  threadId: string;
  mode: 'instant' | 'think' | 'build';
  history: ChatMessage[];
  signal: AbortSignal;
  /** A saved chat id; the server writes both messages into it. */
  chatId?: string;
  userMessageId?: string;
  assistantMessageId?: string;
} & Handlers) {
  const messages = opts.history
    .filter(m => (m.text.trim() || (m.attachments && m.attachments.length)) && !m.error)
    .map(m => {
      const parts: Array<Record<string, unknown>> = [];
      if (m.text.trim()) parts.push({ type: 'text', text: m.text });
      for (const a of m.attachments || []) {
        if (a.kind === 'file' && a.text) parts.push({ type: 'file', name: a.name, text: a.text });
        else if ((a.kind === 'image' || a.kind === 'video') && a.data) parts.push({ type: 'image', mimeType: a.mimeType, data: a.data, text: a.kind === 'video' ? `[Video: ${a.name}]` : `[Photo: ${a.name}]` });
      }
      return { id: m.id, role: m.role, parts };
    });
  // The screen must never spin forever: 30 s with no data stops the call, and
  // 2 minutes stops it in any case.
  const guard = new AbortController();
  let timedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const stopGuard = () => { timedOut = true; guard.abort(); };
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(stopGuard, 60_000);
  };
  const onAbort = () => guard.abort();
  if (opts.signal.aborted) onAbort();
  else opts.signal.addEventListener('abort', onAbort);
  armIdle();
  const hardTimer = setTimeout(stopGuard, 600_000);

  try {
    const res = await expoFetch(`${API_BASE}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${opts.token}` },
      body: JSON.stringify({
        messages,
        threadId: opts.threadId,
        mode: opts.mode,
        ...(opts.chatId ? { chatId: opts.chatId } : {}),
        ...(opts.userMessageId ? { userMessageId: opts.userMessageId } : {}),
        ...(opts.assistantMessageId ? { assistantMessageId: opts.assistantMessageId } : {}),
      }),
      signal: guard.signal,
    });
    if (!res.ok) {
      let message = `Zen couldn’t answer (error ${res.status}).`;
      try { const j = await res.json(); if (j?.error) message = j.error; } catch { /* ignore */ }
      throw new Error(message);
    }
    if (!res.body) throw new Error('Zen returned an empty response.');
    const reader = res.body.getReader();
    const decoder = makeDecoder();
    let buffer = '';
    const handle = (line: string) => {
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      let ev: Record<string, any>;
      try { ev = JSON.parse(payload); } catch { return; }
      switch (ev.type) {
        case 'text-delta': if (typeof ev.delta === 'string') opts.onText(ev.delta); break;
        case 'status': if (typeof ev.text === 'string') opts.onStatus?.(ev.text); break;
        case 'thought': if (typeof ev.text === 'string') opts.onThought?.(ev.text); break;
        case 'found':
          if (Array.isArray(ev.items)) {
            const items = (ev.items as Array<Record<string, any>>)
              .filter(item => item && typeof item.url === 'string')
              .map(item => ({ url: String(item.url), title: item.title, site: item.site, logo: item.logo }));
            opts.onFound?.(items, typeof ev.count === 'number' ? ev.count : items.length);
          }
          break;
        case 'read': if (typeof ev.count === 'number') opts.onRead?.(ev.count); break;
        case 'source':
          if (typeof ev.url === 'string') opts.onSource({ url: ev.url, title: ev.title, site: ev.site, logo: ev.logo });
          break;
        case 'sources':
          if (Array.isArray(ev.items)) {
            opts.onSources?.((ev.items as Array<Record<string, any>>)
              .filter(item => item && typeof item.url === 'string')
              .map(item => ({ url: String(item.url), title: item.title, site: item.site, logo: item.logo })));
          }
          break;
        case 'source-url': if (typeof ev.url === 'string') opts.onSource({ url: ev.url, title: ev.title }); break;
        case 'data-research-step': if (ev.data) opts.onStep(ev.data as Step); break;
        case 'file':
          if (typeof ev.content === 'string' && ev.content.length > 20) {
            opts.onFile?.({ name: typeof ev.name === 'string' ? ev.name : 'index.html', title: typeof ev.title === 'string' ? ev.title : 'index.html', content: ev.content });
          }
          break;
        case 'saved': opts.onSaved?.(Boolean(ev.saved)); break;
        case 'limit': opts.onLimit?.(); break;
        case 'artifact':
          if (typeof ev.name === 'string' && typeof ev.mime === 'string' && (typeof ev.content === 'string' || typeof ev.data === 'string')) {
            opts.onArtifact?.({ name: ev.name, mime: ev.mime, ...(typeof ev.content === 'string' ? { content: ev.content } : {}), ...(typeof ev.data === 'string' ? { data: ev.data } : {}) });
          }
          break;
        case 'memory':
          if (typeof ev.topic === 'string') {
            opts.onMemory?.(typeof ev.line === 'string' && ev.line ? ev.line : `Updating memory… ${ev.topic}`, ev.topic);
          }
          break;
        case 'data-upgrade': opts.onUpgrade(); break;
        case 'error': throw new Error(typeof ev.errorText === 'string' ? ev.errorText : 'Zen ran into a problem. Please try again.');
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      armIdle();
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        handle(line);
      }
    }
    if (buffer) handle(buffer);
  } catch (err) {
    if (timedOut && !opts.signal.aborted) throw new Error('Zen could not answer. Tap to try again.');
    throw err;
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    clearTimeout(hardTimer);
    opts.signal.removeEventListener('abort', onAbort);
  }
}

export function domainOf(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}
export const faviconOf = (url: string) => `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(domainOf(url))}`;

/** Streaming UTF-8 decoder; uses TextDecoder when available, otherwise a small fallback. */
function makeDecoder(): { decode: (b?: Uint8Array, o?: { stream?: boolean }) => string } {
  if (typeof (globalThis as any).TextDecoder === 'function') return new (globalThis as any).TextDecoder();
  let rest: number[] = [];
  return {
    decode(bytes?: Uint8Array) {
      const b = [...rest, ...(bytes ? Array.from(bytes) : [])];
      let out = ''; let i = 0;
      while (i < b.length) {
        const c = b[i];
        const len = c < 0x80 ? 1 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
        if (i + len > b.length) break;
        let cp = len === 1 ? c : c & (0xff >> (len + 1));
        for (let k = 1; k < len; k++) cp = (cp << 6) | (b[i + k] & 0x3f);
        out += String.fromCodePoint(cp);
        i += len;
      }
      rest = b.slice(i);
      return out;
    },
  };
}
