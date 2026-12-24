/**
 * Server-side Genex admin chat commands.
 *
 * Authorization is checked against public.genex_profiles with the service role
 * key. The iOS app does not need a rebuild: admins type in the existing chat.
 */
import type { Env } from './env.js';

export type AdminActor = {
  id: string;
  email?: string;
  name?: string;
};

export type GenexRole = 'user' | 'admin' | 'super_admin';

export type GenexProfile = {
  id: string;
  email: string | null;
  full_name: string | null;
  username: string | null;
  role: GenexRole;
  is_blocked: boolean;
  blocked_at: string | null;
  created_at: string | null;
};

export type MergedUser = {
  id: string;
  email: string;
  name: string;
  username: string;
  role: GenexRole;
  blocked: boolean;
  projects: string[];
  createdAt: string;
};

export type AdminCommand =
  | { kind: 'list' }
  | { kind: 'help' }
  | { kind: 'block'; target: string }
  | { kind: 'unblock'; target: string }
  | { kind: 'rename'; target: string; name: string }
  | { kind: 'delete'; target: string }
  | { kind: 'confirm-delete'; email: string }
  | { kind: 'promote'; target: string }
  | { kind: 'demote'; target: string }
  | { kind: 'unknown' };

export type ParsedAdminMessage = {
  explicit: boolean;
  command: AdminCommand | null;
};

export type AdminAccess = {
  admin: boolean;
  blocked: boolean;
  role: GenexRole;
  profile: GenexProfile | null;
};

type AuthUser = {
  id: string;
  email?: string | null;
  created_at?: string;
  banned_until?: string | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
};

type PendingDelete = {
  targetId: string;
  email: string;
  name: string;
  expiresAt: number;
};

type AdminLog = { warn: (message: string) => void };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/i;
const ADMIN_ROLES = new Set<GenexRole>(['admin', 'super_admin']);
const PROJECTS = ['genex', 'lurk', 'zen', 'worter'] as const;
const DELETE_TTL_MS = 5 * 60 * 1000;
const BAN_DURATION = '876000h';

const enc = encodeURIComponent;
const lower = (value: string | null | undefined) => (value || '').trim().toLowerCase();
const trimUrl = (value?: string) => (value || '').replace(/\/+$/, '');
const escapeLike = (value: string) => value.replace(/[%_\\]/g, '\\$&');

const asRole = (value: unknown): GenexRole =>
  value === 'admin' || value === 'super_admin' ? value : 'user';

const metaString = (meta: Record<string, unknown> | null | undefined, key: string): string => {
  const value = meta?.[key];
  return typeof value === 'string' ? value.trim() : '';
};

/** Whole-message command parser. Extra words keep a normal chat question in chat. */
export function parseAdminCommand(raw: string): ParsedAdminMessage {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return { explicit: false, command: null };

  const explicit = /^\/admin(?:\s|$)/i.test(text);
  const body = explicit ? text.replace(/^\/admin\s*/i, '').trim() : text;
  if (explicit && !body) return { explicit: true, command: { kind: 'help' } };

  const command = parseBody(body, explicit);
  if (command) return { explicit, command };
  if (explicit) return { explicit: true, command: { kind: 'unknown' } };
  return { explicit: false, command: null };
}

