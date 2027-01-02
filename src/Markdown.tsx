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
  fn: '#DCDCAA',
  punct: '#D4D4D8',
  key: '#9CDCFE',
};

type Piece = { t: string; c: string };

/** Map a fence name or detected name to a known language key. */
export function normalizeLang(raw?: string): string {
  const l = (raw || '').trim().toLowerCase().split(/\s+/)[0].replace(/^language-/, '').replace(/^\./, '');
  if (!l) return 'text';
  if (['html', 'htm', 'xhtml'].includes(l)) return 'html';
  if (l === 'xml' || l === 'svg') return l;
  if (l === 'css' || l === 'scss' || l === 'less') return 'css';
  if (['js', 'jsx', 'javascript', 'mjs', 'cjs', 'node'].includes(l)) return 'javascript';
  if (['ts', 'tsx', 'typescript'].includes(l)) return 'typescript';
  if (l === 'json' || l === 'jsonc') return 'json';
  if (['py', 'python', 'python3'].includes(l)) return 'python';
  if (['sh', 'bash', 'zsh', 'shell', 'console', 'terminal'].includes(l)) return 'shell';
  if (['text', 'txt', 'plaintext', 'plain', 'log', 'output'].includes(l)) return 'text';
  return l;
}

const LANG_LABEL: Record<string, string> = {
  html: 'HTML', xml: 'XML', svg: 'SVG', css: 'CSS', javascript: 'JavaScript', typescript: 'TypeScript',
  json: 'JSON', python: 'Python', shell: 'Shell', text: 'Plain Text',
  java: 'Java', c: 'C', cpp: 'C++', csharp: 'C#', go: 'Go', rust: 'Rust', ruby: 'Ruby', php: 'PHP',
  sql: 'SQL', yaml: 'YAML', yml: 'YAML', markdown: 'Markdown', md: 'Markdown', swift: 'Swift', kotlin: 'Kotlin',
};

export function langLabel(raw?: string): string {
  const l = normalizeLang(raw);
  return LANG_LABEL[l] || (raw && raw.trim() ? raw.trim() : 'Plain Text');
}

// ---------------------------------------------------------------------------
// Token helpers. Each lexer turns source text into pieces; pieces are split
// into lines again by highlight(). Colours follow VS Code Dark+.
// ---------------------------------------------------------------------------

const isWordStart = (c: string) => /[A-Za-z_$]/.test(c);
const isWord = (c: string) => /[A-Za-z0-9_$]/.test(c);

function scanString(src: string, i: number): number {
  const q = src[i]!;
  let j = i + 1;
  while (j < src.length) {
    if (src[j] === '\\') { j += 2; continue; }
    if (src[j] === q) return j + 1;
    if ((q === '"' || q === "'") && src[j] === '\n') return j;
    j++;
  }
  return j;
}

function scanBlockComment(src: string, i: number): number {
  const end = src.indexOf('*/', i + 2);
  return end < 0 ? src.length : end + 2;
}

