import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { Scene } from "@babylonjs/core/scene";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { areaLightLtcTexture } from "./area-light-resources";
import { ownedFrameGraphTextures, ownedSceneFrameGraphs } from "./scene-frame-graphs";

/**
 * The native textures a Scene still references: every texture registered with it, every texture
 * its Materials sample, and its environment textures. Textures built on the Engine rather than the
 * Scene (the ResourceCache's) reach it only through a Material or the environment, so
 * `scene.textures` alone would miss them. A render target holds more than its colour texture: its
 * depth/stencil texture and every attachment of a multi render target are separate native textures
 * the Engine caches, so they are held with it. The rect area-light LTC tables are built once per Engine and
 * shared by reference count (`retainAreaLightLookup`); a Scene holds them, the native pair and the light block's
 * stacked copy, while it retains them. The targets its frame graphs allocated are its own too, the renderer's
 * explicitly owned ones included (`ownSceneFrameGraph`), with those a graph keeps outside its pool
 * (`ownFrameGraphTextures`): a paused editor view rebuilds its graph while a Play session
 * ends. Reading never creates a texture.
 */
export function internalTexturesHeldByScene(scene: Scene): Set<InternalTexture> {
  const held = new Set<InternalTexture>();
  const hold = (texture: BaseTexture | null | undefined) => {
    const internal = texture?.getInternalTexture();
    if (internal) held.add(internal);
    const target = (texture as { renderTarget?: RenderTargetWrapper | null } | null | undefined)?.renderTarget;
    if (!target) return;
    if (target.texture) held.add(target.texture);
    for (const attachment of target.textures ?? []) held.add(attachment);
    if (target.depthStencilTexture) held.add(target.depthStencilTexture);
  };
  for (const texture of scene.textures) hold(texture);
  for (const material of scene.materials) for (const texture of material.getActiveTextures()) hold(texture);
  hold(scene.environmentTexture);
  hold(scene.environmentBRDFTexture);
  hold(scene._ltcTextures?.LTC1);
  hold(scene._ltcTextures?.LTC2);
  hold(areaLightLtcTexture(scene));
  for (const graph of [...scene.frameGraphs, ...ownedSceneFrameGraphs(scene)]) {
    for (const internal of frameGraphTargets(graph)) held.add(internal);
  }
  return held;
}

/**
 * Babylon 9.40 `FrameGraphTextureManager` storage: one entry per handle (aliases share a native texture) and the
 * ping-pong pairs of history textures.
 */
type GraphTextureStorage = {
  _textures?: Map<number, { texture: InternalTexture | null }>;
  _historyTextures?: Map<number, { textures: Array<InternalTexture | null> }>;
};

function frameGraphTargets(graph: FrameGraph): InternalTexture[] {
  const storage = graph.textureManager as unknown as GraphTextureStorage;
  const targets: InternalTexture[] = [...ownedFrameGraphTextures(graph)];
  for (const entry of storage._textures?.values() ?? []) if (entry.texture) targets.push(entry.texture);
  for (const entry of storage._historyTextures?.values() ?? []) for (const texture of entry.textures) if (texture) targets.push(texture);
  return targets;
}