function parseBody(body: string, explicit: boolean): AdminCommand | null {
  const text = body.replace(/[?!.]+$/g, '').trim();
  if (!text) return explicit ? { kind: 'help' } : null;

  if (/^(?:help|commands)$/i.test(text) && explicit) return { kind: 'help' };

  if (/^(?:please\s+)?(?:send me my users|show(?: me)?(?: all)?(?: my)? users|list(?: all)?(?: my)? users|my users|all users)$/i.test(text)) {
    return { kind: 'list' };
  }
  if (explicit && /^(?:users|list(?: users)?|show(?: users)?)$/i.test(text)) return { kind: 'list' };

  const confirm = text.match(/^(?:please\s+)?confirm delete(?: user)?\s+(.+)$/i);
  if (confirm?.[1]) return { kind: 'confirm-delete', email: confirm[1].trim() };

  const rename = text.match(/^(?:please\s+)?rename(?: user)?\s+(.+?)\s+to\s+(.+)$/i);
  if (rename?.[1] && rename[2]) return { kind: 'rename', target: rename[1].trim(), name: rename[2].trim() };

  const block = text.match(/^(?:please\s+)?block(?: user)?\s+(.+)$/i);
  if (block?.[1]) return { kind: 'block', target: block[1].trim() };

  const unblock = text.match(/^(?:please\s+)?unblock(?: user)?\s+(.+)$/i);
  if (unblock?.[1]) return { kind: 'unblock', target: unblock[1].trim() };

  const del = text.match(/^(?:please\s+)?delete(?: user)?\s+(.+)$/i);
  if (del?.[1]) return { kind: 'delete', target: del[1].trim() };

  const promoteMake = text.match(/^(?:please\s+)?make(?: user)?\s+(.+?)\s+(?:an?\s+)?admin$/i);
  if (promoteMake?.[1]) return { kind: 'promote', target: promoteMake[1].trim() };

  const promote = text.match(/^(?:please\s+)?promote(?: user)?\s+(.+?)(?:\s+to admin)?$/i);
  if (promote?.[1]) return { kind: 'promote', target: promote[1].trim() };

  const demoteFrom = text.match(/^(?:please\s+)?remove admin(?: role)? from(?: user)?\s+(.+)$/i);
  if (demoteFrom?.[1]) return { kind: 'demote', target: demoteFrom[1].trim() };

  const demote = text.match(/^(?:please\s+)?demote(?: user)?\s+(.+)$/i);
  if (demote?.[1]) return { kind: 'demote', target: demote[1].trim() };

  return null;
}

export function formatUserList(users: MergedUser[]): string {
  if (!users.length) return 'There are no Genex users yet.';
  const lines = [`**Genex users** (${users.length})`, ''];
  users.forEach((user, index) => {
    const name = user.name || user.username || user.email || user.id;
    const email = user.email || 'no email';
    const projects = user.projects.length ? user.projects.join(', ') : 'none';
    const signed = user.createdAt ? user.createdAt.slice(0, 10) : 'unknown';
    lines.push(`${index + 1}. **${name}** — ${email}`);
    lines.push(`   Role: ${user.role} · Status: ${user.blocked ? 'blocked' : 'active'} · Projects: ${projects} · Signed up: ${signed}`);
  });
  return lines.join('\n');
}

export const ADMIN_HELP = [
  '**Admin commands**',
  '',
  '- `list users` / `show all users` / `send me my users`',
  '- `block user@example.com` / `unblock user@example.com`',
  '- `rename user@example.com to Alex`',
  '- `make user@example.com admin` / `remove admin from user@example.com`',
  '- `delete user user@example.com`, then `confirm delete user@example.com` within 5 minutes',
  '',
  'You can also start a command with `/admin`.',
].join('\n');

export const ADMIN_REQUIRED = 'Admin access is required for that command.';

export class AdminCommandService {
  private readonly pending = new Map<string, PendingDelete>();
  private readonly url?: string;
  private readonly key?: string;

  constructor(
    private readonly env: Pick<Env, 'supabaseUrl' | 'supabaseServiceRoleKey' | 'genexAdminEmails'>,
    private readonly log: AdminLog = { warn: () => undefined },
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = () => Date.now(),
    private readonly timeoutMs = 8000,
  ) {
    this.url = env.supabaseUrl ? trimUrl(env.supabaseUrl) : undefined;
    this.key = env.supabaseServiceRoleKey || undefined;
  }

  get configured(): boolean {
    return Boolean(this.url && this.key);
  }

  hasPendingDelete(adminId: string): boolean {
    this.sweep();
    return this.pending.has(adminId);
  }

  /** True when this account should be refused with HTTP 403. */
  async isBlocked(actor: AdminActor): Promise<boolean> {
    const access = await this.lookupAccess(actor);
    return access.blocked;
  }

