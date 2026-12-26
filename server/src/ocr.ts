/**
 * Photo reading for GNX Smith: clean up phone photos of notebook pages before
 * OCR, call the free OCR.space service, and tidy the text for math and schoolwork.
 */
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

export type GrayImage = { width: number; height: number; gray: Uint8Array };
export type PreparedImage = { mimeType: 'image/jpeg'; data: string };

const OCR_ENDPOINT = 'https://api.ocr.space/parse/image';
/** The free OCR.space key allows about one request per second. */
const OCR_PAUSE_MS = 1200;

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Decode a JPEG or PNG photo to 8-bit grayscale. Other formats return null. */
export function decodeGray(mimeType: string, base64: string): GrayImage | null {
  try {
    const mime = mimeType.toLowerCase().trim();
    const buf = Buffer.from(base64.replace(/^data:[^,]+,/, ''), 'base64');
    if (!buf.length) return null;
    let width = 0;
    let height = 0;
    let rgba: Uint8Array;
    // Sniff the real format first: a photo can be saved with the wrong name.
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8;
    const wantPng = isPng || (!isJpeg && mime === 'image/png');
    const wantJpeg = isJpeg || (!isPng && (mime === 'image/jpeg' || mime === 'image/jpg'));
    if (wantPng) {
      const png = PNG.sync.read(buf);
      width = png.width;
      height = png.height;
      rgba = png.data;
    } else if (wantJpeg) {
      const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
      width = decoded.width;
      height = decoded.height;
      rgba = decoded.data;
    } else {
      return null;
    }
    if (width < 8 || height < 8) return null;
    const gray = new Uint8Array(width * height);
    for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
      const r = rgba[j] ?? 0;
      const g = rgba[j + 1] ?? 0;
      const b = rgba[j + 2] ?? 0;
      const a = rgba[j + 3] ?? 255;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      gray[i] = Math.max(0, Math.min(255, Math.round((lum * a + 255 * (255 - a)) / 255)));
    }
    return { width, height, gray };
  } catch {
    return null;
  }
}

/** Otsu's threshold: splits a page into dark ink and the light paper. */
export function otsuThreshold(gray: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of gray) hist[v] = (hist[v] ?? 0) + 1;
  const total = gray.length;
  if (!total) return 128;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * (hist[i] ?? 0);
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t] ?? 0;
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * (hist[t] ?? 0);
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

type Box = { x0: number; y0: number; x1: number; y1: number; count: number };

function maskBox(gray: Uint8Array, width: number, height: number, test: (v: number) => boolean): Box | null {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const v = gray[row + x] ?? 255;
      if (!test(v)) continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (count === 0 || x1 < x0 || y1 < y0) return null;
  return { x0, y0, x1, y1, count };
}

function crop(gray: Uint8Array, width: number, height: number, box: Box): GrayImage {
  const w = box.x1 - box.x0 + 1;
  const h = box.y1 - box.y0 + 1;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const from = (box.y0 + y) * width + box.x0;
    out.set(gray.subarray(from, from + w), y * w);
  }
  return { width: w, height: h, gray: out };
}

/**
 * Crop to the page and then to the written area, stretch the contrast so ink is
 * near black and paper near white, and upscale for better OCR on small writing.
 */
