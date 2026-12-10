/** Profile photos, kept as small JPEG files on the server data dir. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** The app resizes photos to 512x512 before upload; this is the hard stop. */
export const MAX_AVATAR_BYTES = 1_500_000;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function imageKind(bytes: Buffer): 'jpeg' | 'png' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg';
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(PNG_MAGIC)) return 'png';
  return null;
}

export class BadImageError extends Error {}

/** Accepts a data URL or bare base64 and returns the bytes. */
export function decodeImage(input: string): Buffer {
  const trimmed = input.trim();
  const raw = trimmed.startsWith('data:') ? trimmed.slice(trimmed.indexOf(',') + 1) : trimmed;
  if (!raw || !/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw new BadImageError('The photo is not valid image data.');
  const bytes = Buffer.from(raw, 'base64');
  if (!bytes.length) throw new BadImageError('The photo is empty.');
  if (bytes.length > MAX_AVATAR_BYTES) throw new BadImageError('The photo is too large. Use one under 1.5 MB.');
  if (!imageKind(bytes)) throw new BadImageError('Send a JPEG or PNG photo.');
  return bytes;
}

export function avatarFile(dataDir: string, userId: string) {
  return join(dataDir, 'avatars', `${userId.replace(/[^A-Za-z0-9_-]/g, '')}.jpg`);
}

export async function writeAvatar(dataDir: string, userId: string, bytes: Buffer): Promise<void> {
  const file = avatarFile(dataDir, userId);
  await mkdir(join(dataDir, 'avatars'), { recursive: true });
  await writeFile(file, bytes);
}

export async function readAvatar(dataDir: string, userId: string): Promise<Buffer | undefined> {
  try {
    return await readFile(avatarFile(dataDir, userId));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
}