  async lookupAccess(actor: AdminActor): Promise<AdminAccess> {
    const profile = await this.findProfileForActor(actor);
    const blocked = Boolean(profile?.is_blocked);
    const email = lower(actor.email || profile?.email);
    const envAdmin = Boolean(email && (this.env.genexAdminEmails || []).includes(email));
    const role = asRole(profile?.role);
    const admin = !blocked && ((ADMIN_ROLES.has(role) && profile?.is_blocked === false) || envAdmin);
    return { admin, blocked, role: envAdmin && role === 'user' ? 'admin' : role, profile };
  }

  /**
   * Run one admin command. The caller must already have checked that the actor
   * is an admin, except for the public parse/authorize helpers.
   */
  async run(actor: AdminActor, command: AdminCommand): Promise<string> {
    if (!this.configured) return 'User management is not configured on this server yet.';
    const access = await this.lookupAccess(actor);
    if (!access.admin) return ADMIN_REQUIRED;

    switch (command.kind) {
      case 'help':
      case 'unknown':
        return command.kind === 'unknown'
          ? `I did not recognise that admin command.\n\n${ADMIN_HELP}`
          : ADMIN_HELP;
      case 'list':
        return formatUserList(await this.listUsers());
      case 'block':
        return this.setBlocked(actor, access, command.target, true);
      case 'unblock':
        return this.setBlocked(actor, access, command.target, false);
      case 'rename':
        return this.renameUser(command.target, command.name);
      case 'promote':
        return this.setRole(actor, access, command.target, 'admin');
      case 'demote':
        return this.setRole(actor, access, command.target, 'user');
      case 'delete':
        return this.beginDelete(actor, access, command.target);
      case 'confirm-delete':
        return this.confirmDelete(actor, command.email);
    }
  }

  private sweep() {
    const now = this.now();
    for (const [id, pending] of this.pending) {
      if (pending.expiresAt <= now) this.pending.delete(id);
    }
  }

  private headers(extra: Record<string, string> = {}) {
    return {
      apikey: this.key!,
      Authorization: `Bearer ${this.key}`,
      'Content-Type': 'application/json',
      ...extra,
    };
  }

