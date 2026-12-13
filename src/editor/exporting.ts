/** Taking the picture out of the canvas: a file, the photo library, a 2x copy. */
import type { RefObject } from 'react';
import { ImageFormat, type CanvasRef } from '@shopify/react-native-skia';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

export type Shot = { uri: string; base64: string; width: number; height: number };

const FOLDER = () => `${FileSystem.cacheDirectory || ''}zen/`;

/** Freeze what is on the canvas into a JPEG file in the cache. */
export async function shoot(canvas: RefObject<CanvasRef | null>, quality = 92): Promise<Shot> {
  const ref = canvas.current;
  if (!ref) throw new Error('The picture is not ready yet.');
  const image = await ref.makeImageSnapshotAsync();
  const base64 = image.encodeToBase64(ImageFormat.JPEG, quality);
  await FileSystem.makeDirectoryAsync(FOLDER(), { intermediates: true }).catch(() => undefined);
  const uri = `${FOLDER()}zen-${Date.now()}.jpg`;
  await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
  return { uri, base64, width: image.width(), height: image.height() };
}

/** Save the finished picture to the phone's photo library. */
export async function saveToPhotos(uri: string): Promise<void> {
  const permission = await MediaLibrary.requestPermissionsAsync(true);
  if (!permission.granted) throw new Error('Zen needs your OK to save a picture to Photos.');
  await MediaLibrary.saveToLibraryAsync(uri);
}

/** 2x, on the phone, with no service. The picture gets bigger, not sharper. */
export async function upscaleTwice(uri: string, width: number, height: number): Promise<Shot> {
  const result = await manipulateAsync(
    uri,
    [{ resize: { width: Math.round(width * 2), height: Math.round(height * 2) } }],
    { compress: 0.95, format: SaveFormat.JPEG },
  );
  return { uri: result.uri, base64: '', width: result.width, height: result.height };
}

/** Put a picture from the chat on this phone, so the editor works offline. */
export async function downloadToCache(url: string, name: string): Promise<string> {
  await FileSystem.makeDirectoryAsync(FOLDER(), { intermediates: true }).catch(() => undefined);
  const target = `${FOLDER()}${name}.jpg`;
  const done = await FileSystem.downloadAsync(url, target);
  if (done.status !== 200) throw new Error('Zen could not fetch the picture.');
  return done.uri;
}
