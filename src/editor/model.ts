/**
 * The edit itself: a small plain object, so undo, redo and versions are cheap.
 * Nothing here needs the network. The picture is one file on the phone, and the
 * edit is a list of settings on top of it.
 */

/** A window on the picture, 0..1 of the current view. */
export type Rect = { x: number; y: number; w: number; h: number };

export type Expand = { t: number; r: number; b: number; l: number };

/** Every slider is -100..100, or 0..100 where a value cannot go below zero. */
export type Adjust = {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  highlights: number;
  shadows: number;
  sharpen: number;
  blur: number;
  vignette: number;
  grain: number;
};

export const NO_ADJUST: Adjust = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  highlights: 0,
  shadows: 0,
  sharpen: 0,
  blur: 0,
  vignette: 0,
  grain: 0,
};

export type FilterId = 'none' | 'mono' | 'film' | 'warm' | 'cool' | 'punch' | 'fade';

export const FILTERS: Array<{ id: FilterId; name: string; look: Partial<Adjust> }> = [
  { id: 'none', name: 'Original', look: {} },
  { id: 'mono', name: 'Mono', look: { saturation: -100, contrast: 8 } },
  { id: 'film', name: 'Film', look: { contrast: 14, saturation: -8, warmth: 12, grain: 14, vignette: 20 } },
  { id: 'warm', name: 'Warm', look: { warmth: 34, brightness: 4, saturation: 6 } },
  { id: 'cool', name: 'Cool', look: { warmth: -30, saturation: 4, contrast: 4 } },
  { id: 'punch', name: 'Punch', look: { contrast: 26, saturation: 22, sharpen: 20 } },
  { id: 'fade', name: 'Fade', look: { contrast: -18, shadows: 20, saturation: -12 } },
];

export type FontId = 'sans' | 'serif' | 'mono';

export type TextLayer = {
  id: string;
  kind: 'text';
  text: string;
  font: FontId;
  /** Size as a part of the picture width, so it stays right at any size. */
  size: number;
  color: string;
  outline: number;
  outlineColor: string;
  shadow: number;
  x: number;
  y: number;
  rotation: number;
};

export type StickerLayer = {
  id: string;
  kind: 'sticker';
  /** An emoji, or a shape id: "rect", "circle", "arrow", "frame", "band". */
  glyph: string;
  x: number;
  y: number;
  size: number;
  rotation: number;
  color: string;
};

export type Layer = TextLayer | StickerLayer;

export type Stroke = {
  id: string;
  color: string;
  /** Width as a part of the picture width. */
  width: number;
  /** True for the eraser: the stroke removes what is under it. */
  erase: boolean;
  points: Array<{ x: number; y: number }>;
};

export type Source = { uri: string; width: number; height: number };

export type Doc = {
  source: Source;
  /** Quarter turns: 0, 90, 180, 270. */
  rotate: number;
  /** -45..45 degrees. The picture scales up, so no empty corner shows. */
  straighten: number;
  flipH: boolean;
  flipV: boolean;
  /** Empty space added around the picture, 0..0.4 on each side. */
  expand: Expand;
  /** The crop window, 0..1 of the view. */
  window: Rect;
  adjust: Adjust;
  filter: FilterId;
  filterStrength: number;
  layers: Layer[];
  strokes: Stroke[];
};

export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

export function newDoc(source: Source): Doc {
  return {
    source,
    rotate: 0,
    straighten: 0,
    flipH: false,
    flipV: false,
    expand: { t: 0, r: 0, b: 0, l: 0 },
    window: FULL,
    adjust: NO_ADJUST,
    filter: 'none',
    filterStrength: 100,
    layers: [],
    strokes: [],
  };
}

/** The picture's own shape, after the quarter turns. */
export function viewAspect(doc: Doc): number {
  const { width, height } = doc.source;
  if (!width || !height) return 1;
  return doc.rotate % 180 === 0 ? width / height : height / width;
}

