import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import { ThinDepthPeelingRenderer } from "@babylonjs/core/Rendering/thinDepthPeelingRenderer.pure";

type Effects = [finalFragment: string, finalSamplers: string[]];
/** The members of Babylon's renderer the deferral stands in front of. */
type PeelingInternals = {
  _createEffects(...effects: Effects): void;
  _createRenderPassIds(): void;
  _disposeTextures(): void;
  isReady(): boolean;
  render(transparentSubMeshes: SmartArray<SubMesh>): SmartArray<SubMesh>;
  dispose(): void;
};

let installed = false;

/**
 * Every frame graph task that draws objects builds a depth peeling renderer for order-independent transparency, which
 * Haptic never turns on. Built with it, each view, preview, thumbnail and pick pass linked its programs, took six
 * render pass ids (releasing one walks every sub-mesh of every Scene) and, since Babylon's `dispose` forgets one of its
 * wrappers, left an Effect reference and its buffers behind. The renderer now builds them when first asked to draw.
 */
export function deferDepthPeelingResources(): void {
  if (installed) return;
  installed = true;
  const prototype = ThinDepthPeelingRenderer.prototype as unknown as PeelingInternals;
  const { _createEffects, _createRenderPassIds, isReady, render, dispose } = prototype;
  /** Renderers nothing has drawn with, and what their constructor asked for. */
  const idle = new WeakMap<PeelingInternals, Effects>();
  const awake = new WeakSet<PeelingInternals>();
  const wake = (renderer: PeelingInternals) => {
    const effects = idle.get(renderer);
    if (!effects) return;
    idle.delete(renderer);
    awake.add(renderer);
    _createEffects.apply(renderer, effects);
    _createRenderPassIds.call(renderer);
  };
  prototype._createEffects = function (...effects) { idle.set(this, effects); };
  // The constructor sets the pass count and `useRenderPasses` before its effects, and the task after them.
  prototype._createRenderPassIds = function () { if (awake.has(this)) _createRenderPassIds.call(this); };
  prototype.isReady = function () { wake(this); return isReady.call(this); };
  prototype.render = function (transparentSubMeshes) { wake(this); return render.call(this, transparentSubMeshes); };
  prototype.dispose = function () {
    if (!idle.delete(this)) dispose.call(this);
    else this._disposeTextures();
  };
}
