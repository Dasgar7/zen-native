/**
 * Local chat cache and retry queue.
 *
 * Every chat and message is kept on the phone first, per account, so the list
 * and history show at once and survive an offline start. A chat or message the
 * server has not accepted yet stays in the outbox with a "not saved yet" mark
 * and is sent again until it succeeds. The server holds the real history in
 * Supabase; the cache is replaced by the server list whenever it loads.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, appendMessage, createChat } from './api';
import type { ChatMessage, Source } from './chat';
import type { HtmlFile } from './HtmlCard';
import type { ZenImage } from './imageapi';

export type Chat = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  /** Pinned chats stay at the top of the sidebar list. */
  pinned?: boolean;
  /** True while the chat or one of its messages is still waiting to be saved on the server. */
  pending?: boolean;
};

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, any>;
  createdAt: string;
};

export type OutboxItem = { chatId: string; message: StoredMessage };
export type ChatCache = {
  chats: Chat[];
  messages: Record<string, StoredMessage[]>;
  outbox: OutboxItem[];
};

const keyFor = (uid: string) => `zen.chats.v1.${uid}`;

export function titleFromText(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
}

const sourcesOf = (value: unknown): Source[] =>
  Array.isArray(value) ? value.filter((x: any) => x && typeof x.url === 'string') : [];

/** The phone copy of a message, with everything the process card needs in meta. */
export function storedFromMessage(m: ChatMessage, createdAt = new Date().toISOString()): StoredMessage {
  const meta: Record<string, any> = {};
  if (m.thoughts?.length) meta.thoughts = m.thoughts;
  if (m.found?.length) meta.found = m.found;
  if (m.sources?.length) meta.sources = m.sources;
  if (m.readCount !== undefined) meta.readCount = m.readCount;
  if (m.thoughtSeconds !== undefined) meta.thoughtSeconds = m.thoughtSeconds;
  if (m.searchNote) meta.searchNote = m.searchNote;
  if (m.memoryUpdates?.length) meta.memoryUpdates = m.memoryUpdates;
  if (m.html) meta.html = m.html;
  if (m.image) meta.image = m.image;
  if (m.artifacts?.length) meta.artifacts = m.artifacts;
  if (m.upgrade) meta.upgrade = true;
  if (m.error) meta.error = true;
  return { id: m.id, role: m.role, content: m.text, meta, createdAt };
}

/** Turn a saved message back into the message the chat screen shows. */
export function messageFromStored(s: StoredMessage): ChatMessage {
  const meta = s.meta && typeof s.meta === 'object' ? s.meta : {};
  const msg: ChatMessage = {
    id: s.id,
    role: s.role === 'user' ? 'user' : 'assistant',
    text: s.content || '',
    sources: sourcesOf(meta.sources),
    steps: [],
  };
  if (Array.isArray(meta.thoughts)) {
    const thoughts = meta.thoughts.filter((x: unknown): x is string => typeof x === 'string' && Boolean(x));
    if (thoughts.length) msg.thoughts = thoughts;
  }
  const found = sourcesOf(meta.found);
  if (found.length) msg.found = found;
  if (typeof meta.readCount === 'number') msg.readCount = meta.readCount;
  if (typeof meta.thoughtSeconds === 'number') msg.thoughtSeconds = meta.thoughtSeconds;
  if (typeof meta.searchNote === 'string' && meta.searchNote) msg.searchNote = meta.searchNote;
  if (Array.isArray(meta.memoryUpdates)) {
    const updates = meta.memoryUpdates.filter((x: unknown): x is string => typeof x === 'string' && Boolean(x));
    if (updates.length) msg.memoryUpdates = updates;
  }
  if (meta.html && typeof meta.html.content === 'string') msg.html = meta.html as HtmlFile;
  if (meta.image && typeof meta.image === 'object') msg.image = meta.image as ZenImage;
  if (Array.isArray(meta.artifacts)) msg.artifacts = meta.artifacts.filter((a: any) => a && typeof a.name === 'string' && typeof a.mime === 'string');
  if (meta.upgrade) msg.upgrade = true;
  if (meta.error) msg.error = true;
  return msg;
}

const emptyCache = (): ChatCache => ({ chats: [], messages: {}, outbox: [] });

