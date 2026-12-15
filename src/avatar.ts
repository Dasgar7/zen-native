/**
 * Profile photo cache. The photo lives on the server with the account; the
 * phone keeps a local copy and a backup copy, so the photo shows at once and
 * still shows when the network is down.
 */
import * as FileSystem from 'expo-file-system/legacy';

const DIR = `${FileSystem.documentDirectory || ''}avatars/`;
const safe = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '') || 'user';
const fileFor = (id: string) => `${DIR}${safe(id)}.jpg`;
const backupFor = (id: string) => `${DIR}${safe(id)}.bak.jpg`;

async function ensureDir() {
  try {
    const info = await FileSystem.getInfoAsync(DIR);
    if (!info.exists) await FileSystem.makeDirectoryAsync(DIR, { intermediates: true });
  } catch { /* a missing folder only means no cache yet */ }
}

const exists = async (uri: string) => {
  try { return (await FileSystem.getInfoAsync(uri)).exists; } catch { return false; }
};

/** The local photo of this account, or null when there is none yet. */
export async function loadAvatar(userId: string): Promise<string | null> {
  const main = fileFor(userId);
  if (await exists(main)) return main;
  const backup = backupFor(userId);
  if (await exists(backup)) return backup;
  return null;
}

/** Download the account photo and keep it (plus a backup copy) on the phone. */
export async function cacheAvatar(userId: string, url: string): Promise<string | null> {
  if (!url || url.startsWith('data:')) return null;
  await ensureDir();
  const target = fileFor(userId);
  try {
    const stamp = `?v=${Date.now()}`;
    const full = url.includes('?') ? `${url}&cachebust=${Date.now()}` : `${url}${stamp}`;
    const res = await FileSystem.downloadAsync(full, target);
    if (res.status >= 200 && res.status < 300) {
      await FileSystem.copyAsync({ from: target, to: backupFor(userId) }).catch(() => undefined);
      return target;
    }
  } catch { /* offline: the backup copy, if any, stays */ }
  return loadAvatar(userId);
}

/** Save a just-picked photo (data URL) to the cache and its backup. */
export async function saveAvatarData(userId: string, dataUrl: string): Promise<string | null> {
  try {
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    if (!base64) return null;
    await ensureDir();
    const target = fileFor(userId);
    await FileSystem.writeAsStringAsync(target, base64, { encoding: FileSystem.EncodingType.Base64 });
    await FileSystem.copyAsync({ from: target, to: backupFor(userId) }).catch(() => undefined);
    return target;
  } catch {
    return null;
  }
}

/** The cached photo as a data URL, to put it back on the server if it is lost. */
export async function avatarDataUrl(userId: string): Promise<string | null> {
  const uri = await loadAvatar(userId);
  if (!uri) return null;
  try {
    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });
    return base64 ? `data:image/jpeg;base64,${base64}` : null;
  } catch {
    return null;
  }
}
