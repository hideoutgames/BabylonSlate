import type { RichTextEffects } from "@haptic/core";

export {
  layoutText2D, layoutText2DFromProperties, text2DRevealedBlockShift, text2DRevealedLineShift,
  type GlyphMetrics, type GlyphMetricsProvider, type GlyphSource, type LayoutText2DInput,
  type Text2DLayout, type Text2DLayoutItem, type Text2DLayoutLine,
} from "@haptic/core";

const HOVER_SPEED = 2;
const ROTATE_SPEED = 2;
const SHAKE_SCALE = 0.03;
const SHAKE_SPEED = 8;

function shakeSample(index: number, seed: number): number {
  const value = Math.sin(index * 127.1 + seed * 311.7) * 43758.5453123;
  return (value - Math.floor(value)) * 2 - 1;
}

function shakeNoise(time: number, seed: number): number {
  const step = Math.floor(time);
  const fraction = time - step;
  const blend = fraction * fraction * (3 - 2 * fraction);
  const start = shakeSample(step, seed);
  return start + (shakeSample(step + 1, seed) - start) * blend;
}

export type Text2DEffectSample = { x: number; y: number; rotation: number };

export type Text2DEffectContext = {
  time: number;
  index: number;
  fontSize: number;
  hoverPhase: number;
  rotatePhase: number;
  paused?: boolean;
  last?: Text2DEffectSample;
};

/** Stack shake / wave / hover / rotate in layer units (design pixels); `out` is filled and
 * returned when given, except while paused, which returns `context.last`. */
export function combineText2DEffects(
  effects: RichTextEffects,
  context: Text2DEffectContext,
  out?: Text2DEffectSample,
): Text2DEffectSample {
  if (context.paused && context.last) return context.last;
  const fontSize = context.fontSize > 0 ? context.fontSize : 32;
  let x = 0;
  let y = 0;
  if (effects.shake) {
    // Smooth between fixed noise samples so motion is independent of frame rate.
    const time = context.time * SHAKE_SPEED;
    const amplitude = effects.shake * fontSize * SHAKE_SCALE;
    x += shakeNoise(time, context.index * 2 + 1) * amplitude;
    y += shakeNoise(time, context.index * 2 + 2) * amplitude;
  }
  if (effects.waveSpeed || effects.waveIntensity) {
    y +=
      Math.sin(context.time * (effects.waveSpeed || 1) + context.index) *
      (effects.waveIntensity || 1) *
      fontSize;
  }
  if (effects.hover) {
    y += Math.sin(context.time * HOVER_SPEED + context.hoverPhase) * effects.hover * fontSize;
  }
  const rotation =
    effects.rotate !== 0
      ? Math.sin(context.time * ROTATE_SPEED + context.rotatePhase) *
        ((effects.rotate * Math.PI) / 180)
      : 0;
  if (!out) return { x, y, rotation };
  out.x = x;
  out.y = y;
  out.rotation = rotation;
  return out;
}