export async function loadCache(uid: string): Promise<ChatCache> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(uid));
    if (!raw) return emptyCache();
    const parsed = JSON.parse(raw) as Partial<ChatCache>;
    return {
      chats: Array.isArray(parsed.chats) ? parsed.chats : [],
      messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : {},
      outbox: Array.isArray(parsed.outbox) ? parsed.outbox : [],
    };
  } catch {
    return emptyCache();
  }
}

let writeChain: Promise<unknown> = Promise.resolve();

/** Read, change and write the cache for one account in order, so two saves never overwrite each other. */
export function mutateCache<T>(uid: string, fn: (cache: ChatCache) => T | Promise<T>): Promise<T> {
  const run = writeChain.then(async () => {
    const cache = await loadCache(uid);
    const result = await fn(cache);
    try {
      await AsyncStorage.setItem(keyFor(uid), JSON.stringify(cache));
    } catch {
      /* Storage full or unavailable: the screen still keeps the data in memory. */
    }
    return result;
  });
  writeChain = run.catch(() => undefined);
  return run;
}

/** Put a message in the retry queue and mark its chat "not saved yet". The same message id replaces an older copy. */
export function queueMessageInCache(cache: ChatCache, chatId: string, message: StoredMessage): void {
  const rest = cache.outbox.filter(o => !(o.chatId === chatId && o.message.id === message.id));
  cache.outbox = [...rest, { chatId, message }];
  const row = cache.chats.find(t => t.id === chatId);
  if (row) {
    row.pending = true;
    row.updatedAt = new Date().toISOString();
  }
}

/** Give a local chat its server id, moving its messages and queued items across. It stays pending until the queue is sent. */
export function remapChatInCache(cache: ChatCache, localId: string, serverChat: Omit<Chat, 'pending'>): void {
  const row = cache.chats.find(t => t.id === localId);
  if (row) {
    row.id = serverChat.id;
    row.title = serverChat.title || row.title;
    row.createdAt = serverChat.createdAt || row.createdAt;
    row.updatedAt = serverChat.updatedAt || row.updatedAt;
    row.archived = Boolean(serverChat.archived);
    row.pending = true;
  } else {
    cache.chats.unshift({ ...serverChat, pending: true });
  }
  if (cache.messages[localId]) {
    cache.messages[serverChat.id] = cache.messages[localId]!;
    delete cache.messages[localId];
  }
  cache.outbox = cache.outbox.map(o => (o.chatId === localId ? { ...o, chatId: serverChat.id } : o));
}

/**
 * Send the retry queue to the server: first create chats that exist only on the
 * phone, then append every queued message. Stops at the first network or server
 * failure, so the rest stays queued for the next try.
 */
export async function flushOutbox(uid: string, token: string): Promise<{ changed: boolean; remapped: Record<string, string> }> {
  const result = { changed: false, remapped: {} as Record<string, string> };
  const localChats = await mutateCache(uid, c =>
    c.chats.filter(t => t.id.startsWith('local-')).map(t => ({ id: t.id, title: t.title })));
  for (const local of localChats) {
    let chat;
    try {
      chat = (await createChat(token, local.title)).chat;
    } catch {
      return result;
    }
    await mutateCache(uid, c => remapChatInCache(c, local.id, chat));
    result.changed = true;
    result.remapped[local.id] = chat.id;
  }
  for (let i = 0; i < 300; i++) {
    const next = await mutateCache(uid, c =>
      (c.outbox[0] ? { chatId: c.outbox[0]!.chatId, message: c.outbox[0]!.message } : null));
    if (!next) break;
    if (next.chatId.startsWith('local-')) break;
    try {
      await appendMessage(token, next.chatId, next.message);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 400 || err.status === 422)) {
        // The chat is gone or the server refused the message: drop it so the queue does not stick.
        await mutateCache(uid, c => {
          c.outbox = c.outbox.filter(o => !(o.chatId === next.chatId && o.message.id === next.message.id));
        });
        result.changed = true;
        continue;
      }
      return result;
    }
    await mutateCache(uid, c => {
      c.outbox = c.outbox.filter(o => !(o.chatId === next.chatId && o.message.id === next.message.id));
      const row = c.chats.find(t => t.id === next.chatId);
      if (row && !c.outbox.some(o => o.chatId === next.chatId)) row.pending = false;
    });
    result.changed = true;
  }
  return result;
}