export function preprocessPhoto(mimeType: string, base64: string): PreparedImage | null {
  const decoded = decodeGray(mimeType, base64);
  if (!decoded) return null;
  let { width, height, gray } = decoded;

  // 1. Crop to the bright paper area when the photo shows a page on a darker desk.
  const brightT = otsuThreshold(gray);
  const bright = maskBox(gray, width, height, v => v > brightT);
  const total = width * height;
  if (bright && bright.count / total > 0.2 && bright.count / total < 0.995) {
    const pad = Math.round(Math.max(width, height) * 0.015);
    const box: Box = {
      x0: Math.max(0, bright.x0 - pad),
      y0: Math.max(0, bright.y0 - pad),
      x1: Math.min(width - 1, bright.x1 + pad),
      y1: Math.min(height - 1, bright.y1 + pad),
      count: bright.count,
    };
    const area = (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);
    if (area < total * 0.96) {
      ({ width, height, gray } = crop(gray, width, height, box));
    }
  }

  // 2. Crop to the ink area, with a margin, so the writing fills the image.
  const inkT = otsuThreshold(gray);
  const ink = maskBox(gray, width, height, v => v <= inkT);
  if (ink && ink.count > 30 && inkT < 210) {
    const area = (ink.x1 - ink.x0 + 1) * (ink.y1 - ink.y0 + 1);
    const pageArea = width * height;
    if (area / pageArea > 0.004 && area / pageArea < 0.85) {
      const pad = Math.round(Math.max(ink.x1 - ink.x0, ink.y1 - ink.y0) * 0.08) + 8;
      ({ width, height, gray } = crop(gray, width, height, {
        x0: Math.max(0, ink.x0 - pad),
        y0: Math.max(0, ink.y0 - pad),
        x1: Math.min(width - 1, ink.x1 + pad),
        y1: Math.min(height - 1, ink.y1 + pad),
        count: ink.count,
      }));
    }
  }

  // 3. Contrast boost: stretch dark and light percentiles, lighten grid lines.
  const hist = new Array<number>(256).fill(0);
  for (const v of gray) hist[v] = (hist[v] ?? 0) + 1;
  const pick = (fraction: number) => {
    const target = gray.length * fraction;
    let seen = 0;
    for (let i = 0; i < 256; i++) {
      seen += hist[i] ?? 0;
      if (seen >= target) return i;
    }
    return 255;
  };
  const lo = pick(0.02);
  const hi = pick(0.98);
  const stretched = new Uint8Array(gray.length);
  const range = Math.max(1, hi - lo);
  for (let i = 0; i < gray.length; i++) {
    const t = Math.max(0, Math.min(1, ((gray[i] ?? 0) - lo) / range));
    // Slightly lighten the middle tones so faint grid lines fade away.
    stretched[i] = Math.round(255 * Math.pow(t, 1.12));
  }
  gray = stretched;

  // 4. Upscale small writing. Keep the long side around 1800 px.
  const scale = Math.min(3, Math.max(1.2, 1800 / Math.max(width, height)));
  function upscaleInPlace() {
    const s = Math.min(scale, Math.max(1, 2400 / Math.max(width, height)));
    if (s <= 1.05) return;
    const nw = Math.max(1, Math.round(width * s));
    const nh = Math.max(1, Math.round(height * s));
    const out = new Uint8Array(nw * nh);
    for (let y = 0; y < nh; y++) {
      const sy = Math.min(height - 1, Math.max(0, (y + 0.5) / s - 0.5));
      const y0 = Math.floor(sy);
      const y1 = Math.min(height - 1, y0 + 1);
      const fy = sy - y0;
      for (let x = 0; x < nw; x++) {
        const sx = Math.min(width - 1, Math.max(0, (x + 0.5) / s - 0.5));
        const x0 = Math.floor(sx);
        const x1 = Math.min(width - 1, x0 + 1);
        const fx = sx - x0;
        const a = gray[y0 * width + x0] ?? 255;
        const b = gray[y0 * width + x1] ?? 255;
        const c = gray[y1 * width + x0] ?? 255;
        const d = gray[y1 * width + x1] ?? 255;
        const top = a + (b - a) * fx;
        const bottom = c + (d - c) * fx;
        out[y * nw + x] = Math.round(top + (bottom - top) * fy);
      }
    }
    gray = out;
    width = nw;
    height = nh;
  }
  upscaleInPlace();

  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    const v = gray[i] ?? 255;
    rgba[j] = v;
    rgba[j + 1] = v;
    rgba[j + 2] = v;
    rgba[j + 3] = 255;
  }
  const raw = jpeg.encode({ data: rgba, width, height }, 90).data;
  let bytes = Buffer.from(raw);
  if (bytes.length > 900_000) {
    bytes = Buffer.from(jpeg.encode({ data: rgba, width, height }, 68).data);
  }
  return { mimeType: 'image/jpeg', data: bytes.toString('base64') };
}

const SUPERS: Record<string, string> = {
  '¹': '^1', '²': '^2', '³': '^3', '⁴': '^4', '⁵': '^5',
  '⁶': '^6', '⁷': '^7', '⁸': '^8', '⁹': '^9', '⁰': '^0',
};

function normalizeSymbols(text: string): string {
  let out = text.replace(/\r\n?/g, '\n');
  out = out.replace(/[−–—]/g, '-').replace(/[×✕✖]/g, '*').replace(/[÷∕]/g, '/');
  out = out.replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/≠/g, '!=');
  out = out.replace(/√/g, 'sqrt').replace(/π/g, 'pi').replace(/∞/g, 'infinity');
  out = out.replace(/½/g, '1/2').replace(/¼/g, '1/4').replace(/¾/g, '3/4');
  out = out.replace(/[¹²³⁴⁵⁶⁷⁸⁹⁰]/g, ch => SUPERS[ch] ?? ch);
  return out.replace(/\u00a0/g, ' ');
}

/**
 * Tidy text read from a photo. Ordinary sentences keep their words; math lines
 * get clean operators and powers, like "x22-5x+6=0" -> "x^2 - 5x + 6 = 0".
 */
export function cleanPhotoText(raw: string): string {
  const lines = normalizeSymbols(raw).split('\n').map(line => {
    const trimmed = line.replace(/[ \t]{2,}/g, ' ').trim();
    if (!trimmed) return '';
    const mathy = /[xXyY(=+\-*/^]/.test(trimmed) && /\d/.test(trimmed);
    if (!mathy) return trimmed;
    let l = trimmed;
    // OCR often reads a small superscript 2 as "2" or "22" right after x or y.
    l = l.replace(/\b([xXyY])([23])\2(?!\d)/g, '$1^$2');
    l = l.replace(/\b([xXyY])([234])(?![\d.])/g, '$1^$2');
    l = l.replace(/\s*=\s*/g, ' = ');
    l = l.replace(/\s*\+\s*/g, ' + ');
    l = l.replace(/\s*-\s*/g, ' - ');
    l = l.replace(/\s*\*\s*/g, ' * ');
    l = l.replace(/\s*\/\s*/g, ' / ');
    l = l.replace(/\s*\^\s*/g, '^');
    l = l.replace(/[ \t]{2,}/g, ' ').trim();
    return l;
  });
  return lines.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 6000);
}

