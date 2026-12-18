/** Pick photos, videos and files from the phone for a Zen message. */
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { newId, type Attachment } from './chat';

const MAX_VIDEO = 10 * 1024 * 1024;
const MAX_FILE_TEXT = 120_000;

const guessMime = (name: string) => {
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'm4v') return 'video/x-m4v';
  if (ext === 'mp4') return 'video/mp4';
  if (ext === 'pdf') return 'application/pdf';
  if (ext === 'json') return 'application/json';
  if (ext === 'html' || ext === 'htm') return 'text/html';
  if (ext === 'md') return 'text/markdown';
  if (ext === 'csv') return 'text/csv';
  if (['js', 'ts', 'tsx', 'jsx', 'css', 'py', 'txt', 'xml', 'svg', 'yml', 'yaml'].includes(ext)) return 'text/plain';
  return 'application/octet-stream';
};

/** A photo from the library or the camera, shrunk to a JPEG that fits a message. */
export async function pickImage(source: 'photos' | 'camera'): Promise<Attachment | undefined> {
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error(source === 'camera' ? 'Zen needs camera access to take a photo.' : 'Zen needs access to your photos.');
  const options = { allowsEditing: false, quality: 0.8, mediaTypes: ['images'] as never };
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return undefined;
  const resized = await manipulateAsync(asset.uri, [{ resize: { width: 1280 } }], { compress: 0.7, format: SaveFormat.JPEG, base64: true });
  if (!resized.base64) throw new Error('Zen could not read that photo. Try another one.');
  return { id: newId(), kind: 'image', name: asset.fileName || 'photo.jpg', uri: resized.uri, mimeType: 'image/jpeg', data: resized.base64 };
}

/** A video clip from the library. */
export async function pickVideo(): Promise<Attachment | undefined> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error('Zen needs access to your videos.');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] as never, quality: 0.5, base64: true, videoMaxDuration: 30 });
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return undefined;
  const mimeType = asset.mimeType && /^video\//.test(asset.mimeType) ? asset.mimeType : guessMime(asset.fileName || asset.uri);
  let data = asset.base64 || '';
  if (!data) data = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.Base64 });
  const bytes = Math.ceil((data.length * 3) / 4);
  if (bytes > MAX_VIDEO) throw new Error('That video is too big to send. Pick one under 10 MB or shorter than 30 seconds.');
  return { id: newId(), kind: 'video', name: asset.fileName || 'video.mp4', uri: asset.uri, mimeType, data };
}

/** A text, code or data file from the phone. */
export async function pickFile(): Promise<Attachment | undefined> {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (result.canceled) return undefined;
  const asset = result.assets?.[0];
  if (!asset) return undefined;
  const mimeType = asset.mimeType || guessMime(asset.name);
  if (asset.size && asset.size > 8 * 1024 * 1024) throw new Error('That file is too big to attach. Pick one under 8 MB.');
  const looksText = mimeType.startsWith('text/') || /json|xml|javascript|typescript|svg|csv|yaml|markdown/.test(mimeType) || /\.(txt|md|js|ts|tsx|jsx|json|html|htm|css|py|svg|csv|xml|yml|yaml)$/i.test(asset.name);
  if (!looksText) throw new Error('Zen can read text and code files now. For pictures use Photos, for clips use Videos.');
  const text = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 });
  return { id: newId(), kind: 'file', name: asset.name, uri: asset.uri, mimeType, text: text.slice(0, MAX_FILE_TEXT) };
}
