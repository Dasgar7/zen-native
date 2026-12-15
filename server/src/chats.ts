/**
 * Chats and messages kept in Supabase (Postgres through its REST API).
 *
 * The service role key stays on the server. Every query carries the signed-in
 * account id, so one account can never read or change another account's rows.
 * Row Level Security is on for all three tables, with no public policies, so
 * the anon key cannot touch them at all.
 */

export type ChatRow = { id: string; user_id: string; title: string; created_at: string; updated_at: string; archived: boolean };
export type MessageRow = { id: string; chat_id: string; role: 'user' | 'assistant'; content: string; meta: Record<string, unknown> | null; created_at: string };

export type ChatView = { id: string; title: string; createdAt: string; updatedAt: string; archived: boolean };
export type MessageView = { id: string; role: 'user' | 'assistant'; content: string; meta: Record<string, unknown>; createdAt: string };

export type ChatUser = {
  id: string;
  phone?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  avatarData?: string;
  providers?: string[];
  provider?: string;
};

export type NewMessage = {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  meta?: Record<string, unknown>;
  createdAt?: string;
};

export type ChatConfig = { url?: string; serviceRoleKey?: string } | null;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a chat id that Postgres will accept as a uuid. */
export const isChatId = (id: string | undefined | null): id is string => Boolean(id && UUID.test(id));

export class ChatStoreError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const titleFromText = (text: string): string => {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean;
};

const enc = (value: string) => encodeURIComponent(value);

const toChat = (row: ChatRow): ChatView => ({
  id: row.id,
  title: row.title,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  archived: Boolean(row.archived),
});

const toMessage = (row: MessageRow): MessageView => ({
  id: row.id,
  role: row.role,
  content: row.content,
  meta: row.meta && typeof row.meta === 'object' ? row.meta : {},
  createdAt: row.created_at,
});

export class ChatStore {
  private readonly url?: string;
  private readonly key?: string;

  constructor(
    cfg: ChatConfig,
    private readonly warn: (message: string) => void = () => undefined,
    private readonly timeoutMs = 6000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.url = cfg?.url ? cfg.url.replace(/\/+$/, '') : undefined;
    this.key = cfg?.serviceRoleKey || undefined;
  }

  get configured(): boolean {
    return Boolean(this.url && this.key);
  }

