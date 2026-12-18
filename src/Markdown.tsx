import React, { useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View, type TextStyle } from 'react-native';
import * as Clipboard from 'expo-clipboard';

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

/** VS Code Dark+ colours. */
const C = {
  plain: '#D4D4D8',
  comment: '#6A9955',
  string: '#CE9178',
  number: '#B5CEA8',
  keyword: '#569CD6',
  control: '#C586C0',
  type: '#4EC9B0',
  attr: '#9CDCFE',
  tag: '#569CD6',
  tagName: '#4EC9B0',
  fn: '#DCDCAA',
  punct: '#D4D4D8',
  key: '#9CDCFE',
};

const KEYWORDS = new Set(['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'class', 'new', 'import', 'from', 'export', 'default', 'true', 'false', 'null', 'undefined', 'this', 'async', 'await', 'try', 'catch', 'throw', 'typeof', 'in', 'of', 'def', 'elif', 'pass', 'lambda', 'print', 'not', 'and', 'or', 'None', 'True', 'False', 'self', 'public', 'private', 'void', 'int', 'float', 'string', 'bool', 'struct', 'enum', 'interface', 'type', 'extends', 'implements']);

type Piece = { t: string; c: string };

/** One line split into VS Code coloured pieces. Small and fast for chat code. */
function colorLine(line: string, lang: string): Piece[] {
  const out: Piece[] = [];
  const isHtml = /^html?$/i.test(lang) || /<[a-zA-Z!/]/.test(line);
  const isCss = /^css$/i.test(lang);
  const isPy = /^(py|python)$/i.test(lang);
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  const trimmed = line.trimStart();
  const indent = line.slice(0, line.length - trimmed.length);
  if (indent) push(indent, C.plain);
  // Comment tails: // and #
  const commentAt = (() => {
    let inS: string | null = null;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i]!;
      const nxt = trimmed[i + 1];
      if (inS) { if (ch === inS && trimmed[i - 1] !== '\\') inS = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { inS = ch; continue; }
      if (ch === '/' && nxt === '/') return i;
      if (ch === '#' && (isPy || isCss || trimmed.startsWith('#')) && (i === 0 || /\s/.test(trimmed[i - 1]!))) return i;
      if (trimmed.startsWith('<!--', i)) return i;
    }
    return -1;
  })();
  const codePart = commentAt >= 0 ? trimmed.slice(0, commentAt) : trimmed;
  const commentPart = commentAt >= 0 ? trimmed.slice(commentAt) : '';
  const re = /(`[^`]*`|"[^"\n]*"|'[^'\n]*'|<\/?[a-zA-Z][\w:-]*|\/?>|\b(?:[a-zA-Z-]+)(?==)|#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|s|ms)?\b|\b[a-zA-Z_$][\w$]*\b|[{}()[\];,.:=+\-*/<>!?&|]+)/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(codePart))) {
    if (m.index > last) push(codePart.slice(last, m.index), C.plain);
    const t = m[0];
    const prev = codePart[m.index - 1] || '';
    const next = codePart[m.index + t.length] || '';
    if (t.startsWith('//') || t.startsWith('/*') || t.startsWith('#') && isCss === false && (isPy || t.length === 4 || t.length === 7)) push(t, C.comment);
    else if (t.startsWith('"') || t.startsWith("'") || t.startsWith('`')) push(t, C.string);
    else if (t.startsWith('</') || t.startsWith('<')) push(t, C.tag);
    else if (t === '/>' || t === '>') push(t, C.tag);
    else if (/^[a-zA-Z-]+$/.test(t) && next === '=') {
      push(t, isCss ? C.attr : C.attr);
    } else if (/^[a-fA-F0-9]{3,8}$/.test(t) && prev === '#' || /^\d/.test(t)) push(t, C.number);
    else if (KEYWORDS.has(t)) push(t, (t === 'return' || t === 'if' || t === 'else' || t === 'for' || t === 'while') ? C.control : C.keyword);
    else if (/^[a-zA-Z_$][\w$]*$/.test(t)) {
      if (next === '(') push(t, C.fn);
      else if (isHtml && prev !== '<' && next === '=') push(t, C.attr);
      else if (isHtml && /[A-Za-z]/.test(t) && next === '>' ) push(t, C.tagName);
      else if (isHtml && (t === 'div' || t === 'span' || t === 'body' || t === 'html' || t === 'head' || t === 'script' || t === 'style' || t === 'canvas')) push(t, C.tagName);
      else push(t, C.plain);
    } else push(t, C.punct);
    last = m.index + t.length;
  }
  if (last < codePart.length) push(codePart.slice(last), C.plain);
  if (commentPart) push(commentPart, C.comment);
  return out.length ? out : [{ t: '', c: C.plain }];
}

function highlight(code: string, lang: string) {
  return code.split('\n').map((line, li) => (
    <Text key={li} style={styles.codeLine} selectable>
      {colorLine(line, lang).map((p, i) => <Text key={i} style={{ color: p.c }}>{p.t}</Text>)}
      {'\n'}
    </Text>
  ));
}