/** Output size in pixels for the export. */
export function outputSize(doc: Doc, longEdge = 1600): { width: number; height: number } {
  const windowAspect = (viewAspect(doc) * doc.window.w) / doc.window.h;
  if (windowAspect >= 1) return { width: longEdge, height: Math.max(1, Math.round(longEdge / windowAspect)) };
  return { width: Math.max(1, Math.round(longEdge * windowAspect)), height: longEdge };
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/** The filter look, mixed in by its strength. */
export function filterLook(doc: Doc): Adjust {
  if (doc.filter === 'none' || doc.filterStrength <= 0) return NO_ADJUST;
  const preset = FILTERS.find(f => f.id === doc.filter)?.look || {};
  const k = clamp(doc.filterStrength, 0, 100) / 100;
  const out: Adjust = { ...NO_ADJUST };
  for (const key of Object.keys(preset) as Array<keyof Adjust>) out[key] = (preset[key] || 0) * k;
  return out;
}

/** What the sliders and the filter add up to. */
export function effectiveAdjust(doc: Doc): Adjust {
  const look = filterLook(doc);
  const out: Adjust = { ...NO_ADJUST };
  for (const key of Object.keys(out) as Array<keyof Adjust>) out[key] = clamp(doc.adjust[key] + look[key], -100, 100);
  return out;
}

/**
 * Where the picture sits on a canvas of size (w, h), before the crop window is
 * applied. The picture is scaled so the crop window is full and no empty corner
 * shows after a straighten.
 */
export function placement(doc: Doc, w: number, h: number) {
  const { width: sw, height: sh } = doc.source;
  const turn = ((doc.rotate % 360) + 360) % 360;
  const quarter = turn % 180 !== 0;
  const cropW = Math.max(1, sw * doc.window.w);
  const cropH = Math.max(1, sh * doc.window.h);
  const baseW = quarter ? cropH : cropW;
  const baseH = quarter ? cropW : cropH;

  // Room taken by the added space around the picture.
  const roomW = Math.max(0.2, 1 - doc.expand.l - doc.expand.r);
  const roomH = Math.max(0.2, 1 - doc.expand.t - doc.expand.b);
  const targetW = w * roomW;
  const targetH = h * roomH;

  const rad = (doc.straighten * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const cover = Math.max((targetW * cos + targetH * sin) / targetW, (targetW * sin + targetH * cos) / targetH);

  const scale = Math.max(targetW / baseW, targetH / baseH) * cover;
  const dropW = sw * scale;
  const dropH = sh * scale;

  const centerX = w * (doc.expand.l + roomW / 2);
  const centerY = h * (doc.expand.t + roomH / 2);
  const cropCenterX = (doc.window.x + doc.window.w / 2) * sw * scale;
  const cropCenterY = (doc.window.y + doc.window.h / 2) * sh * scale;

  return {
    x: centerX - cropCenterX,
    y: centerY - cropCenterY,
    width: dropW,
    height: dropH,
    /** Radians: the straighten plus the quarter turns. */
    angle: ((doc.straighten + turn) * Math.PI) / 180,
    /** Where the picture centres, in view space. */
    center: { x: w / 2, y: h / 2 + (centerY - h / 2) },
  };
}

/** A crop window placed inside the current one: exact, and safe to repeat. */
export function applyWindow(doc: Doc, next: Rect): Rect {
  const inner: Rect = {
    x: clamp(next.x, 0, 0.98),
    y: clamp(next.y, 0, 0.98),
    w: clamp(next.w, 0.05, 1 - clamp(next.x, 0, 0.98)),
    h: clamp(next.h, 0.05, 1 - clamp(next.y, 0, 0.98)),
  };
  return {
    x: doc.window.x + inner.x * doc.window.w,
    y: doc.window.y + inner.y * doc.window.h,
    w: inner.w * doc.window.w,
    h: inner.h * doc.window.h,
  };
}

// ---- Undo and redo ----

export type History = { past: Doc[]; present: Doc; future: Doc[] };

const LIMIT = 40;

export function pushHistory(history: History, next: Doc): History {
  return { past: [...history.past, history.present].slice(-LIMIT), present: next, future: [] };
}

export function undo(history: History): History {
  if (!history.past.length) return history;
  const past = history.past.slice(0, -1);
  return { past, present: history.past[history.past.length - 1]!, future: [history.present, ...history.future].slice(0, LIMIT) };
}

export function redo(history: History): History {
  if (!history.future.length) return history;
  const [next, ...rest] = history.future;
  return { past: [...history.past, history.present].slice(-LIMIT), present: next!, future: rest };
}

export const canUndo = (history: History) => history.past.length > 0;
export const canRedo = (history: History) => history.future.length > 0;

// ---- Small tools ----

let counter = 0;
export const newId = () => `l${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Emoji and shapes the sticker pack offers. */
export const EMOJI = ['😀', '😍', '🔥', '⭐️', '❤️', '✅', '⚡️', '🎉', '👀', '💯', '🌈', '🍀'];
export const SHAPES = ['rect', 'circle', 'arrow', 'frame', 'band'];
export const STROKE_COLORS = ['#FFFFFF', '#0DB14B', '#FF453A', '#0A84FF', '#FFD60A', '#000000'];
export const TEXT_COLORS = ['#FFFFFF', '#000000', '#0DB14B', '#FFD60A', '#FF453A', '#0A84FF'];