  private async request<T>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
    if (!this.url || !this.key) throw new ChatStoreError(503, 'Chat storage is not configured.');
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}/rest/v1/${path}`, {
        method: init.method || 'GET',
        headers: {
          apikey: this.key,
          Authorization: `Bearer ${this.key}`,
          'Content-Type': 'application/json',
          ...(init.prefer ? { Prefer: init.prefer } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new ChatStoreError(503, `Chat storage did not answer: ${reason}`);
    }
    const text = await res.text();
    if (!res.ok) {
      throw new ChatStoreError(res.status, `Chat storage answered HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ChatStoreError(502, 'Chat storage sent an answer that is not JSON.');
    }
  }

  /** Copy the account and profile into the users table. Missing fields keep their old value. */
  async ensureUser(user: ChatUser): Promise<void> {
    const body: Record<string, unknown> = { id: user.id, updated_at: new Date().toISOString() };
    if (user.phone !== undefined) body.phone = user.phone;
    if (user.email !== undefined) body.email = user.email;
    if (user.name !== undefined) body.name = user.name;
    if (user.avatarUrl !== undefined) body.avatar_url = user.avatarUrl;
    if (user.avatarData !== undefined) body.avatar_data = user.avatarData;
    if (user.provider !== undefined) body.provider = user.provider;
    if (user.providers !== undefined) body.providers = user.providers;
    await this.request('users?on_conflict=id', {
      method: 'POST',
      body,
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
  }

  async createChat(userId: string, input: { title?: string } = {}): Promise<ChatView> {
    const title = (input.title || '').trim().slice(0, 80) || 'New chat';
    const rows = await this.request<ChatRow[]>('chats', {
      method: 'POST',
      body: { user_id: userId, title },
      prefer: 'return=representation',
    });
    if (!rows?.length) throw new ChatStoreError(502, 'Chat storage did not return the new chat.');
    return toChat(rows[0]!);
  }

  async listChats(userId: string, opts: { includeArchived?: boolean } = {}): Promise<ChatView[]> {
    const archived = opts.includeArchived ? '' : '&archived=eq.false';
    const rows = await this.request<ChatRow[]>(
      `chats?select=id,user_id,title,created_at,updated_at,archived&user_id=eq.${enc(userId)}${archived}&order=updated_at.desc`,
    );
    return (rows || []).map(toChat);
  }

  /** The chat only when this account owns it. */
  async findChat(userId: string, chatId: string): Promise<ChatView | null> {
    if (!isChatId(chatId)) return null;
    const rows = await this.request<ChatRow[]>(
      `chats?select=id,user_id,title,created_at,updated_at,archived&id=eq.${chatId}&user_id=eq.${enc(userId)}&limit=1`,
    );
    return rows?.[0] ? toChat(rows[0]) : null;
  }

  async getChat(userId: string, chatId: string): Promise<ChatView> {
    const chat = await this.findChat(userId, chatId);
    if (!chat) throw new ChatStoreError(404, 'Chat not found.');
    return chat;
  }

  async renameChat(userId: string, chatId: string, patch: { title?: string; archived?: boolean }): Promise<ChatView> {
    if (!isChatId(chatId)) throw new ChatStoreError(404, 'Chat not found.');
    const body: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.title !== undefined) body.title = patch.title.trim().slice(0, 80) || 'New chat';
    if (patch.archived !== undefined) body.archived = Boolean(patch.archived);
    const rows = await this.request<ChatRow[]>(`chats?id=eq.${chatId}&user_id=eq.${enc(userId)}`, {
      method: 'PATCH',
      body,
      prefer: 'return=representation',
    });
    if (!rows?.length) throw new ChatStoreError(404, 'Chat not found.');
    return toChat(rows[0]!);
  }

  async deleteChat(userId: string, chatId: string): Promise<void> {
    if (!isChatId(chatId)) return;
    // Messages go with the chat through ON DELETE CASCADE.
    await this.request(`chats?id=eq.${chatId}&user_id=eq.${enc(userId)}`, { method: 'DELETE', prefer: 'return=minimal' });
  }

  async listMessages(userId: string, chatId: string): Promise<MessageView[]> {
    await this.getChat(userId, chatId);
    const rows = await this.request<MessageRow[]>(
      `messages?select=id,chat_id,role,content,meta,created_at&chat_id=eq.${chatId}&order=created_at.asc,id.asc`,
    );
    return (rows || []).map(toMessage);
  }

  /** Move the chat's updated time, and give an untitled chat its first line. */
  private async touchChat(chat: ChatView, userId: string, firstUserText?: string): Promise<void> {
    const body: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const untitled = !chat.title || chat.title === 'New chat';
    if (untitled && firstUserText && firstUserText.trim()) body.title = titleFromText(firstUserText);
    try {
      await this.request(`chats?id=eq.${chat.id}&user_id=eq.${enc(userId)}`, { method: 'PATCH', body, prefer: 'return=minimal' });
    } catch (err) {
      this.warn(`Chat touch failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Append one message to a chat this account owns. The same id updates, so a retry is safe. */
  async appendMessage(userId: string, chatId: string, msg: NewMessage): Promise<{ message: MessageView; chat: ChatView | null }> {
    const chat = await this.getChat(userId, chatId);
    const content = msg.content ?? '';
    const row: Record<string, unknown> = {
      chat_id: chat.id,
      role: msg.role === 'user' ? 'user' : 'assistant',
      content,
      meta: msg.meta && typeof msg.meta === 'object' ? msg.meta : {},
    };
    if (msg.id) row.id = String(msg.id).slice(0, 80);
    if (msg.createdAt) row.created_at = msg.createdAt;
    const saved = await this.request<MessageRow[]>('messages?on_conflict=id', {
      method: 'POST',
      body: row,
      prefer: 'resolution=merge-duplicates,return=representation',
    });
    await this.touchChat(chat, userId, msg.role === 'user' ? content : undefined);
    return { message: saved?.[0] ? toMessage(saved[0]) : { id: String(row.id || ''), role: row.role as 'user' | 'assistant', content, meta: row.meta as Record<string, unknown>, createdAt: new Date().toISOString() }, chat };
  }

  /**
   * Save the user turn and the answer together, for /api/chat.
   * Returns false when the chat does not belong to this account or storage failed.
   */
  async saveExchange(userId: string, chatId: string, userMsg: NewMessage, assistantMsg: NewMessage | null): Promise<boolean> {
    try {
      const chat = await this.getChat(userId, chatId);
      const rows: Array<Record<string, unknown>> = [{
        ...(userMsg.id ? { id: String(userMsg.id).slice(0, 80) } : {}),
        chat_id: chat.id,
        role: 'user',
        content: userMsg.content,
        meta: userMsg.meta || {},
        ...(userMsg.createdAt ? { created_at: userMsg.createdAt } : {}),
      }];
      if (assistantMsg) {
        rows.push({
          ...(assistantMsg.id ? { id: String(assistantMsg.id).slice(0, 80) } : {}),
          chat_id: chat.id,
          role: 'assistant',
          content: assistantMsg.content,
          meta: assistantMsg.meta || {},
          ...(assistantMsg.createdAt ? { created_at: assistantMsg.createdAt } : {}),
        });
      }
      await this.request('messages?on_conflict=id', {
        method: 'POST',
        body: rows,
        prefer: 'resolution=merge-duplicates,return=minimal',
      });
      await this.touchChat(chat, userId, userMsg.content);
      return true;
    } catch (err) {
      this.warn(`Chat save failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }
}