/** A code block: one box, full code, VS Code colours, pencil + copy icons top right. */
export function CodeBlock({ code, lang = '', onChange }: { code: string; lang?: string; onChange?: (next: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(code);
  const [value, setValue] = useState(code);
  const [copied, setCopied] = useState(false);
  React.useEffect(() => { if (!editing) { setValue(code); setDraft(code); } }, [code, editing]);
  const shown = editing ? draft : value;
  const copy = () => {
    Clipboard.setStringAsync(shown).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  const commit = () => {
    setValue(draft);
    setEditing(false);
    onChange?.(draft);
  };
  const rendered = useMemo(() => highlight(shown, lang), [shown, lang]);
  return (
    <View style={styles.codeBox}>
      <View style={styles.codeHead}>
        <Text style={styles.codeLang}>{lang || 'code'}</Text>
        <View style={styles.codeTools}>
          {editing ? (
            <Pressable onPress={commit} hitSlop={8} style={styles.codeIcon} accessibilityRole="button" accessibilityLabel="Save code">
              <Text style={styles.saveText}>Save</Text>
            </Pressable>
          ) : (
            <Pressable onPress={() => { setDraft(value); setEditing(true); }} hitSlop={8} style={styles.codeIcon} accessibilityRole="button" accessibilityLabel="Edit code">
              <Text style={styles.iconText}>✎</Text>
            </Pressable>
          )}
          <Pressable onPress={copy} hitSlop={8} style={styles.codeIcon} accessibilityRole="button" accessibilityLabel="Copy code">
            <Text style={styles.iconText}>{copied ? '✓' : '⧉'}</Text>
          </Pressable>
        </View>
      </View>
      {editing ? (
        <TextInput
          value={draft}
          onChangeText={setDraft}
          multiline
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          textAlignVertical="top"
          style={[styles.code, styles.codeInput]}
          accessibilityLabel="Edit code"
        />
      ) : (
        <View style={styles.codeBody}>{rendered}</View>
      )}
    </View>
  );
}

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

/**
 * Split an answer into text and fenced code blocks, even while a fence is
 * still open. A fence that a continuation opens right after closing the last
 * one ("```html" on its own line inside the code) keeps the same code block,
 * so a long answer stays one box.
 */
function splitFences(text: string): Array<{ kind: 'text' | 'code'; body: string; lang?: string }> {
  const out: Array<{ kind: 'text' | 'code'; body: string; lang?: string }> = [];
  const lines = text.split('\n');
  let inCode = false;
  let lang = '';
  let buf: string[] = [];
  const flushText = () => {
    if (buf.length) {
      const body = buf.join('\n');
      if (body.trim()) out.push({ kind: 'text', body });
      buf = [];
    }
  };
  const flushCode = () => {
    const body = buf.join('\n').replace(/\n+$/, '');
    out.push({ kind: 'code', body, lang });
    buf = [];
  };
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inCode) {
      if (trimmed.startsWith('```')) {
        flushText();
        inCode = true;
        lang = trimmed.slice(3).trim().split(/\s+/)[0] || '';
        buf = [];
      } else {
        buf.push(line);
      }
    } else {
      if (trimmed === '```') {
        flushCode();
        inCode = false;
        lang = '';
      } else if (/^```[\w+#.-]{1,16}$/.test(trimmed)) {
        // The model closed the block and opened a new "```lang" line right
        // away. Keep writing into the same block instead of breaking the card.
        if (!lang) lang = trimmed.slice(3);
        // any text after the language tag on the same line is code? no: line is just the tag
      } else {
        buf.push(line);
      }
    }
  }
  if (inCode) flushCode();
  else flushText();
  return out;
}

export function Markdown({ text, color = '#F4F4F5' }: { text: string; color?: string }) {
  const base: TextStyle = { color, fontSize: 17, lineHeight: 25 };
  const blocks: React.ReactNode[] = [];
  const parts = splitFences(text);
  parts.forEach((part, pi) => {
    if (part.kind === 'code') {
      blocks.push(<CodeBlock key={`code${pi}`} code={part.body} lang={part.lang} />);
      return;
    }
    const lines = part.body.split('\n');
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
  return <View style={{ alignSelf: 'stretch' }}>{blocks}</View>;
}

const styles = StyleSheet.create({
  block: { marginBottom: 12 },
  listRow: { flexDirection: 'row', marginBottom: 6, paddingRight: 4 },
  bullet: { width: 24, textAlign: 'left' },
  inlineCode: { fontFamily: mono, fontSize: 15, backgroundColor: '#1E1E1E', color: '#CE9178' },
  codeBox: { alignSelf: 'stretch', backgroundColor: '#1E1E1E', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: '#2D2D30', paddingTop: 8, paddingBottom: 12, paddingHorizontal: 12, marginTop: 4, marginBottom: 14 },
  codeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  codeLang: { color: '#858585', fontSize: 12, fontWeight: '600', fontFamily: mono },
  codeTools: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  codeIcon: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  iconText: { color: '#9DA5B4', fontSize: 15, lineHeight: 18 },
  saveText: { color: '#0DB14B', fontSize: 13, fontWeight: '700' },
  codeBody: { alignSelf: 'stretch' },
  codeLine: { fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: C.plain },
  code: { fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: C.plain },
  codeInput: { minHeight: 120, padding: 0 },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: '#3A3A3F', marginVertical: 14 },
});