/** True when the text looks like a math exercise or schoolwork. */
export function looksLikeSchoolwork(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/\b(solve|calculate|compute|simplify|evaluate|factor|expand|differentiate|integrate|equation|homework|schoolwork|worksheet|exercise|quiz|find x|find y|correct answer|fill in|mark the|choose the|true or false|word problem)\b/i.test(t)) {
    return true;
  }
  const lines = t.split('\n');
  for (const line of lines) {
    if (/[=^√π]|[\d)]\s*[+\-*/×÷]\s*[\d(]|\b[xy]\s*[²³]|\b[xy]\s*=|\d\s*\/\s*\d/.test(line)) {
      if (/\d/.test(line) || /\b[xy]\b/i.test(line)) return true;
    }
  }
  const operators = (t.match(/[=+\-*/×÷^]/g) || []).length;
  return operators >= 2 && /\d/.test(t);
}

/** True when the app's Solve label or Dasgar's own words ask for a solution. */
export function isSolveRequest(text: string): boolean {
  return /\[solve\]|\bsolve\b/i.test(text) || /\b(work (it|this) out|do my homework)\b/i.test(text);
}

type OcrResult = { text: string; rateLimited?: boolean; retryAfter?: number };

async function callOcrSpace(image: string, doFetch: typeof fetch, language: string, key: string): Promise<OcrResult> {
  const body = new URLSearchParams({
    base64Image: image,
    language,
    isOverlayRequired: 'false',
    scale: 'true',
    detectOrientation: 'true',
    OCREngine: '2',
  });
  try {
    const res = await doFetch(OCR_ENDPOINT, {
      method: 'POST',
      headers: {
        apikey: key,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    if (res.status === 429) {
      let retryAfter = OCR_PAUSE_MS;
      let exhausted = false;
      try {
        const json = await res.json() as any;
        if (typeof json?.retryAfter === 'number' && json.retryAfter > 0) retryAfter = json.retryAfter;
        // E581/E584: the shared demo key is used up for hours. Retrying is pointless.
        if (/^E58[14]\b/.test(String(json?.error || ''))) exhausted = true;
      } catch { /* keep the default pause */ }
      return exhausted ? { text: '' } : { text: '', rateLimited: true, retryAfter };
    }
    if (!res.ok) return { text: '' };
    const json = await res.json() as any;
    const text = Array.isArray(json?.ParsedResults)
      ? json.ParsedResults.map((r: any) => String(r?.ParsedText || '')).join('\n').trim()
      : '';
    return { text };
  } catch {
    return { text: '' };
  }
}

/** One OCR.space call, with one short pause and retry when the free key is rate limited. */
async function ocrSpaceWithRetry(image: string, doFetch: typeof fetch, language: string, key: string): Promise<string> {
  let result = await callOcrSpace(image, doFetch, language, key);
  if (result.rateLimited) {
    // The shared free key sends the wait time in the answer; stay kind to it.
    const wait = Math.min(15_000, Math.max(600, result.retryAfter ?? OCR_PAUSE_MS));
    await pause(wait);
    result = await callOcrSpace(image, doFetch, language, key);
  }
  return result.text;
}

/**
 * Read a photo with OCR.space. A cleaned, cropped, upscaled copy is tried first;
 * the original photo is used when that yields nothing, so normal text photos
 * keep working too.
 */
export async function readPhotoText(mimeType: string, data: string, doFetch: typeof fetch = fetch): Promise<string> {
  const mime = /^image\/[a-z0-9.+-]+$/i.test(mimeType) ? mimeType : 'image/jpeg';
  const key = (process.env.OCR_SPACE_KEY || 'helloworld').trim();
  const language = (process.env.OCR_SPACE_LANGUAGE || 'eng').trim() || 'eng';
  const original = `data:${mime};base64,${data.replace(/^data:[^,]+,/, '')}`;
  const prepared = preprocessPhoto(mime, data);
  const candidates: string[] = [];
  if (prepared) candidates.push(`data:${prepared.mimeType};base64,${prepared.data}`);
  candidates.push(original);

  let best = '';
  for (let i = 0; i < candidates.length; i++) {
    if (i > 0) await pause(OCR_PAUSE_MS);
    const text = await ocrSpaceWithRetry(candidates[i]!, doFetch, language, key);
    const cleaned = cleanPhotoText(text);
    // A real result (some letters or digits) is enough; skip the second call.
    if (cleaned.replace(/[^A-Za-z0-9]/g, '').length >= 3) {
      best = cleaned;
      break;
    }
    if (cleaned.length > best.length) best = cleaned;
  }
  return best;
}
