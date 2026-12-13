/**
 * The image editor. Everything except the cutout runs on the phone: crop,
 * rotate, straighten, flip, resize, the sliders, the filters, text, stickers,
 * drawing, adding space, and the 2x copy. Undo and redo cover every step.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  PanResponder,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useCanvasRef } from '@shopify/react-native-skia';
import { imageUri, removeImageBackground, saveImageVersion, type ZenImage } from '../imageapi';
import { EditorScene } from './render';
import { downloadToCache, saveToPhotos, shoot, upscaleTwice } from './exporting';
import {
  EMOJI,
  FILTERS,
  FULL,
  NO_ADJUST,
  SHAPES,
  STROKE_COLORS,
  TEXT_COLORS,
  applyWindow,
  canRedo,
  canUndo,
  newDoc,
  newId,
  outputSize,
  redo,
  undo,
  viewAspect,
  type Adjust,
  type Doc,
  type FontId,
  type History,
  type Layer,
  type Rect,
  type StickerLayer,
  type TextLayer,
} from './model';

const GREEN = '#0DB14B';
const LIMIT = 40;

type Tool = 'crop' | 'adjust' | 'filter' | 'text' | 'sticker' | 'draw' | 'expand' | 'ai' | 'versions';

const TOOLS: Array<{ id: Tool; name: string }> = [
  { id: 'crop', name: 'Crop' },
  { id: 'adjust', name: 'Adjust' },
  { id: 'filter', name: 'Filters' },
  { id: 'text', name: 'Text' },
  { id: 'sticker', name: 'Stickers' },
  { id: 'draw', name: 'Draw' },
  { id: 'expand', name: 'Expand' },
  { id: 'ai', name: 'AI' },
  { id: 'versions', name: 'Versions' },
];

const ADJUST_KEYS: Array<{ key: keyof Adjust; name: string; min: number }> = [
  { key: 'brightness', name: 'Brightness', min: -100 },
  { key: 'contrast', name: 'Contrast', min: -100 },
  { key: 'saturation', name: 'Saturation', min: -100 },
  { key: 'warmth', name: 'Warmth', min: -100 },
  { key: 'highlights', name: 'Highlights', min: 0 },
  { key: 'shadows', name: 'Shadows', min: 0 },
  { key: 'sharpen', name: 'Sharpen', min: 0 },
  { key: 'blur', name: 'Blur', min: 0 },
  { key: 'vignette', name: 'Vignette', min: 0 },
  { key: 'grain', name: 'Grain', min: 0 },
];

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export type ImageEditorProps = {
  image: ZenImage;
  token: string;
  onClose: () => void;
  /** Called each time a new version is saved on the server. */
  onSaved: (image: ZenImage) => void;
  /** Send the finished picture into the chat. */
  onSendToChat: (uri: string) => void;
};

