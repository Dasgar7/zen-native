/**
 * One Skia canvas draws the whole picture: the photo, the sliders, the filter,
 * the text and stickers, the drawing, and the crop frame. Everything here runs
 * on the phone, with no server and no model.
 */
import React, { useMemo } from 'react';
import {
  Canvas,
  Circle,
  Group,
  Image as SkiaImage,
  Path,
  RadialGradient,
  Rect,
  RoundedRect,
  RuntimeShader,
  Skia,
  Text as SkText,
  TileMode,
  matchFont,
  useImage,
  type CanvasRef,
  type SkFont,
} from '@shopify/react-native-skia';
import { Platform, View } from 'react-native';
import { effectiveAdjust, placement, type Doc, type Layer, type Rect as RectN, type Stroke } from './model';

/** Highlights and shadows need a per-pixel curve, so they use a small shader. */
const TONE_SKSL = `
uniform shader image;
uniform float uHigh;
uniform float uShad;
half4 main(float2 xy) {
  half4 c = image.eval(xy);
  half l = dot(c.rgb, half3(0.2990, 0.5870, 0.1140));
  half lift = (uShad * (1.0 - l) - uHigh * l) * 0.6;
  c.rgb = clamp(c.rgb + half3(lift), 0.0, 1.0);
  return c;
}`;

/** Grain is plain noise, no picture needed. */
const GRAIN_SKSL = `
uniform float uSeed;
half4 main(float2 xy) {
  half n = fract(sin(dot(xy + float2(uSeed, uSeed * 1.7), float2(12.9898, 78.233))) * 43758.5453);
  return half4(half3(n), 1.0);
}`;

export const toneEffect = (() => {
  try {
    return Skia.RuntimeEffect.Make(TONE_SKSL);
  } catch {
    return null;
  }
})();

const grainEffect = (() => {
  try {
    return Skia.RuntimeEffect.Make(GRAIN_SKSL);
  } catch {
    return null;
  }
})();

/** 4x5 colour matrix multiply: a after b. */
function mul(a: number[], b: number[]): number[] {
  const out = new Array(20).fill(0);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 5; col++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[row * 5 + k]! * b[k * 5 + col]!;
      if (col === 4) sum += a[row * 5 + 4]!;
      out[row * 5 + col] = sum;
    }
  }
  return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];

function colourMatrix(adjust: {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
}): number[] {
  const b = (adjust.brightness / 100) * 0.32;
  const bright = [1, 0, 0, 0, b, 0, 1, 0, 0, b, 0, 0, 1, 0, b, 0, 0, 0, 1, 0];

  const c = 1 + (adjust.contrast / 100) * 0.85;
  const off = 0.5 * (1 - c);
  const contrast = [c, 0, 0, 0, off, 0, c, 0, 0, off, 0, 0, c, 0, off, 0, 0, 0, 1, 0];

  const s = Math.max(0, 1 + adjust.saturation / 100);
  const lr = 0.2126;
  const lg = 0.7152;
  const lb = 0.0722;
  const sat = [
    lr * (1 - s) + s, lg * (1 - s), lb * (1 - s), 0, 0,
    lr * (1 - s), lg * (1 - s) + s, lb * (1 - s), 0, 0,
    lr * (1 - s), lg * (1 - s), lb * (1 - s) + s, 0, 0,
    0, 0, 0, 1, 0,
  ];

  const w = (adjust.warmth / 100) * 0.22;
  const warm = [1 + w, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1 - w, 0, 0, 0, 0, 0, 1, 0];

  return mul(mul(mul(bright, contrast), sat), warm);
}

const familyFor = (font: 'sans' | 'serif' | 'mono') => {
  if (font === 'serif') return Platform.OS === 'ios' ? 'Georgia' : 'serif';
  if (font === 'mono') return Platform.OS === 'ios' ? 'Menlo' : 'monospace';
  return Platform.OS === 'ios' ? 'Helvetica' : 'sans-serif';
};

