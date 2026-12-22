import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import { RenderingManager } from "@babylonjs/core/Rendering/renderingManager";
import { isPresortedPass } from "./draw-batching";
import { RENDERING_GROUP } from "./sorting";

/**
 * The Atmosphere's sky drawn after the world's opaque visuals instead of before them (and after its cut-out ones where a
 * pass sorts them, `configureCutoutSorting`), in every pass that draws it: the view, mirrors, captures. Its shader then
 * runs only where the sky shows. It draws at the far plane against their depth and writes none, and still before anything
 * that blends (particles, water, glass): the picture is the same.
 *
 * The sky's mesh stays in the `background` rendering group, behind what a Background sorting layer draws there. A pass
 * moves it only while it is the group's one draw.
 */

/** Babylon 9.40's queues of one rendering group, filled before its manager draws. */
type GroupQueues = {
  _empty: boolean;
  _opaqueSubMeshes: SmartArray<SubMesh>;
} & Record<"_alphaTestSubMeshes" | "_transparentSubMeshes" | "_depthOnlySubMeshes", SmartArray<SubMesh>> &
  Record<"_particleSystems" | "_spriteManagers" | "_edgesRenderers", { length: number }>;
type ManagerQueues = { _renderingGroups: (GroupQueues | undefined)[]; maintainStateBetweenFrames: boolean };

const skies = new WeakSet<AbstractMesh>();
let installed = false;

/** Draws `mesh`, a sky at the far plane that writes no depth, after what is opaque in each pass. */
export function drawSkyAfterOpaque(mesh: AbstractMesh): void {
  install();
  // Last among the cut-out draws it joins, which sort by it (`compareAlphaTestDraws`).
  mesh.alphaIndex = Number.POSITIVE_INFINITY;
  skies.add(mesh);
}

function install(): void {
  if (installed) return;
  installed = true;
  const prototype = RenderingManager.prototype;
  const render = prototype.render;
  prototype.render = function (this: RenderingManager, ...args: Parameters<RenderingManager["render"]>) {
    const [customRender, , , , , opaque = true, alphaTest = true] = args;
    if (!customRender && opaque && alphaTest) moveSky(this as unknown as ManagerQueues);
    render.apply(this, args);
  };
}

function moveSky(manager: ManagerQueues): void {
  const background = manager._renderingGroups[RENDERING_GROUP.background], world = manager._renderingGroups[RENDERING_GROUP.world];
  if (!background || background._empty || !world || world._empty || manager.maintainStateBetweenFrames) return;
  const own = background._opaqueSubMeshes;
  if (own.length !== 1 || !skies.has(own.data[0]!.getMesh()) || isPresortedPass(own)) return;
  if (background._alphaTestSubMeshes.length || background._transparentSubMeshes.length || background._depthOnlySubMeshes.length ||
    background._particleSystems.length || background._spriteManagers.length || background._edgesRenderers.length) return;
  // With nothing opaque to hide it, its own group draws it as well.
  if (!world._opaqueSubMeshes.length && !world._alphaTestSubMeshes.length) return;
  world._alphaTestSubMeshes.push(own.data[0]!);
  own.reset();
  background._empty = true;
}