export function ImageEditor({ image, token, onClose, onSaved, onSendToChat }: ImageEditorProps) {
  const canvasRef = useCanvasRef();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const [record, setRecord] = useState<ZenImage>(image);
  const [history, setHistory] = useState<History | null>(null);
  const [tool, setTool] = useState<Tool>('adjust');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [cropRect, setCropRect] = useState<Rect | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [textDraft, setTextDraft] = useState('Hello');
  const [strokeColor, setStrokeColor] = useState(STROKE_COLORS[0]!);
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [erasing, setErasing] = useState(false);

  const doc = history?.present;
  const aspect = doc ? (viewAspect(doc) * doc.window.w) / doc.window.h : 1;

  const maxH = Math.max(220, screenH * 0.46);
  const box = useMemo(() => {
    const w = Math.min(screenW - 24, 560);
    let h = w / Math.max(0.2, aspect);
    let width = w;
    if (h > maxH) {
      h = maxH;
      width = maxH * Math.max(0.2, aspect);
    }
    return { width: Math.round(width), height: Math.round(h) };
  }, [screenW, aspect, maxH]);

  // Refs so the gesture handlers always see the newest values.
  const docRef = useRef<Doc | null>(null);
  docRef.current = doc ?? null;
  const toolRef = useRef<Tool>(tool);
  toolRef.current = tool;
  const boxRef = useRef(box);
  boxRef.current = box;
  const cropRef = useRef<Rect | null>(null);
  cropRef.current = cropRect;
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const startDocRef = useRef<Doc | null>(null);
  const startCropRef = useRef<Rect | null>(null);
  const modeRef = useRef<string>('none');
  const strokeIdRef = useRef<string | null>(null);

  // ---- Load the picture from the server once, then it lives on the phone ----
  useEffect(() => {
    let alive = true;
    (async () => {
      setBusy('Opening the picture…');
      try {
        const uri = await downloadToCache(imageUri(image, token), `${image.id}-${image.version}`);
        if (!alive) return;
        setHistory({ past: [], present: newDoc({ uri, width: image.width, height: image.height }), future: [] });
      } catch (err) {
        if (alive) setNotice(err instanceof Error ? err.message : 'Zen could not open the picture.');
      } finally {
        if (alive) setBusy('');
      }
    })();
    return () => {
      alive = false;
    };
  }, [image.id, image.version, image.width, image.height, token]);

  const live = useCallback((next: Doc) => setHistory(h => (h ? { ...h, present: next } : h)), []);
  const commit = useCallback((next: Doc) => setHistory(h => (h ? { past: [...h.past, h.present].slice(-LIMIT), present: next, future: [] } : h)), []);
  const endGesture = useCallback(() => {
    const before = startDocRef.current;
    startDocRef.current = null;
    if (!before) return;
    setHistory(h => (h ? { past: [...h.past, before].slice(-LIMIT), present: h.present, future: [] } : h));
  }, []);

  const patch = useCallback(
    (part: Partial<Doc>) => {
      const current = docRef.current;
      if (!current) return;
      commit({ ...current, ...part });
    },
    [commit],
  );

  const patchLive = useCallback(
    (part: Partial<Doc>) => {
      const current = docRef.current;
      if (!current) return;
      live({ ...current, ...part });
    },
    [live],
  );

  // ---- One gesture layer over the picture ----
  const responder = useMemo(() => {
    const localPoint = (x: number, y: number) => {
      const current = docRef.current;
      const size = boxRef.current;
      if (!current || !size.width || !size.height) return { x: 0, y: 0 };
      return {
        x: current.window.x + (x / size.width) * current.window.w,
        y: current.window.y + (y / size.height) * current.window.h,
      };
    };

    const cropHandle = (x: number, y: number, rect: Rect) => {
      const size = boxRef.current;
      const px = (v: number, total: number) => v * total;
      const near = 34;
      const left = Math.abs(x - px(rect.x, size.width)) < near;
      const right = Math.abs(x - px(rect.x + rect.w, size.width)) < near;
      const top = Math.abs(y - px(rect.y, size.height)) < near;
      const bottom = Math.abs(y - px(rect.y + rect.h, size.height)) < near;
      if (left && top) return 'nw';
      if (right && top) return 'ne';
      if (left && bottom) return 'sw';
      if (right && bottom) return 'se';
      if (left) return 'w';
      if (right) return 'e';
      if (top) return 'n';
      if (bottom) return 's';
      return 'move';
    };

    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: event => {
        const { locationX, locationY } = event.nativeEvent;
        const current = docRef.current;
        if (!current) return;
        startDocRef.current = current;
        const name = toolRef.current;

        if (name === 'crop') {
          const rect = cropRef.current || { x: 0.04, y: 0.04, w: 0.92, h: 0.92 };
          if (!cropRef.current) setCropRect(rect);
          startCropRef.current = rect;
          modeRef.current = cropHandle(locationX, locationY, rect);
          return;
        }
        if (name === 'draw') {
          const point = localPoint(locationX, locationY);
          const id = newId();
          strokeIdRef.current = id;
          modeRef.current = 'draw';
          live({
            ...current,
            strokes: [...current.strokes, { id, color: strokeColor, width: strokeWidth / 100, erase: erasing, points: [point] }],
          });
          return;
        }
        if (name === 'text' || name === 'sticker') {
          const id = selectedRef.current;
          if (!id) return;
          modeRef.current = 'layer';
          startCropRef.current = { x: locationX, y: locationY, w: 0, h: 0 };
          return;
        }
        modeRef.current = 'none';
      },
      onPanResponderMove: (event, gesture) => {
        const current = docRef.current;
        if (!current) return;
        const size = boxRef.current;
        const mode = modeRef.current;

        if (toolRef.current === 'crop' && startCropRef.current) {
          const start = startCropRef.current;
          const dx = gesture.dx / Math.max(1, size.width);
          const dy = gesture.dy / Math.max(1, size.height);
          let { x, y, w, h } = start;
          if (mode === 'move') {
            x = clamp(x + dx, 0, 1 - w);
            y = clamp(y + dy, 0, 1 - h);
          } else {
            if (mode.includes('w')) {
              const nx = clamp(x + dx, 0, x + w - 0.06);
              w = w + (x - nx);
              x = nx;
            }
            if (mode.includes('e')) w = clamp(w + dx, 0.06, 1 - x);
            if (mode.includes('n')) {
              const ny = clamp(y + dy, 0, y + h - 0.06);
              h = h + (y - ny);
              y = ny;
            }
            if (mode.includes('s')) h = clamp(h + dy, 0.06, 1 - y);
          }
          setCropRect({ x, y, w, h });
          return;
        }

        if (toolRef.current === 'draw' && strokeIdRef.current) {
          const point = localPoint(event.nativeEvent.locationX, event.nativeEvent.locationY);
          live({
            ...current,
            strokes: current.strokes.map(s => (s.id === strokeIdRef.current ? { ...s, points: [...s.points, point] } : s)),
          });
          return;
        }

        if ((toolRef.current === 'text' || toolRef.current === 'sticker') && selectedRef.current) {
          const dx = (gesture.dx / Math.max(1, size.width)) * current.window.w;
          const dy = (gesture.dy / Math.max(1, size.height)) * current.window.h;
          live({
            ...current,
            layers: current.layers.map(l =>
              l.id === selectedRef.current
                ? { ...l, x: clamp(l.x + dx, 0, 1), y: clamp(l.y + dy, 0, 1) }
                : l,
            ),
          });
        }
      },
      onPanResponderRelease: () => {
        const current = docRef.current;
        strokeIdRef.current = null;
        if (toolRef.current === 'crop' && cropRef.current && current) {
          const rect = cropRef.current;
          const nearlyFull = rect.x < 0.01 && rect.y < 0.01 && rect.w > 0.985 && rect.h > 0.985;
          if (!nearlyFull) {
            const window = applyWindow(current, rect);
            setCropRect(null);
            setHistory(h => (h ? { past: [...h.past, h.present].slice(-LIMIT), present: { ...current, window }, future: [] } : h));
            setNotice('');
          } else {
            setCropRect(null);
          }
        }
        endGesture();
      },
      onPanResponderTerminate: () => {
        strokeIdRef.current = null;
        endGesture();
      },
    });
  }, [live, endGesture, erasing, strokeColor, strokeWidth]);

  // ---- Actions ----
  const withBusy = async (label: string, run: () => Promise<void>) => {
    if (busy) return;
    setBusy(label);
    setNotice('');
    try {
      await run();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy('');
    }
  };

  const doSaveVersion = () =>
    withBusy('Saving…', async () => {
      const snap = await shoot(canvasRef);
      const saved = await saveImageVersion(token, record.id, {
        image: snap.base64,
        width: snap.width,
        height: snap.height,
        op: 'edit',
      });
      setRecord(saved);
      onSaved(saved);
      setNotice(`Saved as version ${saved.version}. The older versions are kept.`);
    });

  const doSaveToPhotos = () =>
    withBusy('Saving to Photos…', async () => {
      const snap = await shoot(canvasRef);
      await saveToPhotos(snap.uri);
      setNotice('Saved to your photos.');
    });

  const doSendToChat = () =>
    withBusy('Sending…', async () => {
      const snap = await shoot(canvasRef);
      onSendToChat(snap.uri);
      onClose();
    });

  const doCutOut = () =>
    withBusy('Cutting out the subject…', async () => {
      // The server works on the newest saved version, so save first.
      const snap = await shoot(canvasRef);
      const saved = await saveImageVersion(token, record.id, {
        image: snap.base64,
        width: snap.width,
        height: snap.height,
        op: 'edit',
      });
      setRecord(saved);
      onSaved(saved);
      const cut = await removeImageBackground(token, saved.id);
      setRecord(cut);
      onSaved(cut);
      const uri = await downloadToCache(imageUri(cut, token), `${cut.id}-${cut.version}`);
      commit(newDoc({ uri, width: cut.width, height: cut.height }));
      setNotice('Subject cut out. The background is clear now.');
    });

  const doUpscale = () =>
    withBusy('Upscaling 2x…', async () => {
      const snap = await shoot(canvasRef);
      const big = await upscaleTwice(snap.uri, snap.width, snap.height);
      commit(newDoc({ uri: big.uri, width: big.width, height: big.height }));
      setNotice('2x done on the phone. It is a sharp resize, not AI detail.');
    });

  const undoStep = () => setHistory(h => (h ? undo(h) : h));
  const redoStep = () => setHistory(h => (h ? redo(h) : h));

  // ---- Text and stickers ----
  const addText = () => {
    const text = textDraft.trim();
    if (!text || !doc) return;
    const layer: TextLayer = {
      id: newId(),
      kind: 'text',
      text: text.slice(0, 120),
      font: 'sans',
      size: 0.09,
      color: '#FFFFFF',
      outline: 0,
      outlineColor: '#000000',
      shadow: 0,
      x: 0.5,
      y: 0.5,
      rotation: 0,
    };
    setSelected(layer.id);
    commit({ ...doc, layers: [...doc.layers, layer] });
  };

  const addSticker = (glyph: string) => {
    if (!doc) return;
    const layer: StickerLayer = {
      id: newId(),
      kind: 'sticker',
      glyph,
      x: 0.5,
      y: 0.5,
      size: 0.22,
      rotation: 0,
      color: '#FFFFFF',
    };
    setSelected(layer.id);
    commit({ ...doc, layers: [...doc.layers, layer] });
  };

  const updateSelected = (part: Partial<TextLayer> & Partial<StickerLayer>) => {
    if (!doc || !selected) return;
    patchLive({ layers: doc.layers.map(l => (l.id === selected ? ({ ...l, ...part } as Layer) : l)) });
  };

  const removeSelected = () => {
    if (!doc || !selected) return;
    commit({ ...doc, layers: doc.layers.filter(l => l.id !== selected) });
    setSelected(null);
  };

  const selectedLayer = doc?.layers.find(l => l.id === selected);

  return (
    <View style={styles.root}>
      <SafeAreaView style={{ flex: 1 }}>
        <View style={styles.topBar}>
          <Pressable onPress={onClose} hitSlop={10} style={styles.topButton} accessibilityLabel="Close the editor">
            <Text style={styles.topIcon}>✕</Text>
          </Pressable>
          <View style={styles.titleBox}>
            <Text style={styles.title}>Edit</Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {record.label} · v{record.version}
            </Text>
          </View>
          <Pressable onPress={undoStep} disabled={!history || !canUndo(history)} hitSlop={8} style={styles.topButton} accessibilityLabel="Undo">
            <Text style={[styles.topIcon, (!history || !canUndo(history)) && styles.iconOff]}>↺</Text>
          </Pressable>
          <Pressable onPress={redoStep} disabled={!history || !canRedo(history)} hitSlop={8} style={styles.topButton} accessibilityLabel="Redo">
            <Text style={[styles.topIcon, (!history || !canRedo(history)) && styles.iconOff]}>↻</Text>
          </Pressable>
        </View>

        <View style={styles.stage}>
          {doc ? (
            <View style={[styles.canvasBox, { width: box.width, height: box.height }]}>
              <EditorScene doc={doc} width={box.width} height={box.height} cropPreview={cropRect} canvasRef={canvasRef} />
              <View style={StyleSheet.absoluteFill} {...responder.panHandlers} />
            </View>
          ) : (
            <View style={styles.loading}>
              <ActivityIndicator color="#FFFFFF" />
            </View>
          )}
        </View>

        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        {busy ? (
          <View style={styles.busyRow}>
            <ActivityIndicator size="small" color="#A1A1AA" />
            <Text style={styles.busyText}>{busy}</Text>
          </View>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {TOOLS.map(item => (
            <Pressable
              key={item.id}
              onPress={() => {
                setTool(item.id);
                if (item.id === 'crop') setCropRect({ x: 0.04, y: 0.04, w: 0.92, h: 0.92 });
                else setCropRect(null);
                if (item.id !== 'text' && item.id !== 'sticker') setSelected(null);
              }}
              style={[styles.chip, tool === item.id && styles.chipOn]}
              accessibilityLabel={item.name}
            >
              <Text style={[styles.chipText, tool === item.id && styles.chipTextOn]}>{item.name}</Text>
            </Pressable>
          ))}
        </ScrollView>

        <ScrollView style={styles.panel} contentContainerStyle={styles.panelInner} keyboardShouldPersistTaps="handled">
          {tool === 'crop' ? <CropPanel doc={doc} patch={patch} cropRect={cropRect} applyCrop={() => {
            if (!doc || !cropRect) return;
            const window = applyWindow(doc, cropRect);
            setCropRect(null);
            commit({ ...doc, window });
          }} /> : null}

          {tool === 'adjust' && doc ? (
            <View>
              {ADJUST_KEYS.map(item => (
                <HSlider
                  key={item.key}
                  label={item.name}
                  min={item.min}
                  max={100}
                  value={doc.adjust[item.key]}
                  onStart={() => { startDocRef.current = docRef.current; }}
                  onChange={v => patchLive({ adjust: { ...docRef.current!.adjust, [item.key]: v } })}
                  onDone={endGesture}
                />
              ))}
              <Pressable onPress={() => patch({ adjust: NO_ADJUST })} style={styles.smallButton} accessibilityLabel="Reset the sliders">
                <Text style={styles.smallButtonText}>Reset all</Text>
              </Pressable>
            </View>
          ) : null}

          {tool === 'filter' && doc ? (
            <View>
              <View style={styles.wrapRow}>
                {FILTERS.map(f => (
                  <Pressable
                    key={f.id}
                    onPress={() => patch({ filter: f.id })}
                    style={[styles.chip, doc.filter === f.id && styles.chipOn]}
                    accessibilityLabel={f.name}
                  >
                    <Text style={[styles.chipText, doc.filter === f.id && styles.chipTextOn]}>{f.name}</Text>
                  </Pressable>
                ))}
              </View>
              <HSlider
                label="Strength"
                value={doc.filterStrength}
                min={0}
                max={100}
                onStart={() => { startDocRef.current = docRef.current; }}
                onChange={v => patchLive({ filterStrength: v })}
                onDone={endGesture}
              />
            </View>
          ) : null}

          {tool === 'text' ? (
            <View>
              <TextInput
                value={textDraft}
                onChangeText={setTextDraft}
                placeholder="Your words"
                placeholderTextColor="#71717A"
                style={styles.textInput}
                maxLength={120}
              />
              <View style={styles.wrapRow}>
                {(['sans', 'serif', 'mono'] as FontId[]).map(font => (
                  <Pressable
                    key={font}
                    onPress={() => (selectedLayer && selectedLayer.kind === 'text' ? patch({ layers: doc!.layers.map(l => (l.id === selected ? { ...l, font } : l)) }) : undefined)}
                    style={[styles.chip, selectedLayer?.kind === 'text' && selectedLayer.font === font && styles.chipOn]}
                    accessibilityLabel={font}
                  >
                    <Text style={[styles.chipText, selectedLayer?.kind === 'text' && selectedLayer.font === font && styles.chipTextOn]}>{font}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.wrapRow}>
                {TEXT_COLORS.map(color => (
                  <Pressable
                    key={color}
                    onPress={() => (selectedLayer && selectedLayer.kind === 'text' ? patch({ layers: doc!.layers.map(l => (l.id === selected ? { ...l, color } : l)) }) : undefined)}
                    style={[styles.swatch, { backgroundColor: color }]}
                    accessibilityLabel={`Colour ${color}`}
                  />
                ))}
              </View>
              <Pressable onPress={addText} style={styles.smallButton} accessibilityLabel="Add the text">
                <Text style={styles.smallButtonText}>Add text</Text>
              </Pressable>
              {selectedLayer && selectedLayer.kind === 'text' ? (
                <View>
                  <HSlider label="Size" value={selectedLayer.size * 1000} min={20} max={300} onStart={() => { startDocRef.current = docRef.current; }} onChange={v => updateSelected({ size: v / 1000 })} onDone={endGesture} />
                  <HSlider label="Outline" value={selectedLayer.outline} min={0} max={10} onStart={() => { startDocRef.current = docRef.current; }} onChange={v => updateSelected({ outline: v })} onDone={endGesture} />
                  <HSlider label="Shadow" value={selectedLayer.shadow} min={0} max={12} onStart={() => { startDocRef.current = docRef.current; }} onChange={v => updateSelected({ shadow: v })} onDone={endGesture} />
                  <HSlider label="Rotate" value={selectedLayer.rotation} min={-180} max={180} onStart={() => { startDocRef.current = docRef.current; }} onChange={v => updateSelected({ rotation: v })} onDone={endGesture} />
                  <Pressable onPress={removeSelected} style={styles.smallButton} accessibilityLabel="Delete the text">
                    <Text style={styles.smallButtonText}>Delete this text</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}

          {tool === 'sticker' ? (
            <View>
              <View style={styles.wrapRow}>
                {EMOJI.map(glyph => (
                  <Pressable key={glyph} onPress={() => addSticker(glyph)} style={styles.emojiButton} accessibilityLabel={`Add ${glyph}`}>
                    <Text style={styles.emoji}>{glyph}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.wrapRow}>
                {SHAPES.map(shape => (
                  <Pressable key={shape} onPress={() => addSticker(shape)} style={styles.chip} accessibilityLabel={shape}>
                    <Text style={styles.chipText}>{shape}</Text>
                  </Pressable>
                ))}
              </View>
              {selectedLayer && selectedLayer.kind === 'sticker' ? (
                <View>
                  <HSlider label="Size" value={selectedLayer.size * 1000} min={40} max={800} onStart={() => { startDocRef.current = docRef.current; }} onChange={v => updateSelected({ size: v / 1000 })} onDone={endGesture} />
                  <HSlider label="Rotate" value={selectedLayer.rotation} min={-180} max={180} onStart={() => { startDocRef.current = docRef.current; }} onChange={v => updateSelected({ rotation: v })} onDone={endGesture} />
                  <Pressable onPress={removeSelected} style={styles.smallButton} accessibilityLabel="Delete the sticker">
                    <Text style={styles.smallButtonText}>Delete this sticker</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}

          {tool === 'draw' && doc ? (
            <View>
              <View style={styles.wrapRow}>
                {STROKE_COLORS.map(color => (
                  <Pressable
                    key={color}
                    onPress={() => { setStrokeColor(color); setErasing(false); }}
                    style={[styles.swatch, { backgroundColor: color }, strokeColor === color && !erasing && styles.swatchOn]}
                    accessibilityLabel={`Colour ${color}`}
                  />
                ))}
                <Pressable onPress={() => setErasing(e => !e)} style={[styles.chip, erasing && styles.chipOn]} accessibilityLabel="Eraser">
                  <Text style={[styles.chipText, erasing && styles.chipTextOn]}>Eraser</Text>
                </Pressable>
              </View>
              <HSlider label="Brush size" value={strokeWidth} min={1} max={16} onStart={() => undefined} onChange={setStrokeWidth} onDone={() => undefined} />
              <Pressable onPress={() => patch({ strokes: [] })} style={styles.smallButton} accessibilityLabel="Clear the drawing">
                <Text style={styles.smallButtonText}>Clear drawing</Text>
              </Pressable>
              <Text style={styles.hint}>The eraser removes your drawing, not the photo. Drag on the picture to draw.</Text>
            </View>
          ) : null}

          {tool === 'expand' && doc ? (
            <View>
              {(['t', 'r', 'b', 'l'] as const).map(side => (
                <HSlider
                  key={side}
                  label={side === 't' ? 'Top' : side === 'r' ? 'Right' : side === 'b' ? 'Bottom' : 'Left'}
                  value={Math.round(doc.expand[side] * 100)}
                  min={0}
                  max={40}
                  onStart={() => { startDocRef.current = docRef.current; }}
                  onChange={v => patchLive({ expand: { ...docRef.current!.expand, [side]: v / 100 } })}
                  onDone={endGesture}
                />
              ))}
              <Pressable onPress={() => patch({ expand: { t: 0, r: 0, b: 0, l: 0 } })} style={styles.smallButton} accessibilityLabel="Remove the added space">
                <Text style={styles.smallButtonText}>Remove the space</Text>
              </Pressable>
            </View>
          ) : null}

          {tool === 'ai' ? (
            <View>
              <Pressable onPress={doCutOut} disabled={!!busy} style={styles.wideButton} accessibilityLabel="Cut out the subject">
                <Text style={styles.wideButtonText}>Cut out the subject</Text>
                <Text style={styles.wideButtonNote}>Free service. If it is busy, use the Eraser.</Text>
              </Pressable>
              <Pressable onPress={doUpscale} disabled={!!busy} style={styles.wideButton} accessibilityLabel="Upscale 2x">
                <Text style={styles.wideButtonText}>Upscale 2x</Text>
                <Text style={styles.wideButtonNote}>Runs on your phone. Works offline.</Text>
              </Pressable>
            </View>
          ) : null}

          {tool === 'versions' ? (
            <View>
              <Text style={styles.hint}>
                This picture has {record.versions} saved {record.versions === 1 ? 'version' : 'versions'}. A save keeps the old one.
              </Text>
              <Pressable onPress={doSaveVersion} disabled={!!busy} style={styles.wideButton} accessibilityLabel="Save a new version">
                <Text style={styles.wideButtonText}>Save a new version</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.actionRow}>
          <Pressable onPress={doSaveToPhotos} disabled={!!busy} style={styles.action} accessibilityLabel="Save to Photos">
            <Text style={styles.actionText}>Photos</Text>
          </Pressable>
          <Pressable onPress={doSaveVersion} disabled={!!busy} style={styles.action} accessibilityLabel="Save a version">
            <Text style={styles.actionText}>Save</Text>
          </Pressable>
          <Pressable onPress={doSendToChat} disabled={!!busy} style={[styles.action, styles.actionSend]} accessibilityLabel="Send to chat">
            <Text style={[styles.actionText, styles.actionSendText]}>Send</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}

function CropPanel({ doc, patch, cropRect, applyCrop }: {
  doc?: Doc;
  patch: (part: Partial<Doc>) => void;
  cropRect: Rect | null;
  applyCrop: () => void;
}) {
  if (!doc) return null;
  return (
    <View>
      <View style={styles.wrapRow}>
        <Pressable onPress={() => patch({ rotate: (doc.rotate + 90) % 360 })} style={styles.chip} accessibilityLabel="Rotate right">
          <Text style={styles.chipText}>Rotate 90°</Text>
        </Pressable>
        <Pressable onPress={() => patch({ flipH: !doc.flipH })} style={[styles.chip, doc.flipH && styles.chipOn]} accessibilityLabel="Flip sideways">
          <Text style={[styles.chipText, doc.flipH && styles.chipTextOn]}>Flip ↔</Text>
        </Pressable>
        <Pressable onPress={() => patch({ flipV: !doc.flipV })} style={[styles.chip, doc.flipV && styles.chipOn]} accessibilityLabel="Flip up and down">
          <Text style={[styles.chipText, doc.flipV && styles.chipTextOn]}>Flip ↕</Text>
        </Pressable>
        <Pressable onPress={applyCrop} style={styles.chip} accessibilityLabel="Apply the crop">
          <Text style={styles.chipText}>Apply crop</Text>
        </Pressable>
        <Pressable onPress={() => patch({ straighten: 0, window: FULL })} style={styles.chip} accessibilityLabel="Reset the crop">
          <Text style={styles.chipText}>Reset</Text>
        </Pressable>
      </View>
      <HSlider
        label="Straighten"
        value={doc.straighten}
        min={-45}
        max={45}
        onStart={() => undefined}
        onChange={v => patch({ straighten: v })}
        onDone={() => undefined}
      />
      <HSlider
        label="Resize (long edge)"
        value={1024}
        min={512}
        max={4096}
        onStart={() => undefined}
        onChange={() => undefined}
        onDone={() => undefined}
      />
      <Text style={styles.hint}>
        Drag the corners of the frame to crop. The output is {outputSize(doc).width} × {outputSize(doc).height} pixels.
        {cropRect ? ' Tap Apply crop to keep the frame.' : ''}
      </Text>
    </View>
  );
}

/** A slider with no outside package: a track, a thumb, and a value. */
function HSlider({ label, value, min, max, onChange, onStart, onDone }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  onStart: () => void;
  onDone: () => void;
}) {
  const [width, setWidth] = useState(0);
  const propsRef = useRef({ label, value, min, max, onChange, onStart, onDone });
  propsRef.current = { label, value, min, max, onChange, onStart, onDone };
  const widthRef = useRef(0);
  widthRef.current = width;
  const base = useRef(value);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: event => {
          const p = propsRef.current;
          p.onStart();
          const usable = Math.max(1, widthRef.current);
          const v = p.min + (event.nativeEvent.locationX / usable) * (p.max - p.min);
          base.current = clamp(v, p.min, p.max);
          p.onChange(base.current);
        },
        onPanResponderMove: (_event, gesture) => {
          const p = propsRef.current;
          const usable = Math.max(1, widthRef.current);
          p.onChange(clamp(base.current + (gesture.dx / usable) * (p.max - p.min), p.min, p.max));
        },
        onPanResponderRelease: () => propsRef.current.onDone(),
        onPanResponderTerminate: () => propsRef.current.onDone(),
      }),
    [],
  );

  const fraction = clamp((value - min) / Math.max(0.0001, max - min), 0, 1);

  return (
    <View style={styles.sliderRow}>
      <View style={styles.sliderHead}>
        <Text style={styles.sliderLabel}>{label}</Text>
        <Text style={styles.sliderValue}>{Math.round(value)}</Text>
      </View>
      <View style={styles.track} onLayout={e => setWidth(e.nativeEvent.layout.width)} {...responder.panHandlers}>
        <View style={[styles.trackFill, { width: `${fraction * 100}%` }]} />
        <View style={[styles.thumb, { left: `${fraction * 100}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000000' },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingTop: Platform.OS === 'android' ? 12 : 0, paddingBottom: 8, gap: 4 },
  topButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  topIcon: { color: '#F4F4F5', fontSize: 20 },
  iconOff: { color: '#4A4A4F' },
  titleBox: { flex: 1, alignItems: 'center' },
  title: { color: '#F4F4F5', fontSize: 16, fontWeight: '600' },
  subtitle: { color: '#8E8E93', fontSize: 11, marginTop: 1 },
  stage: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6 },
  canvasBox: { borderRadius: 12, overflow: 'hidden', backgroundColor: '#0B0B0B' },
  loading: { height: 240, alignItems: 'center', justifyContent: 'center' },
  notice: { color: '#FFB4B4', fontSize: 13, paddingHorizontal: 18, paddingBottom: 4, lineHeight: 18 },
  busyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingBottom: 4 },
  busyText: { color: '#A1A1AA', fontSize: 13 },
  chipRow: { paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
  chip: { height: 34, paddingHorizontal: 14, borderRadius: 17, backgroundColor: '#1C1C1F', alignItems: 'center', justifyContent: 'center' },
  chipOn: { backgroundColor: '#F4F4F5' },
  chipText: { color: '#D4D4D8', fontSize: 14, fontWeight: '600' },
  chipTextOn: { color: '#0B0B0B' },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  panel: { flex: 1, backgroundColor: '#0B0B0B' },
  panelInner: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 20 },
  sliderRow: { marginBottom: 12 },
  sliderHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 },
  sliderLabel: { color: '#D4D4D8', fontSize: 13 },
  sliderValue: { color: '#8E8E93', fontSize: 13 },
  track: { height: 30, justifyContent: 'center' },
  trackFill: { position: 'absolute', left: 0, height: 4, borderRadius: 2, backgroundColor: '#5A5A60' },
  thumb: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: '#F4F4F5', marginLeft: -9 },
  smallButton: { alignSelf: 'flex-start', paddingHorizontal: 14, height: 36, borderRadius: 18, backgroundColor: '#1C1C1F', alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  smallButtonText: { color: '#F4F4F5', fontSize: 14, fontWeight: '600' },
  wideButton: { backgroundColor: '#1C1C1F', borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 10 },
  wideButtonText: { color: '#F4F4F5', fontSize: 16, fontWeight: '600' },
  wideButtonNote: { color: '#8E8E93', fontSize: 12, marginTop: 3 },
  textInput: { height: 44, borderRadius: 12, backgroundColor: '#1C1C1F', color: '#F4F4F5', paddingHorizontal: 14, fontSize: 16, marginBottom: 10 },
  swatch: { width: 34, height: 34, borderRadius: 17, borderWidth: 2, borderColor: 'rgba(255,255,255,0.14)' },
  swatchOn: { borderColor: '#F4F4F5' },
  emojiButton: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#1C1C1F', alignItems: 'center', justifyContent: 'center' },
  emoji: { fontSize: 22 },
  hint: { color: '#71717A', fontSize: 12, lineHeight: 17, marginTop: 6 },
  actionRow: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#1C1C1F' },
  action: { flex: 1, height: 46, borderRadius: 23, backgroundColor: '#1C1C1F', alignItems: 'center', justifyContent: 'center' },
  actionText: { color: '#F4F4F5', fontSize: 15, fontWeight: '600' },
  actionSend: { backgroundColor: GREEN },
  actionSendText: { color: '#FFFFFF' },
});
