import React from 'react';
import { Platform, ScrollView, StyleSheet, Text, View, type TextStyle } from 'react-native';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** Renders inline **bold**, *italic* and `code`. */
function inline(text: string, base: TextStyle, keyPrefix: string) {
  const out: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*]*\*)/g;
  let last = 0; let m: RegExpExecArray | null; let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<Text key={`${keyPrefix}b${i++}`} style={{ fontWeight: '700' }}>{t.slice(2, -2)}</Text>);
    else if (t.startsWith('`')) out.push(<Text key={`${keyPrefix}c${i++}`} style={styles.inlineCode}>{t.slice(1, -1)}</Text>);
    else out.push(<Text key={`${keyPrefix}i${i++}`} style={{ fontStyle: 'italic' }}>{t.slice(1, -1)}</Text>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <Text style={base}>{out}</Text>;
}

export function Markdown({ text, color = '#F4F4F5' }: { text: string; color?: string }) {
  const base: TextStyle = { color, fontSize: 17, lineHeight: 25 };
  const blocks: React.ReactNode[] = [];
  const parts = text.split(/```/);
  parts.forEach((part, pi) => {
    if (pi % 2 === 1) {
      const nl = part.indexOf('\n');
      const lang = nl > 0 ? part.slice(0, nl).trim() : '';
      const code = (nl >= 0 ? part.slice(nl + 1) : part).replace(/\n$/, '');
      blocks.push(
        <View key={`code${pi}`} style={styles.codeBox}>
          {lang ? <Text style={styles.codeLang}>{lang}</Text> : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}><Text selectable style={styles.code}>{code}</Text></ScrollView>
        </View>,
      );
      return;
    }
    const lines = part.split('\n');
    let para: string[] = [];
    const flush = (k: string) => { if (para.length) { blocks.push(<View key={k} style={styles.block}>{inline(para.join('\n'), base, k)}</View>); para = []; } };
    lines.forEach((raw, li) => {
      const k = `p${pi}-${li}`;
      const line = raw.replace(/\s+$/, '');
      const h = /^(#{1,4})\s+(.*)$/.exec(line);
      const b = /^\s*[-*•]\s+(.*)$/.exec(line);
      const n = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
      if (!line.trim()) { flush(k); return; }
      if (/^(-{3,}|\*{3,})$/.test(line.trim())) { flush(k); blocks.push(<View key={k + 'hr'} style={styles.hr} />); return; }
      if (h) { flush(k); blocks.push(<View key={k} style={styles.block}>{inline(h[2], { ...base, fontSize: h[1].length <= 2 ? 21 : 19, lineHeight: 28, fontWeight: '700' }, k)}</View>); return; }
      if (b || n) {
        flush(k);
        blocks.push(
          <View key={k} style={styles.listRow}>
            <Text style={[base, styles.bullet]}>{b ? '•' : `${n![1]}.`}</Text>
            <View style={{ flex: 1 }}>{inline(b ? b[1] : n![2], base, k)}</View>
          </View>,
        );
        return;
      }
      para.push(line);
    });
    flush(`end${pi}`);
  });
  return <View>{blocks}</View>;
}

const styles = StyleSheet.create({
  block: { marginBottom: 12 },
  listRow: { flexDirection: 'row', marginBottom: 6, paddingRight: 4 },
  bullet: { width: 24, textAlign: 'left' },
  inlineCode: { fontFamily: mono, fontSize: 15, backgroundColor: '#232326', color: '#E4E4E7' },
  codeBox: { backgroundColor: '#161618', borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: '#2E2E33', padding: 14, marginBottom: 12 },
  codeLang: { color: '#8E8E93', fontSize: 12, marginBottom: 8, fontWeight: '600' },
  code: { fontFamily: mono, fontSize: 14, lineHeight: 20, color: '#E4E4E7' },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: '#3A3A3F', marginVertical: 14 },
});
