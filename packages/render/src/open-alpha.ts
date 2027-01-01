import { Constants } from "@babylonjs/core/Engines/constants";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";

const ZERO = 0, ONE = 1, ONE_MINUS_SRC_ALPHA = 771;
type BlendState = AbstractEngine["_alphaState"] & { readonly _blendFunctionParameters: ArrayLike<number> };

/** Whether a surface blended so hides what is behind it by its own alpha, and does not only add to it or multiply it. */
const covers = (mode: number) =>
  mode === Constants.ALPHA_COMBINE || mode === Constants.ALPHA_PREMULTIPLIED || mode === Constants.ALPHA_PREMULTIPLIED_PORTERDUFF;

/**
 * Draws a pass into a target cleared to alpha 1, whose alpha then says how much of each pixel is open: 0 behind a solid
 * surface, whatever alpha its Material outputs, and what a see-through one leaves. Babylon's own blend modes add their
 * alpha up, which would open again what a solid surface closed, so each mode set during the pass gets that factor for alpha.
 */
export function drawKeepingOpenAlpha(engine: AbstractEngine, draw: () => void): void {
  const state = engine._alphaState as BlendState;
  const own = Object.prototype.hasOwnProperty.call(engine, "setAlphaMode"), set = engine.setAlphaMode;
  const blend = (mode: number) => {
    if (mode !== Constants.ALPHA_DISABLE) {
      const factors = state._blendFunctionParameters;
      state.setAlphaBlendFunctionParameters(factors[0]!, factors[1]!, ZERO, covers(mode) ? ONE_MINUS_SRC_ALPHA : ONE);
      return;
    }
    state.setAlphaBlendFunctionParameters(ONE, ZERO, ZERO, ZERO);
    state.setAlphaEquationParameters(Constants.GL_ALPHA_EQUATION_ADD, Constants.GL_ALPHA_EQUATION_ADD);
    state.alphaBlend = true;
  };
  engine.setAlphaMode = (mode, ...rest) => {
    set.call(engine, mode, ...rest);
    blend(mode);
  };
  try {
    blend(Constants.ALPHA_DISABLE);
    draw();
  } finally {
    if (own) engine.setAlphaMode = set;
    else delete (engine as Partial<AbstractEngine>).setAlphaMode;
    state.alphaBlend = false;
  }
}
