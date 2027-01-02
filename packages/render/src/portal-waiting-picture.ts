import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";

/** A waiting portal's picture has this fraction of the view's width and height: a sixteenth of its memory. */
export const WAITING_PICTURE_SCALE = 1 / 4;

/** Waiting portals' pictures together take at most this share of the budget for rendering; the ones seen longest ago go. */
export const WAITING_BUDGET_SHARE = 1 / 16;

type GlEngine = AbstractEngine & { _gl?: WebGL2RenderingContext; _currentFramebuffer?: WebGLFramebuffer | null };
type GlTarget = RenderTargetWrapper & { _framebuffer?: WebGLFramebuffer | null };

/** Copies `from`'s colour into the smaller `to`, filtered: a blit, so no program compiles for it. */
export function shrinkPicture(engine: AbstractEngine, from: RenderTargetWrapper, to: RenderTargetWrapper): void {
  const { _gl: gl, _currentFramebuffer: bound } = engine as GlEngine, source = (from as GlTarget)._framebuffer, target = (to as GlTarget)._framebuffer;
  if (!gl?.blitFramebuffer || !source || !target) return;
  // A blit passes only the pixel ownership and scissor tests: scissoring is lifted for it.
  const scissor = gl.isEnabled(gl.SCISSOR_TEST);
  if (scissor) gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target);
  gl.blitFramebuffer(0, 0, from.width, from.height, 0, 0, to.width, to.height, gl.COLOR_BUFFER_BIT, gl.LINEAR);
  if (scissor) gl.enable(gl.SCISSOR_TEST);
  // Babylon tracks the bound framebuffer itself: put back what it believes is bound.
  gl.bindFramebuffer(gl.FRAMEBUFFER, bound ?? null);
}
