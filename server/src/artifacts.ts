/**
 * Files that Build mode delivers: a multi-file project zipped and sent to the
 * app, plus SVG drawings the answer wrote as code.
 */
import { deflateRawSync } from 'node:zlib';

export type BuildArtifact = {
  name: string;
  mime: string;
  /** Text content (SVG, code files). */
  content?: string;
  /** Base64 bytes (ZIP). */
  data?: string;
};

/** Files written by the model in ```file path="name" blocks. */
export function projectFiles(answer: string): Array<{ name: string; content: string }> {
  const out: Array<{ name: string; content: string }> = [];
  const re = /```file[ \t]+path=["']([^"'\n]+)["'][ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer))) {
    const name = m[1]!.replace(/^[./\\]+/, '').replace(/\.\./g, '').slice(0, 120);
    if (name) out.push({ name, content: m[2]!.replace(/\n$/, '') });
  }
  return out;
}

/** One SVG drawing from a ```svg block (complete <svg>...</svg> only). */
export function svgFromAnswer(answer: string): string | null {
  const re = /```(?:svg|xml|html)?[ \t]*\r?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(answer))) {
    const raw = m[1]!.trim();
    if (/^<svg[\s>]/i.test(raw) && /<\/svg>/i.test(raw) && raw.length > 60) return raw;
  }
  const bare = /<svg[\s>][\s\S]*?<\/svg>/i.exec(answer);
  return bare && bare[0].length > 60 ? bare[0] : null;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP file (deflate) from named text files. */
export function makeZip(files: Array<{ name: string; content: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const raw = Buffer.from(file.content, 'utf8');
    const packed = deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, packed);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** Every downloadable artifact a Build answer contains. */
export function buildArtifacts(answer: string): BuildArtifact[] {
  const out: BuildArtifact[] = [];
  const files = projectFiles(answer);
  if (files.length >= 2) {
    const zip = makeZip(files);
    out.push({ name: 'project.zip', mime: 'application/zip', data: zip.toString('base64') });
  }
  const svg = svgFromAnswer(answer);
  if (svg) out.push({ name: 'drawing.svg', mime: 'image/svg+xml', content: svg });
  return out;
}