function fontFor(font: 'sans' | 'serif' | 'mono', size: number): SkFont | null {
  try {
    return matchFont({ fontFamily: familyFor(font), fontSize: Math.max(6, size), fontWeight: 'normal' });
  } catch {
    return null;
  }
}

function textPoint(layer: Extract<Layer, { kind: 'text' }>, w: number, h: number, size: number) {
  const font = fontFor(layer.font, size);
  const width = font ? font.measureText(layer.text || ' ').width : size * (layer.text || ' ').length * 0.55;
  const x = layer.x * w - width / 2;
  const y = layer.y * h + size * 0.34;
  return { font, x, y };
}

export type SceneProps = {
  doc: Doc;
  width: number;
  height: number;
  /** The crop frame being dragged, in view space. */
  cropPreview?: RectN | null;
  canvasRef?: React.RefObject<CanvasRef | null>;
};

export function EditorScene({ doc, width, height, cropPreview, canvasRef }: SceneProps) {
  const image = useImage(doc.source.uri);
  const adjust = useMemo(() => effectiveAdjust(doc), [doc]);

  const scale = doc.source.width > 0 && width > 0 ? doc.source.width / width : 1;
  const px = width > 0 ? width / 1000 : 0.4;

  /** Blur, sharpen and the tone curve, as one image filter. */
  const layerPaint = useMemo(() => {
    const paint = Skia.Paint();
    let chain: ReturnType<typeof Skia.ImageFilter.MakeBlur> | null = null;

    if (adjust.blur > 0) {
      const sigma = Math.max(0.4, (adjust.blur / 100) * 14 * scale);
      chain = Skia.ImageFilter.MakeBlur(sigma, sigma, TileMode.Decal, chain);
    }
    if (adjust.sharpen > 0) {
      const k = (adjust.sharpen / 100) * 0.9;
      const kernel = [0, -k, 0, -k, 1 + 4 * k, -k, 0, -k, 0];
      chain = Skia.ImageFilter.MakeMatrixConvolution(3, 3, kernel, 1, 0, 1, 1, TileMode.Decal, false, chain);
    }
    const matrix = colourMatrix(adjust);
    if (matrix.some((v, i) => v !== IDENTITY[i])) {
      chain = Skia.ImageFilter.MakeColorFilter(Skia.ColorFilter.MakeMatrix(matrix), chain);
    }
    if (toneEffect && (adjust.highlights !== 0 || adjust.shadows !== 0)) {
      try {
        const builder = Skia.RuntimeShaderBuilder(toneEffect);
        builder.setUniform('uHigh', [Math.max(0, adjust.highlights) / 100]);
        builder.setUniform('uShad', [Math.max(0, adjust.shadows) / 100]);
        chain = Skia.ImageFilter.MakeRuntimeShader(builder, 'image', chain);
      } catch {
        // The curve is skipped, the rest of the edit still shows.
      }
    }
    paint.setImageFilter(chain);
    return paint;
  }, [adjust, scale]);

  const blurPaint = useMemo(() => {
    const paint = Skia.Paint();
    paint.setImageFilter(Skia.ImageFilter.MakeBlur(28 * px * 3, 28 * px * 3, TileMode.Clamp, null));
    return paint;
  }, [px]);

  const place = useMemo(() => placement(doc, width, height), [doc, width, height]);
  const hasExpand = doc.expand.t + doc.expand.r + doc.expand.b + doc.expand.l > 0.001;

  /** Text and stickers sit on the picture, in the same space as the crop frame. */
  const overlay = doc.window;
  const toCanvas = (x: number, y: number) => ({ x: (x - overlay.x) / overlay.w, y: (y - overlay.y) / overlay.h });

  return (
    <Canvas style={{ width, height }} ref={canvasRef}>
      {hasExpand ? (
        <Group layer={blurPaint}>
          <SkiaImage image={image} x={0} y={0} width={width} height={height} fit="cover" opacity={0.75} />
        </Group>
      ) : null}

      <Group layer={layerPaint}>
        <Group origin={{ x: place.center.x, y: place.center.y }} transform={[{ rotate: place.angle }]}>
          <Group origin={{ x: place.center.x, y: place.center.y }} transform={[{ scaleX: doc.flipH ? -1 : 1 }, { scaleY: doc.flipV ? -1 : 1 }]}>
            {image ? (
              <SkiaImage image={image} x={place.x} y={place.y} width={place.width} height={place.height} fit="fill" />
            ) : null}
          </Group>
        </Group>
      </Group>

      {/* Text and stickers */}
      {doc.layers.map(layer => (
        <Group key={layer.id}>
          {layer.kind === 'text'
            ? (() => {
                const size = layer.size * (width / doc.window.w || width);
                const point = textPoint(layer, width, height, size);
                if (!point.font) return null;
                const at = toCanvas(layer.x, layer.y);
                const cx = at.x * width;
                const cy = at.y * height;
                const rad = (layer.rotation * Math.PI) / 180;
                const shift = layer.shadow;
                return (
                  <Group origin={{ x: cx, y: cy }} transform={[{ rotate: rad }]}>
                    {shift > 0 ? (
                      <SkText
                        x={point.x}
                        y={point.y + shift * 2}
                        text={layer.text}
                        font={point.font}
                        color="rgba(0,0,0,0.55)"
                      />
                    ) : null}
                    {layer.outline > 0 ? (
                      <SkText
                        x={point.x}
                        y={point.y}
                        text={layer.text}
                        font={point.font}
                        color={layer.outlineColor}
                        style="stroke"
                        strokeWidth={layer.outline}
                      />
                    ) : null}
                    <SkText x={point.x} y={point.y} text={layer.text} font={point.font} color={layer.color} />
                  </Group>
                );
              })()
            : (() => {
                const size = layer.size * (width / doc.window.w || width);
                const at = toCanvas(layer.x, layer.y);
                const cx = at.x * width;
                const cy = at.y * height;
                const rad = (layer.rotation * Math.PI) / 180;
                const half = size / 2;
                if (layer.glyph === 'circle') {
                  return (
                    <Circle cx={cx} cy={cy} r={half} color={layer.color} style="stroke" strokeWidth={Math.max(2, size * 0.06)} />
                  );
                }
                if (layer.glyph === 'rect') {
                  return (
                    <Rect x={cx - half} y={cy - half} width={size} height={size} color={layer.color} style="stroke" strokeWidth={Math.max(2, size * 0.06)} />
                  );
                }
                if (layer.glyph === 'frame') {
                  return (
                    <RoundedRect
                      x={cx - half}
                      y={cy - half}
                      width={size}
                      height={size}
                      r={size * 0.12}
                      color={layer.color}
                      style="stroke"
                      strokeWidth={Math.max(3, size * 0.08)}
                    />
                  );
                }
                if (layer.glyph === 'band') {
                  return <Rect x={cx - half} y={cy - size * 0.16} width={size} height={size * 0.32} color={layer.color} />;
                }
                if (layer.glyph === 'arrow') {
                  const d = [
                    `M${cx - half} ${cy}`,
                    `L${cx + half} ${cy}`,
                    `M${cx + half * 0.4} ${cy - size * 0.22}`,
                    `L${cx + half} ${cy}`,
                    `L${cx + half * 0.4} ${cy + size * 0.22}`,
                  ].join(' ');
                  return (
                    <Group origin={{ x: cx, y: cy }} transform={[{ rotate: rad }]}>
                      <Path path={d} color={layer.color} style="stroke" strokeWidth={Math.max(2, size * 0.08)} strokeCap="round" />
                    </Group>
                  );
                }
                const emojiFont = fontFor('sans', size);
                if (!emojiFont) return null;
                const widthOf = emojiFont.measureText(layer.glyph).width;
                return (
                  <Group origin={{ x: cx, y: cy }} transform={[{ rotate: rad }]}>
                    <SkText x={cx - widthOf / 2} y={cy + size * 0.34} text={layer.glyph} font={emojiFont} color={layer.color} />
                  </Group>
                );
              })()}
        </Group>
      ))}

      {/* Drawing by hand. The eraser clears the drawing only, never the photo. */}
      <Group layer>
        {doc.strokes.map((stroke: Stroke) => {
          const d = stroke.points
            .map((point, index) => {
              const at = toCanvas(point.x, point.y);
              const x = at.x * width;
              const y = at.y * height;
              return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
            })
            .join(' ');
          const one = stroke.points.length === 1;
          const spot = one ? toCanvas(stroke.points[0]!.x, stroke.points[0]!.y) : null;
          const shape = one && spot ? `M${(spot.x * width).toFixed(1)} ${(spot.y * height).toFixed(1)} L${(spot.x * width + 0.1).toFixed(1)} ${(spot.y * height + 0.1).toFixed(1)}` : d;
          return (
            <Path
              key={stroke.id}
              path={shape}
              color={stroke.erase ? '#000000' : stroke.color}
              style="stroke"
              strokeWidth={Math.max(1, stroke.width * (width / doc.window.w))}
              strokeCap="round"
              strokeJoin="round"
              blendMode={stroke.erase ? 'clear' : 'srcOver'}
            />
          );
        })}
      </Group>

      {/* Vignette */}
      {adjust.vignette > 0 ? (
        <Rect x={0} y={0} width={width} height={height}>
          <RadialGradient
            c={{ x: width / 2, y: height / 2 }}
            r={Math.max(width, height) * 0.72}
            colors={['rgba(0,0,0,0)', `rgba(0,0,0,${Math.min(0.75, (adjust.vignette / 100) * 0.75)})`]}
            positions={[0.45, 1]}
          />
        </Rect>
      ) : null}

      {/* Grain */}
      {adjust.grain > 0 && grainEffect ? (
        <Group opacity={Math.min(0.6, (adjust.grain / 100) * 0.6)} blendMode="overlay">
          <Rect x={0} y={0} width={width} height={height}>
            <RuntimeShader source={grainEffect} uniforms={{ uSeed: 7 }} />
          </Rect>
        </Group>
      ) : null}

      {/* The crop frame */}
      {cropPreview ? (
        <CropOverlay rect={cropPreview} width={width} height={height} />
      ) : null}
    </Canvas>
  );
}

