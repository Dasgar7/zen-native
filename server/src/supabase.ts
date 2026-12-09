/**
 * Optional bridge to Supabase. The chat screen stores its threads in Supabase and
 * the web backend checks Supabase tokens. When SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are set, we make sure a matching auth user exists and
 * use its id as the session subject, so Row Level Security keeps working.
 */
export type SupabaseAdmin = { url: string; serviceRoleKey: string };

type AdminUser = { id: string; phone?: string | null; email?: string | null };

const trim = (value?: string) => (value || '').replace(/\/+$/, '');

export function supabaseAdmin(env: { supabaseUrl?: string; supabaseServiceRoleKey?: string }): SupabaseAdmin | null {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) return null;
  return { url: trim(env.supabaseUrl), serviceRoleKey: env.supabaseServiceRoleKey };
}

function headers(admin: SupabaseAdmin) {
  return {
    apikey: admin.serviceRoleKey,
    Authorization: `Bearer ${admin.serviceRoleKey}`,
    'Content-Type': 'application/json',
  };
}

async function findUser(admin: SupabaseAdmin, match: { phone?: string; email?: string }): Promise<AdminUser | null> {
  for (let page = 1; page <= 10; page++) {
    const res = await fetch(`${admin.url}/auth/v1/admin/users?page=${page}&per_page=200`, {
      headers: headers(admin),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { users?: AdminUser[] } | AdminUser[];
    const users = Array.isArray(json) ? json : json.users || [];
    const hit = users.find(u =>
      (match.phone && u.phone === match.phone) ||
      (match.email && (u.email || '').toLowerCase() === match.email.toLowerCase()),
    );
    if (hit) return hit;
    if (users.length < 200) return null;
  }
  return null;
}

/**
 * Returns the Supabase auth user id for this identity, or null when Supabase is not
 * configured or does not answer. Never throws: auth must not depend on the chat store.
 */
export async function ensureSupabaseUser(
  env: { supabaseUrl?: string; supabaseServiceRoleKey?: string },
  identity: { phone?: string; email?: string },
  warn: (message: string) => void = () => undefined,
): Promise<string | null> {
  const admin = supabaseAdmin(env);
  if (!admin) return null;
  try {
    const body = identity.phone
      ? { phone: identity.phone, phone_confirm: true }
      : { email: identity.email, email_confirm: true };
    const res = await fetch(`${admin.url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: headers(admin),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const created = (await res.json()) as AdminUser;
      if (created?.id) return created.id;
    }
    const existing = await findUser(admin, identity);
    if (existing?.id) return existing.id;
    warn(`Supabase user lookup failed (HTTP ${res.status}).`);
  } catch (err) {
    warn(`Supabase user bridge failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  return null;
}