const JS_CONTROL = new Set(['return', 'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'throw', 'try', 'catch', 'finally', 'await', 'yield', 'debugger']);
const JS_KEYWORDS = new Set(['const', 'let', 'var', 'function', 'class', 'extends', 'import', 'export', 'from', 'default', 'async', 'static', 'get', 'set', 'this', 'super', 'true', 'false', 'null', 'undefined', 'new', 'typeof', 'instanceof', 'in', 'of', 'delete', 'void', 'as']);
const TS_KEYWORDS = new Set(['interface', 'type', 'enum', 'implements', 'public', 'private', 'protected', 'readonly', 'declare', 'namespace', 'abstract', 'unknown', 'any', 'never', 'keyof', 'infer', 'asserts', 'satisfies', 'override', 'string', 'number', 'boolean', 'object', 'symbol', 'bigint']);

function lexJs(src: string, ts: boolean): Piece[] {
  const out: Piece[] = [];
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  let i = 0;
  let prevSig = '';
  while (i < src.length) {
    const ch = src[i]!;
    const nxt = src[i + 1];
    if (ch === '/' && nxt === '/') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = src.length;
      push(src.slice(i, j), C.comment);
      i = j;
      continue;
    }
    if (ch === '/' && nxt === '*') {
      const j = scanBlockComment(src, i);
      push(src.slice(i, j), C.comment);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const j = scanString(src, i);
      push(src.slice(i, j), C.string);
      i = j;
      prevSig = 's';
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(nxt || ''))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?|\.\d+)/.exec(src.slice(i));
      const t = m ? m[0] : ch;
      push(t, C.number);
      i += t.length;
      prevSig = 'n';
      continue;
    }
    if (isWordStart(ch)) {
      let j = i + 1;
      while (j < src.length && isWord(src[j]!)) j++;
      const word = src.slice(i, j);
      let k = j;
      while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
      const nextCh = src[k] || '';
      let color: string = C.plain;
      if (JS_CONTROL.has(word)) color = C.control;
      else if (JS_KEYWORDS.has(word) || (ts && TS_KEYWORDS.has(word))) color = C.keyword;
      else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) color = C.type;
      else if (nextCh === '(') color = C.fn;
      else if (nextCh === ':' && (prevSig === '{' || prevSig === ',')) color = C.key;
      else if (ts && prevSig === ':') color = C.type;
      push(word, color);
      i = j;
      prevSig = 'w';
      continue;
    }
    if (ch === '{' || ch === '}' || ch === ',' || ch === ';' || ch === ':' || ch === '=' || ch === '(' || ch === ')' || ch === '[' || ch === ']' || ch === '.') {
      push(ch, C.punct);
      prevSig = ch;
      i++;
      continue;
    }
    if (ch === '\n' || ch === ' ' || ch === '\t' || ch === '\r') {
      push(ch, C.plain);
      i++;
      continue;
    }
    // Operators and other characters.
    push(ch, C.punct);
    prevSig = ch;
    i++;
  }
  return out;
}

function lexJson(src: string): Piece[] {
  const out: Piece[] = [];
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '"') {
      const j = scanString(src, i);
      let k = j;
      while (k < src.length && /\s/.test(src[k]!)) k++;
      push(src.slice(i, j), src[k] === ':' ? C.key : C.string);
      i = j;
      continue;
    }
    if (/[0-9-]/.test(ch) && /[0-9]/.test(src[i + 1] || '') || ch === '0') {
      const m = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (m) { push(m[0], C.number); i += m[0].length; continue; }
    }
    if (/[A-Za-z]/.test(ch)) {
      const m = /^[A-Za-z_]+/.exec(src.slice(i))!;
      push(m[0], ['true', 'false', 'null'].includes(m[0]) ? C.keyword : C.plain);
      i += m[0].length;
      continue;
    }
    push(ch, C.punct);
    i++;
  }
  return out;
}

function lexHtmlTag(tag: string): Piece[] {
  const out: Piece[] = [];
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  let i = 0;
  if (/^<!DOCTYPE/i.test(tag)) {
    const m = /^<!DOCTYPE/i.exec(tag)!;
    push(m[0], C.keyword);
    i = m[0].length;
    const rest = tag.slice(i);
    const nm = /^(\s+)([a-zA-Z][\w:-]*)/.exec(rest);
    if (nm) {
      push(nm[1]!, C.plain);
      push(nm[2]!, C.attr);
      i += nm[0].length;
      push(tag.slice(i), C.tag);
    } else push(rest, C.tag);
    return out;
  }
  const open = /^<\/?/.exec(tag);
  if (open) { push(open[0], C.tag); i = open[0].length; }
  const nm = /^\s*([a-zA-Z][\w:-]*)/.exec(tag.slice(i));
  if (nm) {
    push(nm[0].slice(0, nm[0].length - nm[1]!.length), C.plain);
    push(nm[1]!, C.type);
    i += nm[0].length;
  }
  while (i < tag.length) {
    const rest = tag.slice(i);
    if (rest.startsWith('/>')) { push('/>', C.tag); i += 2; continue; }
    if (rest.startsWith('>')) { push('>', C.tag); i += 1; continue; }
    if (rest.startsWith('=')) { push('=', C.punct); i += 1; continue; }
    const ws = /^\s+/.exec(rest);
    if (ws) { push(ws[0], C.plain); i += ws[0].length; continue; }
    if (rest[0] === '"' || rest[0] === "'") {
      const j = scanString(tag, i);
      push(tag.slice(i, j), C.string);
      i = j;
      continue;
    }
    const am = /^[^\s=/>]+/.exec(rest);
    if (am) { push(am[0], C.attr); i += am[0].length; continue; }
    push(rest[0]!, C.plain);
    i++;
  }
  return out;
}

