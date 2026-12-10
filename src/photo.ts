/** Pick a profile photo and shrink it to 512x512 before upload. */
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

export type PhotoSource = 'library' | 'camera';

/** Returns a JPEG data URL, or undefined when the user picks nothing. */
export async function pickProfilePhoto(source: PhotoSource): Promise<string | undefined> {
  const permission = source === 'camera'
    ? await ImagePicker.requestCameraPermissionsAsync()
    : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) throw new Error(
    source === 'camera' ? 'Zen needs camera access to take a photo.' : 'Zen needs access to your photos.',
  );

  const options = { allowsEditing: true, aspect: [1, 1] as [number, number], quality: 0.9, mediaTypes: ['images'] as never };
  const result = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);

  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return undefined;

  const resized = await manipulateAsync(asset.uri, [{ resize: { width: 512, height: 512 } }], {
    compress: 0.8,
    format: SaveFormat.JPEG,
    base64: true,
  });
  if (!resized.base64) throw new Error('Zen could not read that photo. Try another one.');
  return `data:image/jpeg;base64,${resized.base64}`;
}