  private async request(path: string, init: { method?: string; body?: unknown; prefer?: string; auth?: boolean } = {}): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {
    if (!this.url || !this.key) throw new Error('Supabase is not configured.');
    const url = path.startsWith('http') ? path : `${this.url}${path}`;
    const res = await this.fetchImpl(url, {
      method: init.method || 'GET',
      headers: this.headers(init.prefer ? { Prefer: init.prefer } : {}),
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    let json: unknown = undefined;
    if (text) {
      try { json = JSON.parse(text); } catch { json = undefined; }
    }
    return { ok: res.ok, status: res.status, json, text };
  }

  private async rest<T>(path: string, init: { method?: string; body?: unknown; prefer?: string } = {}): Promise<T> {
    const res = await this.request(`/rest/v1/${path}`, init);
    if (!res.ok) throw new Error(`Supabase REST ${path} answered HTTP ${res.status}: ${res.text.slice(0, 180)}`);
    return res.json as T;
  }

  private async findProfileForActor(actor: AdminActor): Promise<GenexProfile | null> {
    if (!this.configured) return null;
    try {
      const rows: GenexProfile[] = [];
      if (UUID.test(actor.id)) {
        const byId = await this.rest<GenexProfile[]>(
          `genex_profiles?select=id,email,full_name,username,role,is_blocked,blocked_at,created_at&id=eq.${enc(actor.id)}&limit=1`,
        );
        if (byId?.[0]) rows.push(byId[0]);
      }
      const email = lower(actor.email);
      if (email) {
        const byEmail = await this.rest<GenexProfile[]>(
          `genex_profiles?select=id,email,full_name,username,role,is_blocked,blocked_at,created_at&email=ilike.${enc(escapeLike(email))}&limit=5`,
        );
        for (const row of byEmail || []) {
          if (!rows.some(existing => existing.id === row.id)) rows.push(row);
        }
      }
      if (!rows.length) return null;
      const blocked = rows.find(row => row.is_blocked);
      return blocked || rows[0] || null;
    } catch (err) {
      this.log.warn(`Genex profile lookup failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  private async listAuthUsers(): Promise<AuthUser[]> {
    const users: AuthUser[] = [];
    for (let page = 1; page <= 20; page++) {
      const res = await this.request(`/auth/v1/admin/users?page=${page}&per_page=200`);
      if (!res.ok) throw new Error(`Auth admin users answered HTTP ${res.status}`);
      const json = res.json as { users?: AuthUser[] } | AuthUser[];
      const batch = Array.isArray(json) ? json : json?.users || [];
      users.push(...batch);
      if (batch.length < 200) break;
    }
    return users;
  }

  private async getAuthUser(id: string): Promise<AuthUser | null> {
    const res = await this.request(`/auth/v1/admin/users/${enc(id)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Auth admin user answered HTTP ${res.status}`);
    const json = res.json as AuthUser | { user?: AuthUser };
    if (json && typeof json === 'object' && 'user' in json && json.user) return json.user;
    return (json as AuthUser) || null;
  }

  async listUsers(): Promise<MergedUser[]> {
    const [profiles, memberships, authUsers] = await Promise.all([
      this.rest<GenexProfile[]>('genex_profiles?select=id,email,full_name,username,role,is_blocked,blocked_at,created_at&order=created_at.asc'),
      this.rest<Array<{ user_id: string; app_slug: string }>>('genex_app_memberships?select=user_id,app_slug'),
      this.listAuthUsers(),
    ]);
    const projects = new Map<string, string[]>();
    for (const row of memberships || []) {
      const slug = String(row.app_slug || '');
      if (!PROJECTS.includes(slug as typeof PROJECTS[number])) continue;
      const list = projects.get(row.user_id) || [];
      if (!list.includes(slug)) list.push(slug);
      projects.set(row.user_id, list);
    }
    const byId = new Map<string, MergedUser>();
    for (const profile of profiles || []) {
      byId.set(profile.id, {
        id: profile.id,
        email: profile.email || '',
        name: profile.full_name || '',
        username: profile.username || '',
        role: asRole(profile.role),
        blocked: Boolean(profile.is_blocked),
        projects: projects.get(profile.id) || [],
        createdAt: profile.created_at || '',
      });
    }
    for (const auth of authUsers) {
      const existing = byId.get(auth.id);
      const metaName = metaString(auth.user_metadata, 'full_name') || metaString(auth.user_metadata, 'name');
      const banned = Boolean(auth.banned_until && Date.parse(auth.banned_until) > this.now());
      if (existing) {
        if (!existing.email && auth.email) existing.email = auth.email;
        if (!existing.name && metaName) existing.name = metaName;
        if (!existing.createdAt && auth.created_at) existing.createdAt = auth.created_at;
        if (banned) existing.blocked = true;
        if (existing.role === 'user') existing.role = asRole(auth.app_metadata?.role);
      } else {
        byId.set(auth.id, {
          id: auth.id,
          email: auth.email || '',
          name: metaName,
          username: '',
          role: asRole(auth.app_metadata?.role),
          blocked: banned,
          projects: projects.get(auth.id) || [],
          createdAt: auth.created_at || '',
        });
      }
    }
    return [...byId.values()].sort((a, b) => (a.email || a.name || a.id).localeCompare(b.email || b.name || b.id));
  }

  private matchUsers(users: MergedUser[], target: string): MergedUser[] {
    const needle = target.trim();
    const wanted = needle.toLowerCase();
    if (!wanted) return [];
    if (UUID.test(needle)) return users.filter(user => user.id.toLowerCase() === wanted);
    if (EMAIL.test(needle)) return users.filter(user => user.email.toLowerCase() === wanted);
    return users.filter(user =>
      user.email.toLowerCase() === wanted ||
      user.username.toLowerCase() === wanted ||
      user.name.toLowerCase() === wanted,
    );
  }

  private async resolveTarget(target: string): Promise<{ user?: MergedUser; error?: string }> {
    const users = await this.listUsers();
    const matches = this.matchUsers(users, target);
    if (!matches.length) return { error: `I could not find a user matching \`${target}\`.` };
    if (matches.length > 1) {
      const emails = matches.map(user => user.email || user.id).join(', ');
      return { error: `Several users match \`${target}\` (${emails}). Please specify the email address.` };
    }
    return { user: matches[0] };
  }

  private sameAccount(actor: AdminActor, access: AdminAccess, target: MergedUser): boolean {
    if (actor.id && actor.id === target.id) return true;
    if (access.profile?.id && access.profile.id === target.id) return true;
    const actorEmail = lower(actor.email || access.profile?.email);
    return Boolean(actorEmail && actorEmail === lower(target.email));
  }

  private canTouchSuperAdmin(access: AdminAccess, target: MergedUser): boolean {
    return target.role !== 'super_admin' || access.role === 'super_admin';
  }

  private async setBlocked(actor: AdminActor, access: AdminAccess, targetText: string, blocked: boolean): Promise<string> {
    const found = await this.resolveTarget(targetText);
    if (found.error || !found.user) return found.error || 'I could not find that user.';
    const target = found.user;
    if (blocked && this.sameAccount(actor, access, target)) return 'You cannot block your own account.';
    if (!this.canTouchSuperAdmin(access, target)) return 'Only a super admin can change a super admin account.';

    const stamp = new Date(this.now()).toISOString();
    await this.upsertProfile(target, {
      is_blocked: blocked,
      blocked_at: blocked ? stamp : null,
    });
    const auth = await this.request(`/auth/v1/admin/users/${enc(target.id)}`, {
      method: 'PUT',
      body: { ban_duration: blocked ? BAN_DURATION : 'none' },
    });
    if (!auth.ok) {
      this.log.warn(`Auth ban update failed for ${target.id}: HTTP ${auth.status}`);
      return `I updated the Genex profile for ${target.email || target.name}, but Auth did not accept the ${blocked ? 'ban' : 'unban'}.`;
    }
    const label = target.email || target.name || target.id;
    return blocked ? `Blocked **${label}**.` : `Unblocked **${label}**.`;
  }

  private async renameUser(targetText: string, name: string): Promise<string> {
    const next = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!next) return 'Send a new name after `to`.';
    const found = await this.resolveTarget(targetText);
    if (found.error || !found.user) return found.error || 'I could not find that user.';
    const target = found.user;

    await this.upsertProfile(target, { full_name: next });

    const current = await this.getAuthUser(target.id);
    const userMeta = { ...(current?.user_metadata || {}), full_name: next, name: next };
    const auth = await this.request(`/auth/v1/admin/users/${enc(target.id)}`, {
      method: 'PUT',
      body: { user_metadata: userMeta },
    });
    if (!auth.ok) this.log.warn(`Auth rename failed for ${target.id}: HTTP ${auth.status}`);

    await this.patchUsersTable(target, { name: next });
    return `Renamed **${target.email || target.id}** to **${next}**.`;
  }

  private async setRole(actor: AdminActor, access: AdminAccess, targetText: string, role: 'admin' | 'user'): Promise<string> {
    const found = await this.resolveTarget(targetText);
    if (found.error || !found.user) return found.error || 'I could not find that user.';
    const target = found.user;
    if (role === 'user' && this.sameAccount(actor, access, target)) return 'You cannot remove your own admin role.';
    if (!this.canTouchSuperAdmin(access, target)) return 'Only a super admin can change a super admin account.';
    if (target.role === 'super_admin' && role === 'user' && access.role !== 'super_admin') {
      return 'Only a super admin can change a super admin account.';
    }

    await this.upsertProfile(target, { role });
    const current = await this.getAuthUser(target.id);
    const appMeta = { ...(current?.app_metadata || {}), role };
    const auth = await this.request(`/auth/v1/admin/users/${enc(target.id)}`, {
      method: 'PUT',
      body: { app_metadata: appMeta },
    });
    if (!auth.ok) this.log.warn(`Auth role update failed for ${target.id}: HTTP ${auth.status}`);
    const label = target.email || target.name || target.id;
    return role === 'admin' ? `**${label}** is now an admin.` : `Removed admin from **${label}**.`;
  }

  private async beginDelete(actor: AdminActor, access: AdminAccess, targetText: string): Promise<string> {
    const found = await this.resolveTarget(targetText);
    if (found.error || !found.user) return found.error || 'I could not find that user.';
    const target = found.user;
    if (this.sameAccount(actor, access, target)) return 'You cannot delete your own account.';
    if (!this.canTouchSuperAdmin(access, target)) return 'Only a super admin can change a super admin account.';
    const email = target.email;
    if (!email) return 'That user has no email, so I cannot start a confirmed delete. Specify a user with an email.';
    this.pending.set(actor.id, {
      targetId: target.id,
      email,
      name: target.name || email,
      expiresAt: this.now() + DELETE_TTL_MS,
    });
    return [
      `Delete **${target.name || email}** (${email})?`,
      '',
      `This cannot be undone. Reply \`confirm delete ${email}\` within 5 minutes to proceed.`,
    ].join('\n');
  }

  private async confirmDelete(actor: AdminActor, emailText: string): Promise<string> {
    this.sweep();
    const pending = this.pending.get(actor.id);
    if (!pending) return 'There is no pending delete to confirm. Send `delete user email@example.com` first.';
    const email = emailText.trim().toLowerCase();
    if (email !== pending.email.toLowerCase()) {
      return `That confirmation does not match the pending delete. Reply \`confirm delete ${pending.email}\` to proceed.`;
    }
    this.pending.delete(actor.id);

    const auth = await this.request(`/auth/v1/admin/users/${enc(pending.targetId)}`, { method: 'DELETE' });
    if (!auth.ok && auth.status !== 404) {
      return `I could not delete ${pending.email} from Auth (HTTP ${auth.status}).`;
    }
    await this.deleteUsersTable(pending.targetId, pending.email);
    return `Deleted **${pending.name}** (${pending.email}).`;
  }

  private async upsertProfile(target: MergedUser, patch: Record<string, unknown>): Promise<void> {
    const existing = await this.rest<GenexProfile[]>(
      `genex_profiles?select=id&id=eq.${enc(target.id)}&limit=1`,
    );
    if (existing?.length) {
      await this.rest(`genex_profiles?id=eq.${enc(target.id)}`, {
        method: 'PATCH',
        body: { ...patch, updated_at: new Date(this.now()).toISOString() },
        prefer: 'return=minimal',
      });
      return;
    }
    await this.rest('genex_profiles', {
      method: 'POST',
      body: {
        id: target.id,
        email: target.email || null,
        full_name: target.name || null,
        username: target.username || null,
        role: target.role,
        is_blocked: target.blocked,
        ...patch,
      },
      prefer: 'return=minimal',
    });
  }

  private async patchUsersTable(target: MergedUser, patch: Record<string, unknown>): Promise<void> {
    try {
      const byId = await this.rest<Array<{ id: string }>>(`users?select=id&id=eq.${enc(target.id)}&limit=1`);
      if (byId?.length) {
        await this.rest(`users?id=eq.${enc(target.id)}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
        return;
      }
      if (target.email) {
        const byEmail = await this.rest<Array<{ id: string }>>(`users?select=id&email=ilike.${enc(escapeLike(target.email))}&limit=5`);
        for (const row of byEmail || []) {
          await this.rest(`users?id=eq.${enc(row.id)}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
        }
      }
    } catch (err) {
      this.log.warn(`public.users update failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async deleteUsersTable(id: string, email: string): Promise<void> {
    try {
      await this.rest(`users?id=eq.${enc(id)}`, { method: 'DELETE', prefer: 'return=minimal' });
      if (email) await this.rest(`users?email=ilike.${enc(escapeLike(email))}`, { method: 'DELETE', prefer: 'return=minimal' });
    } catch (err) {
      this.log.warn(`public.users delete failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
