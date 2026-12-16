/**
 * Memories kept in Supabase (Postgres through its REST API), one account per row.
 *
 * The service role key stays on the server. Every query carries the signed-in
 * account id, and Row Level Security is on with no public policies, so one
 * account can never read or change another account's memory.
 */
import type { MemoryDraft, MemorySource, MemoryView } from './memory.js';

type MemoryRow = {
  id: string;
  user_id: string;
  topic: string;
  text: string;
  source: MemorySource;
  weight: number;
  count: number;
  created_at: string;
  updated_at: string;
};

export type MemoryConfig = { url?: string; serviceRoleKey?: string } | null;

export class MemoryError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = encodeURIComponent;
const norm = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
const SELECT = 'id,user_id,topic,text,source,weight,count,created_at,updated_at';

const toView = (row: MemoryRow): MemoryView => ({
  id: row.id,
  topic: row.topic,
  text: row.text,
  source: row.source,
  weight: Number(row.weight) || 1,
  count: Number(row.count) || 1,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export class MemoryStore {
  private readonly url?: string;
  private readonly key?: string;

  constructor(
    cfg: MemoryConfig,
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
    if (!this.url || !this.key) throw new MemoryError(503, 'Memory storage is not configured.');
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
      throw new MemoryError(503, `Memory storage did not answer: ${reason}`);
    }
    const text = await res.text();
    if (!res.ok) throw new MemoryError(res.status, `Memory storage answered HTTP ${res.status}: ${text.slice(0, 200)}`);
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new MemoryError(502, 'Memory storage sent an answer that is not JSON.');
    }
  }

  /** This account's memories, strongest first. */
  async list(userId: string, limit = 12): Promise<MemoryView[]> {
    const rows = await this.request<MemoryRow[]>(
      `memories?select=${SELECT}&user_id=eq.${enc(userId)}&order=weight.desc,updated_at.desc&limit=${Math.max(1, Math.min(100, limit))}`,
    );
    return (rows || []).map(toView);
  }

  /** Add one memory, or raise the weight of the same memory when the signal repeats. */
  async remember(userId: string, draft: MemoryDraft): Promise<{ memory: MemoryView; updated: boolean }> {
    const topic = draft.topic.trim().slice(0, 80);
    const text = draft.text.trim().slice(0, 240);
    if (!topic || !text) throw new MemoryError(400, 'A memory needs a topic and a sentence.');
    const existing = await this.request<MemoryRow[]>(
      `memories?select=${SELECT}&user_id=eq.${enc(userId)}&topic=eq.${enc(topic)}`,
    );
    const same = (existing || []).find(row => norm(row.text) === norm(text));
    if (same) {
      const rows = await this.request<MemoryRow[]>(`memories?id=eq.${same.id}&user_id=eq.${enc(userId)}`, {
        method: 'PATCH',
        body: { weight: (Number(same.weight) || 1) + 1, count: (Number(same.count) || 1) + 1, updated_at: new Date().toISOString() },
        prefer: 'return=representation',
      });
      if (!rows?.length) throw new MemoryError(404, 'Memory not found.');
      return { memory: toView(rows[0]!), updated: true };
    }
    const rows = await this.request<MemoryRow[]>('memories', {
      method: 'POST',
      body: { user_id: userId, topic, text, source: draft.source },
      prefer: 'return=representation',
    });
    if (!rows?.length) throw new MemoryError(502, 'Memory storage did not return the new memory.');
    return { memory: toView(rows[0]!), updated: false };
  }

  /** Delete one memory of this account. Another account's memory is "not found". */
  async remove(userId: string, id: string): Promise<void> {
    if (!UUID.test(id)) throw new MemoryError(404, 'Memory not found.');
    const rows = await this.request<MemoryRow[]>(`memories?id=eq.${id}&user_id=eq.${enc(userId)}&select=id`, {
      method: 'DELETE',
      prefer: 'return=representation',
    });
    if (!rows?.length) throw new MemoryError(404, 'Memory not found.');
  }
}
