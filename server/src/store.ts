/**
 * Phone-to-user records. A small JSON file keeps the demo deployable without a
 * database; the same interface can be replaced by Postgres later.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

export type Provider = 'phone' | 'google';

export type UserRecord = {
  id: string;
  providers: Provider[];
  phone?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  /** The uploaded photo as base64 JPEG, so a lost file still comes back. */
  avatarData?: string;
  googleSub?: string;
  createdAt: string;
  lastSeenAt: string;
};

type Db = { version: 1; users: UserRecord[] };

const EMPTY: Db = { version: 1, users: [] };

export class UserStore {
  private db: Db = EMPTY;
  private loaded: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly file: string;

  constructor(dataDir: string, private readonly now: () => Date = () => new Date()) {
    this.file = join(dataDir, 'users.json');
  }

  private async load() {
    if (!this.loaded) {
      this.loaded = (async () => {
        try {
          const raw = await readFile(this.file, 'utf8');
          const parsed = JSON.parse(raw) as Db;
          if (parsed && Array.isArray(parsed.users)) this.db = parsed;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      })();
    }
    await this.loaded;
  }

  private async persist() {
    const write = async () => {
      await mkdir(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(this.db, null, 2), 'utf8');
      await rename(tmp, this.file);
    };
    this.queue = this.queue.then(write, write);
    await this.queue;
  }

  async byPhone(phone: string): Promise<UserRecord | undefined> {
    await this.load();
    return this.db.users.find(u => u.phone === phone);
  }

  async byGoogleSub(sub: string): Promise<UserRecord | undefined> {
    await this.load();
    return this.db.users.find(u => u.googleSub === sub);
  }

  async byEmail(email: string): Promise<UserRecord | undefined> {
    await this.load();
    const wanted = email.trim().toLowerCase();
    return this.db.users.find(u => (u.email || '').toLowerCase() === wanted);
  }

  async create(input: Omit<UserRecord, 'createdAt' | 'lastSeenAt' | 'id'> & { id?: string }): Promise<UserRecord> {
    await this.load();
    const stamp = this.now().toISOString();
    const { id, ...fields } = input;
    const user: UserRecord = { id: id || randomUUID(), createdAt: stamp, lastSeenAt: stamp, ...fields };
    this.db.users.push(user);
    await this.persist();
    return user;
  }

  async touch(user: UserRecord): Promise<UserRecord> {
    await this.load();
    user.lastSeenAt = this.now().toISOString();
    await this.persist();
    return user;
  }

  async update(id: string, patch: Partial<UserRecord>): Promise<UserRecord | undefined> {
    await this.load();
    const user = this.db.users.find(u => u.id === id);
    if (!user) return undefined;
    Object.assign(user, patch);
    await this.persist();
    return user;
  }

  async get(id: string): Promise<UserRecord | undefined> {
    await this.load();
    return this.db.users.find(u => u.id === id);
  }
}