function lexHtml(src: string): Piece[] {
  const out: Piece[] = [];
  let i = 0;
  let mode: 'html' | 'js' | 'css' = 'html';
  while (i < src.length) {
    if (mode === 'js') {
      const lower = src.toLowerCase();
      const end = lower.indexOf('</script', i);
      const slice = end < 0 ? src.slice(i) : src.slice(i, end);
      out.push(...lexJs(slice, false));
      i += slice.length;
      if (end >= 0) { mode = 'html'; }
      continue;
    }
    if (mode === 'css') {
      const lower = src.toLowerCase();
      const end = lower.indexOf('</style', i);
      const slice = end < 0 ? src.slice(i) : src.slice(i, end);
      out.push(...lexCss(slice));
      i += slice.length;
      if (end >= 0) { mode = 'html'; }
      continue;
    }
    if (src.startsWith('<!--', i)) {
      const end = src.indexOf('-->', i + 4);
      const stop = end < 0 ? src.length : end + 3;
      out.push({ t: src.slice(i, stop), c: C.comment });
      i = stop;
      continue;
    }
    const ch = src[i]!;
    if (ch === '<' && (/[a-zA-Z!/?]/.test(src[i + 1] || ''))) {
      let j = i + 1;
      let quote: string | null = null;
      while (j < src.length) {
        const c = src[j]!;
        if (quote) { if (c === quote) quote = null; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '>') break;
        j++;
      }
      const stop = Math.min(src.length, j + 1);
      const tag = src.slice(i, stop);
      out.push(...lexHtmlTag(tag));
      const nm = /^<\s*([a-zA-Z][\w:-]*)/.exec(tag);
      const name = nm ? nm[1]!.toLowerCase() : '';
      const closing = /^<\s*\//.test(tag);
      const selfClose = /\/\s*>$/.test(tag);
      i = stop;
      if (!closing && !selfClose && name === 'script') mode = 'js';
      else if (!closing && !selfClose && name === 'style') mode = 'css';
      continue;
    }
    let j = src.indexOf('<', i + 1);
    if (j < 0) j = src.length;
    out.push({ t: src.slice(i, j), c: C.plain });
    i = j;
  }
  return out;
}

function lexCss(src: string): Piece[] {
  const out: Piece[] = [];
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  let i = 0;
  let depth = 0;
  while (i < src.length) {
    const ch = src[i]!;
    const nxt = src[i + 1];
    if (ch === '/' && nxt === '*') {
      const j = scanBlockComment(src, i);
      push(src.slice(i, j), C.comment);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const j = scanString(src, i);
      push(src.slice(i, j), C.string);
      i = j;
      continue;
    }
    if (ch === '{') { depth++; push(ch, C.punct); i++; continue; }
    if (ch === '}') { depth = Math.max(0, depth - 1); push(ch, C.punct); i++; continue; }
    if (ch === '!' && /^!important\b/i.test(src.slice(i))) {
      push('!important', C.keyword);
      i += 10;
      continue;
    }
    if (ch === '@') {
      const m = /^@[\w-]+/.exec(src.slice(i));
      if (m) { push(m[0], C.control); i += m[0].length; continue; }
    }
    if (ch === '#' && depth === 0 && /[a-zA-Z]/.test(nxt || '')) {
      const m = /^#[\w-]+/.exec(src.slice(i))!;
      push(m[0], C.fn);
      i += m[0].length;
      continue;
    }
    if (ch === '#' && /[0-9a-fA-F]/.test(nxt || '')) {
      const m = /^#[0-9a-fA-F]{3,8}\b/.exec(src.slice(i));
      if (m && m[0].length >= 4) { push(m[0], C.number); i += m[0].length; continue; }
    }
    if (ch === '.' && depth === 0 && /[a-zA-Z_-]/.test(nxt || '')) {
      const m = /^\.[\w-]+/.exec(src.slice(i))!;
      push(m[0], C.fn);
      i += m[0].length;
      continue;
    }
    if (ch === ':' && depth === 0) {
      const m = /^::?[\w-]+/.exec(src.slice(i));
      if (m) { push(m[0], C.control); i += m[0].length; continue; }
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(nxt || ''))) {
      const m = /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|deg|fr|pt)?/.exec(src.slice(i));
      if (m) { push(m[0], C.number); i += m[0].length; continue; }
    }
    if (/[A-Za-z_-]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[\w-]/.test(src[j]!)) j++;
      const word = src.slice(i, j);
      let k = j;
      while (k < src.length && /\s/.test(src[k]!)) k++;
      const nextCh = src[k] || '';
      if (depth === 0) push(word, nextCh === '{' || nextCh === ',' || nextCh === ':' || nextCh === '>' ? C.type : C.plain);
      else if (nextCh === '(') push(word, C.fn);
      else if (nextCh === ':') push(word, C.key);
      else push(word, /^[A-Z]+$/.test(word) ? C.plain : C.plain);
      i = j;
      continue;
    }
    push(ch, C.punct);
    i++;
  }
  return out;
}

