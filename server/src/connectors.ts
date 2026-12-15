/**
 * Connector records. A connector is either signed in with OAuth, stored with a
 * pasted key, or not served yet ("soon"). Keys stay on this server only.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type OAuthProviderId = 'google' | 'github' | 'slack' | 'notion' | 'linear' | 'dropbox' | 'spotify' | 'airtable';

export type ConnectorKind = 'oauth' | 'key' | 'soon';

export type ConnectorDef = {
  id: string;
  name: string;
  kind: ConnectorKind;
  /** Which OAuth app signs it in. Only for kind 'oauth'. */
  provider?: OAuthProviderId;
  /** Extra OAuth scope for one connector of a shared provider (the Google family). */
  scope?: string;
};

export const CONNECTORS: ConnectorDef[] = [
  { id: 'github', name: 'GitHub', kind: 'oauth', provider: 'github' },
  { id: 'gmail', name: 'Gmail', kind: 'oauth', provider: 'google', scope: 'https://www.googleapis.com/auth/gmail.modify' },
  { id: 'google-calendar', name: 'Google Calendar', kind: 'oauth', provider: 'google', scope: 'https://www.googleapis.com/auth/calendar' },
  { id: 'google-drive', name: 'Google Drive', kind: 'oauth', provider: 'google', scope: 'https://www.googleapis.com/auth/drive.readonly' },
  { id: 'slack', name: 'Slack', kind: 'oauth', provider: 'slack' },
  { id: 'notion', name: 'Notion', kind: 'oauth', provider: 'notion' },
  { id: 'linear', name: 'Linear', kind: 'oauth', provider: 'linear' },
  { id: 'dropbox', name: 'Dropbox', kind: 'oauth', provider: 'dropbox' },
  { id: 'airtable', name: 'Airtable', kind: 'oauth', provider: 'airtable' },
  { id: 'supabase', name: 'Supabase', kind: 'key' },
  { id: 'vercel', name: 'Vercel', kind: 'key' },
  { id: 'render', name: 'Render', kind: 'key' },
  { id: 'codemagic', name: 'Codemagic', kind: 'key' },
  { id: 'huggingface', name: 'Hugging Face', kind: 'key' },
  { id: 'spotify', name: 'Spotify', kind: 'oauth', provider: 'spotify' },
  { id: 'telegram', name: 'Telegram', kind: 'key' },
  { id: 'youtube', name: 'YouTube', kind: 'oauth', provider: 'google', scope: 'https://www.googleapis.com/auth/youtube.readonly' },
  { id: 'jira', name: 'Jira', kind: 'soon' },
  { id: 'trello', name: 'Trello', kind: 'soon' },
  { id: 'asana', name: 'Asana', kind: 'soon' },
  { id: 'discord', name: 'Discord', kind: 'soon' },
  { id: 'x', name: 'X', kind: 'soon' },
  { id: 'reddit', name: 'Reddit', kind: 'soon' },
];

export const connectorById = (id: string) => CONNECTORS.find(c => c.id === id);

export type Connection = {
  userId: string;
  connector: string;
  method: 'oauth' | 'key';
  /** OAuth access token or the pasted key. Never sent back to the app. */
  secret: string;
  refresh?: string;
  account?: string;
  updatedAt: string;
};

type Db = { version: 1; connections: Connection[] };

export class ConnectorStore {
  private db: Db = { version: 1, connections: [] };
  private loaded: Promise<void> | null = null;
  private queue: Promise<void> = Promise.resolve();
  private readonly file: string;

  constructor(dataDir: string, private readonly now: () => Date = () => new Date()) {
    this.file = join(dataDir, 'connectors.json');
  }

  private async load() {
    if (!this.loaded) {
      this.loaded = (async () => {
        try {
          const raw = await readFile(this.file, 'utf8');
          const parsed = JSON.parse(raw) as Db;
          if (parsed && Array.isArray(parsed.connections)) this.db = parsed;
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

  /** Safe list for the app: no secrets. */
  async list(userId: string): Promise<Array<{ connector: string; method: 'oauth' | 'key'; account?: string; updatedAt: string }>> {
    await this.load();
    return this.db.connections
      .filter(c => c.userId === userId)
      .map(({ connector, method, account, updatedAt }) => ({ connector, method, account, updatedAt }));
  }

  async get(userId: string, connector: string): Promise<Connection | undefined> {
    await this.load();
    return this.db.connections.find(c => c.userId === userId && c.connector === connector);
  }

  async set(input: Omit<Connection, 'updatedAt'>): Promise<Connection> {
    await this.load();
    const record: Connection = { ...input, updatedAt: this.now().toISOString() };
    const index = this.db.connections.findIndex(c => c.userId === input.userId && c.connector === input.connector);
    if (index >= 0) this.db.connections[index] = record;
    else this.db.connections.push(record);
    await this.persist();
    return record;
  }

  async remove(userId: string, connector: string): Promise<boolean> {
    await this.load();
    const before = this.db.connections.length;
    this.db.connections = this.db.connections.filter(c => !(c.userId === userId && c.connector === connector));
    if (this.db.connections.length === before) return false;
    await this.persist();
    return true;
  }
}