function CropOverlay({ rect, width, height }: { rect: RectN; width: number; height: number }) {
  const x = rect.x * width;
  const y = rect.y * height;
  const w = rect.w * width;
  const h = rect.h * height;
  const dim = 'rgba(0,0,0,0.55)';
  return (
    <Group>
      <Rect x={0} y={0} width={width} height={Math.max(0, y)} color={dim} />
      <Rect x={0} y={y + h} width={width} height={Math.max(0, height - y - h)} color={dim} />
      <Rect x={0} y={y} width={Math.max(0, x)} height={h} color={dim} />
      <Rect x={x + w} y={y} width={Math.max(0, width - x - w)} height={h} color={dim} />
      <Rect x={x} y={y} width={w} height={h} color="#FFFFFF" style="stroke" strokeWidth={1.5} />
      <Rect x={x + w / 3} y={y} width={0.5} height={h} color="rgba(255,255,255,0.35)" />
      <Rect x={x + (2 * w) / 3} y={y} width={0.5} height={h} color="rgba(255,255,255,0.35)" />
      <Rect x={x} y={y + h / 3} width={w} height={0.5} color="rgba(255,255,255,0.35)" />
      <Rect x={x} y={y + (2 * h) / 3} width={w} height={0.5} color="rgba(255,255,255,0.35)" />
    </Group>
  );
}

export function SceneHolder(props: SceneProps & { onLayout: (size: { width: number; height: number }) => void }) {
  return (
    <View onLayout={e => props.onLayout(e.nativeEvent.layout)}>
      <EditorScene {...props} />
    </View>
  );
}