const PY_CONTROL = new Set(['if', 'elif', 'else', 'for', 'while', 'return', 'try', 'except', 'finally', 'raise', 'with', 'as', 'assert', 'break', 'continue', 'yield', 'pass', 'lambda', 'await', 'async', 'global', 'nonlocal', 'match', 'case', 'del']);
const PY_KEYWORDS = new Set(['def', 'class', 'import', 'from', 'and', 'or', 'not', 'in', 'is', 'True', 'False', 'None', 'self']);
const PY_BUILTINS = new Set(['print', 'len', 'range', 'str', 'int', 'float', 'list', 'dict', 'set', 'tuple', 'bool', 'open', 'enumerate', 'zip', 'map', 'filter', 'sum', 'min', 'max', 'abs', 'sorted', 'isinstance', 'super', 'type', 'input']);

function lexPython(src: string): Piece[] {
  const out: Piece[] = [];
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  let i = 0;
  let afterDef = false;
  let afterClass = false;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '#') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = src.length;
      push(src.slice(i, j), C.comment);
      i = j;
      continue;
    }
    // Strings with optional prefixes (f, r, b, u) and triple quotes.
    const sm = /^(?:[rRbBfFuU]{0,2})("""|'''|"|')/.exec(src.slice(i));
    if (sm && (sm[0].length === sm[1]!.length || isWordStart(ch))) {
      const quote = sm[1]!;
      const start = i + sm[0].length;
      if (quote.length === 3) {
        const end = src.indexOf(quote, start);
        const stop = end < 0 ? src.length : end + 3;
        push(src.slice(i, stop), C.string);
        i = stop;
      } else {
        const j = scanString(src, start - 1);
        push(src.slice(i, j), C.string);
        i = j;
      }
      afterDef = false; afterClass = false;
      continue;
    }
    if (ch === '@' && /^@[A-Za-z_]/.test(src.slice(i))) {
      const m = /^@[\w.]+/.exec(src.slice(i))!;
      push(m[0], C.fn);
      i += m[0].length;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.[\d_]*)?(?:[eE][+-]?\d+)?|\.\d+)/.exec(src.slice(i))!;
      push(m[0], C.number);
      i += m[0].length;
      continue;
    }
    if (isWordStart(ch)) {
      let j = i + 1;
      while (j < src.length && isWord(src[j]!)) j++;
      const word = src.slice(i, j);
      let k = j;
      while (k < src.length && (src[k] === ' ' || src[k] === '\t')) k++;
      const nextCh = src[k] || '';
      let color: string = C.plain;
      if (afterDef) color = C.fn;
      else if (afterClass) color = C.type;
      else if (PY_CONTROL.has(word)) color = C.control;
      else if (PY_KEYWORDS.has(word)) color = word === 'self' ? C.attr : C.keyword;
      else if (nextCh === '(') color = C.fn;
      else if (PY_BUILTINS.has(word)) color = C.fn;
      push(word, color);
      afterDef = word === 'def';
      afterClass = word === 'class';
      i = j;
      continue;
    }
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      afterDef = afterDef && ch === ' ';
      afterClass = afterClass && ch === ' ';
    }
    push(ch, C.punct);
    i++;
  }
  return out;
}

const SH_CONTROL = new Set(['if', 'then', 'else', 'elif', 'fi', 'for', 'while', 'until', 'do', 'done', 'case', 'esac', 'function', 'return', 'break', 'continue']);
const SH_KEYWORDS = new Set(['export', 'local', 'readonly', 'declare', 'unset', 'source', 'alias', 'set', 'in']);

function lexShell(src: string): Piece[] {
  const out: Piece[] = [];
  const push = (t: string, c: string) => { if (t) out.push({ t, c }); };
  let i = 0;
  let commandPos = true;
  while (i < src.length) {
    const ch = src[i]!;
    const nxt = src[i + 1];
    if (ch === '#' && (i === 0 || /\s/.test(src[i - 1]!))) {
      let j = src.indexOf('\n', i);
      if (j < 0) j = src.length;
      push(src.slice(i, j), C.comment);
      i = j;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const j = scanString(src, i);
      push(src.slice(i, j), C.string);
      i = j;
      commandPos = false;
      continue;
    }
    if (ch === '$') {
      const m = /^\$(?:\{[^}]*\}|[A-Za-z_]\w*|[0-9@#?$!*-])/.exec(src.slice(i));
      if (m) { push(m[0], C.attr); i += m[0].length; commandPos = false; continue; }
    }
    if (/[0-9]/.test(ch)) {
      const m = /^\d+(?:\.\d+)?/.exec(src.slice(i))!;
      push(m[0], C.number);
      i += m[0].length;
      continue;
    }
    if (ch === '-' && /[A-Za-z-]/.test(nxt || '')) {
      const m = /^--?[A-Za-z][\w-]*/.exec(src.slice(i));
      if (m) { push(m[0], C.keyword); i += m[0].length; continue; }
    }
    if (ch === '\n') { push(ch, C.plain); i++; commandPos = true; continue; }
    if (ch === ' ' || ch === '\t' || ch === '\r') { push(ch, C.plain); i++; continue; }
    if (ch === '|' || ch === '&' || ch === ';') {
      const two = src.slice(i, i + 2);
      if (two === '||' || two === '&&') { push(two, C.punct); i += 2; } else { push(ch, C.punct); i++; }
      commandPos = true;
      continue;
    }
    if (/[A-Za-z_./~]/.test(ch)) {
      let j = i + 1;
      while (j < src.length && /[A-Za-z0-9_./~:-]/.test(src[j]!)) j++;
      const word = src.slice(i, j);
      let color: string = C.plain;
      if (SH_CONTROL.has(word)) color = C.control;
      else if (SH_KEYWORDS.has(word)) color = C.keyword;
      else if (commandPos) color = C.fn;
      push(word, color);
      i = j;
      if (word === 'sudo') commandPos = true;
      else if (SH_KEYWORDS.has(word) || SH_CONTROL.has(word)) commandPos = word !== 'then' && word !== 'do' && word !== 'in';
      else commandPos = false;
      continue;
    }
    if (ch === '>' || ch === '<' || ch === '=') {
      push(ch, C.punct); i++; continue;
    }
    push(ch, C.punct);
    i++;
  }
  return out;
}

/** Source text to one flat list of coloured pieces. */
function lex(code: string, lang: string): Piece[] {
  switch (normalizeLang(lang)) {
    case 'html': return lexHtml(code);
    case 'css': return lexCss(code);
    case 'javascript': return lexJs(code, false);
    case 'typescript': return lexJs(code, true);
    case 'json': return lexJson(code);
    case 'python': return lexPython(code);
    case 'shell': return lexShell(code);
    case 'xml':
    case 'svg': return lexHtml(code);
    default: return [{ t: code, c: C.plain }];
  }
}

function highlight(code: string, lang: string) {
  const tokens = lex(code, lang);
  const lines: Piece[][] = [[]];
  for (const tok of tokens) {
    const parts = tok.t.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) lines.push([]);
      if (part) lines[lines.length - 1]!.push({ t: part, c: tok.c });
    });
  }
  return lines.map((pieces, li) => (
    <Text key={li} style={styles.codeLine} selectable>
      {pieces.length ? pieces.map((p, i) => <Text key={i} style={{ color: p.c }}>{p.t}</Text>) : null}
      {'\n'}
    </Text>
  ));
}

/** A code block: one box, full code, VS Code colours, language, Copy and Edit. */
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
        <Text style={styles.codeLang}>{langLabel(lang)}</Text>
        <View style={styles.codeTools}>
          {editing ? (
            <Pressable onPress={commit} hitSlop={8} style={styles.codeBtn} accessibilityRole="button" accessibilityLabel="Save" testID="code-save">
              <Text style={styles.saveText}>Save</Text>
            </Pressable>
          ) : (
            <Pressable onPress={() => { setDraft(value); setEditing(true); }} hitSlop={8} style={styles.codeBtn} accessibilityRole="button" accessibilityLabel="Edit" testID="code-edit">
              <Text style={styles.codeBtnText}>Edit</Text>
            </Pressable>
          )}
          <Pressable onPress={copy} hitSlop={8} style={styles.codeBtn} accessibilityRole="button" accessibilityLabel="Copy" testID="code-copy">
            <Text style={styles.codeBtnText}>{copied ? 'Copied' : 'Copy'}</Text>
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
          testID="code-editor"
        />
      ) : (
        <View style={styles.codeBody}>{rendered}</View>
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Block splitting: fenced code, plus code the model sends with no fences.
// ---------------------------------------------------------------------------

type Part = { kind: 'text' | 'code'; body: string; lang?: string };

const HTML_DOC_START = /^\s*(?:<!DOCTYPE\s+html\b|<html[\s>])/i;
const HTML_SNIPPET_START = /^\s*<(?:head|body|div|main|section|header|footer|nav|style|script|canvas|svg|table|form|ul|ol|h[1-6]|p|button|template)\b[^>]*>/i;
const HTML_LINE = /^\s*(?:<\/?[a-zA-Z!][^>]*>|<!--)/;
const CSS_START = /^\s*(?:@(?:media|keyframes|font-face|supports)[^{;]*\{?|\*|:root|html|body|[.#]?[A-Za-z][\w-]*(?:\s*[>+~]\s*[.#]?[A-Za-z][\w-]*|[:\[][^\]{]*|\s*,\s*[.#]?[A-Za-z][\w-]*)*)\s*\{\s*$/;
const PY_START = /^\s*(?:async\s+def\s+\w+\s*\(|def\s+\w+\s*\(|class\s+\w+.*:|import\s+[\w.]+(?:\s+as\s+\w+)?\s*$|from\s+[\w.]+\s+import\s+|@\w+(?:\.\w+)*\s*(?:\(|$)|print\s*\()/;
const SHELL_START = /^\s*(?:#!\/.*\b(?:sh|bash|zsh)\b|\$\s+\S|(?:sudo|npm|npx|yarn|pnpm|git|cd|curl|wget|chmod|chown|docker|kubectl|brew|apt-get|apt|pip3?|python3?|node|echo|export|mkdir|rm|cp|mv|ls|cat|touch|source|ssh|tar|unzip|grep|find|make)\b)/;
const JS_START = /^\s*(?:const|let|var|function|async\s+function|class|import\s+.+\s+from\s+|export\s+(?:default|const|let|var|function|class|async|\{)|interface\s+\w+|type\s+\w+\s*=|enum\s+\w+|module\.exports|require\s*\()/;
const JSON_START = /^\s*(?:\{\s*$|\[\s*$|\{\s*"|\[\s*\{|\{\s*"[^"]+"\s*:)/;
const TS_HINT = /^\s*(?:interface\s+\w+|type\s+\w+\s*=|enum\s+\w+|namespace\s+\w+|declare\s+)/m;
const TS_TYPE = /:\s*(?:string|number|boolean|void|any|unknown|never|object|Record<|Array<|[A-Z]\w*(?:<[^>]*>)?(?:\[\])?)\b/;

function braceDelta(line: string) {
  let d = 0;
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) { if (c === quote && line[i - 1] !== '\\') quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') d++;
    else if (c === '}') d--;
  }
  return d;
}

function htmlDocEnd(lines: string[], start: number): number {
  for (let j = start; j < lines.length; j++) {
    if (/<\/html>/i.test(lines[j]!)) return j;
  }
  return lines.length - 1;
}

function looksJsLine(line: string) {
  const t = line.trim();
  if (!t) return true;
  if (/^(?:\/\/|\/\*|\*|\*\/)/.test(t)) return true;
  if (/^(?:const|let|var|function|async|await|return|if|else|for|while|do|switch|case|default|break|continue|try|catch|finally|throw|class|extends|import|export|from|new|delete|typeof|instanceof|this|super|interface|type|enum|public|private|protected|readonly|static)\b/.test(t)) return true;
  if (/^[}\]);]/.test(t)) return true;
  if (/^\s/.test(line)) return true;
  if (/[;{}()=<>]|=>/.test(t) && !/^[A-Z][a-z]+ [a-z]+\b/.test(t)) return true;
  return false;
}

/** Split plain text into prose and raw code runs (no fences). */
function splitUnfenced(text: string): Part[] {
  const out: Part[] = [];
  const lines = text.split('\n');
  let textBuf: string[] = [];
  const flushText = () => {
    if (textBuf.length) {
      const body = textBuf.join('\n');
      if (body.trim()) out.push({ kind: 'text', body });
      textBuf = [];
    }
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    // 1. Full raw HTML page: <!DOCTYPE html> or <html> ... </html>
    if (HTML_DOC_START.test(line)) {
      flushText();
      const end = htmlDocEnd(lines, i);
      let body = lines.slice(i, end + 1).join('\n');
      const m = /<\/html>/i.exec(lines[end] || '');
      if (m) {
        const trailing = (lines[end] || '').slice(m.index + m[0].length).trim();
        body = body.replace(/(<\/html>)[\s\S]*$/i, '$1');
        if (trailing) textBuf.push(trailing);
      }
      out.push({ kind: 'code', body: body.trim(), lang: 'html' });
      i = end + 1;
      continue;
    }

    // 2. Raw HTML snippet: a run of tag lines (style, script, div, svg...)
    if (HTML_SNIPPET_START.test(line)) {
      let j = i;
      let tagLines = 0;
      let sawClose = false;
      while (j < lines.length) {
        const t = lines[j]!.trim();
        if (!t) {
          if (tagLines >= 2 && j + 1 < lines.length && HTML_LINE.test(lines[j + 1]!)) { j++; continue; }
          break;
        }
        if (HTML_LINE.test(lines[j]!)) {
          if (/<\/[a-zA-Z]|<style[\s>]|<script[\s>]|<svg[\s>]/i.test(t)) sawClose = true;
          tagLines++;
          j++;
          continue;
        }
        break;
      }
      if (tagLines >= 2 || (tagLines >= 1 && sawClose)) {
        flushText();
        out.push({ kind: 'code', body: lines.slice(i, j).join('\n').trim(), lang: 'html' });
        i = j;
        continue;
      }
    }

    // 3. CSS rules with braces.
    if (CSS_START.test(line) || (/^[^{}"'`]*\{[^}]+\}/.test(line.trim()) && !/^(?:const|let|var|function|if|for|while)\b/.test(line.trim()))) {
      let j = i;
      let depth = 0;
      let opened = false;
      while (j < lines.length) {
        const d = braceDelta(lines[j]!);
        depth += d;
        if (d > 0) opened = true;
        j++;
        if (opened && depth <= 0) break;
        if (!opened && j > i) break;
      }
      if (opened && depth <= 0) {
        flushText();
        out.push({ kind: 'code', body: lines.slice(i, j).join('\n').trim(), lang: 'css' });
        i = j;
        continue;
      }
    }

    // 4. JSON object or array.
    if (JSON_START.test(line)) {
      let j = i;
      let depth = 0;
      let sawBrace = false;
      while (j < lines.length) {
        const t = lines[j]!;
        for (const c of t) {
          if (c === '{' || c === '[') { depth++; sawBrace = true; }
          else if (c === '}' || c === ']') depth = Math.max(0, depth - 1);
        }
        j++;
        if (sawBrace && depth <= 0) break;
      }
      const body = lines.slice(i, j).join('\n').trim();
      let ok = false;
      if (/^[{[]/.test(body)) {
        try { JSON.parse(body); ok = true; } catch { ok = /"[^"]+"\s*:/.test(body) && /[}\]]\s*$/.test(body); }
      }
      if (ok) {
        flushText();
        out.push({ kind: 'code', body, lang: 'json' });
        i = j;
        continue;
      }
    }

    // 5. Python code with strong start markers.
    if (PY_START.test(line)) {
      let j = i + 1;
      while (j < lines.length) {
        const t = lines[j]!;
        if (!t.trim()) {
          if (j + 1 < lines.length && (/^\s/.test(lines[j + 1]!) || PY_START.test(lines[j + 1]!))) { j++; continue; }
          break;
        }
        if (/^\s/.test(t) || /^\s*#/.test(t) || PY_START.test(t) || /^[A-Za-z_][\w.]*\s*\(.*\)\s*$/.test(t)) { j++; continue; }
        break;
      }
      flushText();
      out.push({ kind: 'code', body: lines.slice(i, j).join('\n').trim(), lang: 'python' });
      i = j;
      continue;
    }

    // 6. Shell commands.
    if (SHELL_START.test(line)) {
      let j = i + 1;
      while (j < lines.length) {
        const t = lines[j]!;
        if (!t.trim()) break;
        if (/^\s/.test(t) || /^(?:\||&&|\|\|)/.test(t.trim()) || SHELL_START.test(t) || /\\\s*$/.test(t)) { j++; continue; }
        break;
      }
      flushText();
      out.push({ kind: 'code', body: lines.slice(i, j).join('\n').trim(), lang: 'shell' });
      i = j;
      continue;
    }

    // 7. JavaScript / TypeScript.
    if (JS_START.test(line)) {
      let j = i + 1;
      let depth = braceDelta(line);
      while (j < lines.length) {
        const t = lines[j]!;
        if (!t.trim()) {
          if (depth > 0) { j++; continue; }
          if (j + 1 < lines.length && looksJsLine(lines[j + 1]!)) { j++; continue; }
          break;
        }
        if (looksJsLine(t)) {
          depth += braceDelta(t);
          j++;
          continue;
        }
        break;
      }
      const body = lines.slice(i, j).join('\n').trim();
      const lang = TS_HINT.test(body) || TS_TYPE.test(body) ? 'typescript' : 'javascript';
      flushText();
      out.push({ kind: 'code', body, lang });
      i = j;
      continue;
    }

    textBuf.push(line);
    i++;
  }
  flushText();
  return out;
}

/**
 * Split an answer into text and code blocks, even while a fence is still
 * open. Unfenced HTML, CSS, JS, TS, JSON, Python and shell are detected too.
 * A fence that a continuation opens right after closing the last one
 * ("```html" on its own line inside the code) keeps the same code block,
 * so a long answer stays one box.
 */
export function splitBlocks(text: string): Part[] {
  const out: Part[] = [];
  const lines = text.split('\n');
  let inCode = false;
  let lang = '';
  let buf: string[] = [];
  const flushText = () => {
    if (buf.length) {
      const body = buf.join('\n');
      if (body.trim()) {
        for (const p of splitUnfenced(body)) out.push(p);
      }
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
      } else {
        buf.push(line);
      }
    }
  }
  if (inCode) flushCode();
  else flushText();
  return out;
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

export function Markdown({ text, color = '#F4F4F5' }: { text: string; color?: string }) {
  const base: TextStyle = { color, fontSize: 17, lineHeight: 25 };
  const blocks: React.ReactNode[] = [];
  const parts = useMemo(() => splitBlocks(text), [text]);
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
  codeBox: { alignSelf: 'stretch', maxWidth: '100%', overflow: 'hidden', backgroundColor: '#1E1E1E', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: '#2D2D30', paddingTop: 8, paddingBottom: 12, paddingHorizontal: 12, marginTop: 4, marginBottom: 14 },
  codeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  codeLang: { color: '#858585', fontSize: 12, fontWeight: '600', fontFamily: mono },
  codeTools: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  codeBtn: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 6, backgroundColor: 'rgba(255,255,255,0.06)' },
  codeBtnText: { color: '#C5CBD4', fontSize: 12, fontWeight: '600' },
  saveText: { color: '#0DB14B', fontSize: 12, fontWeight: '700' },
  codeBody: { alignSelf: 'stretch' },
  codeLine: { fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: C.plain },
  code: { fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: C.plain },
  codeInput: { minHeight: 120, padding: 0 },
  hr: { height: StyleSheet.hairlineWidth, backgroundColor: '#3A3A3F', marginVertical: 14 },
});
