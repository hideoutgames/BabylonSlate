import { AlphaState } from "@babylonjs/core/States/alphaCullingState";

/** Red, green, blue and alpha, 0 to 1. */
export type Rgba = [number, number, number, number];

/** One blended write into an RGBA8 target, by the factors Babylon sets for `mode` (its own table). */
export function blend(mode: number, source: Rgba, destination: Rgba): Rgba {
  const state = new AlphaState(false) as unknown as { setAlphaMode(mode: number, target: number): void; _blendFunctionParameters: number[]; _blendEquationParameters: number[] };
  state.setAlphaMode(mode, 0);
  const [srcRgb, dstRgb, srcAlpha, dstAlpha] = state._blendFunctionParameters.slice(0, 4) as [number, number, number, number];
  // Every mode here adds its two terms (FUNC_ADD).
  const equation = state._blendEquationParameters[0] ?? 32774;
  if (equation !== 32774) throw new Error(`Unexpected blend equation ${equation}`);
  const factor = (name: number, channel: number): number => {
    switch (name) {
      case 0: return 0;
      case 1: return 1;
      case 768: return source[channel]!;
      case 769: return 1 - source[channel]!;
      case 770: return source[3];
      case 771: return 1 - source[3];
      case 772: return destination[3];
      case 773: return 1 - destination[3];
      case 774: return destination[channel]!;
      case 775: return 1 - destination[channel]!;
      default: throw new Error(`Unexpected blend factor ${name}`);
    }
  };
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return source.map((value, channel) => {
    const [src, dst] = channel < 3 ? [srcRgb, dstRgb] : [srcAlpha, dstAlpha];
    return clamp(value * factor(src, channel) + destination[channel]! * factor(dst, channel));
  }) as Rgba;
}
