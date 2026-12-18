/** A file Build mode delivered: an SVG preview or a project ZIP, with save and share. */
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { WebView } from 'react-native-webview';
import * as FileSystem from 'expo-file-system/legacy';
import type { BuildArtifact } from './chat';

const svgHtml = (svg: string) => `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#fff;display:flex;align-items:center;justify-content:center}svg{max-width:96vw;max-height:96vh}</style></head><body>${svg}</body></html>`;

export function ArtifactCard({ artifact }: { artifact: BuildArtifact }) {
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState('');
  const isSvg = artifact.mime.includes('svg');
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const dir = `${FileSystem.cacheDirectory}zen-artifacts/`;
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => undefined);
      const path = `${dir}${artifact.name}`;
      if (artifact.data) await FileSystem.writeAsStringAsync(path, artifact.data, { encoding: FileSystem.EncodingType.Base64 });
      else await FileSystem.writeAsStringAsync(path, artifact.content || '', { encoding: FileSystem.EncodingType.UTF8 });
      await Share.share({ url: path, message: isSvg ? 'Made with Zen' : `${artifact.name} made with Zen` });
      setNote('Saved');
    } catch {
      setNote('Could not save. Try again.');
    } finally {
      setSaving(false);
      setTimeout(() => setNote(''), 2500);
    }
  };
  return (
    <View style={styles.card}>
      {isSvg && artifact.content ? (
        <View style={styles.svgBox} pointerEvents="none">
          <WebView originWhitelist={['*']} source={{ html: svgHtml(artifact.content) }} style={styles.web} scrollEnabled={false} setSupportMultipleWindows={false} startInLoadingState renderLoading={() => <View style={styles.loading}><ActivityIndicator size="small" color="#A1A1AA" /></View>} />
        </View>
      ) : null}
      <View style={styles.row}>
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>{artifact.name}</Text>
          <Text style={styles.kind}>{isSvg ? 'SVG drawing' : artifact.mime.includes('zip') ? 'Project files, ready to download' : artifact.mime}</Text>
        </View>
        <Pressable onPress={save} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={`Save ${artifact.name}`}>
          <Text style={styles.btnText}>{saving ? 'Saving…' : isSvg ? 'Save SVG' : 'Save ZIP'}</Text>
        </Pressable>
      </View>
      {note ? <Text style={styles.note}>{note}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#1E1E1E', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: '#2D2D30', marginTop: 4, marginBottom: 12, overflow: 'hidden' },
  svgBox: { height: 220, backgroundColor: '#FFFFFF' },
  web: { flex: 1, backgroundColor: '#FFFFFF' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  name: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  kind: { color: '#9CA3AF', fontSize: 12, marginTop: 2 },
  btn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, backgroundColor: '#0DB14B' },
  btnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  note: { color: '#A1A1AA', fontSize: 12, paddingHorizontal: 12, paddingBottom: 8 },
});
