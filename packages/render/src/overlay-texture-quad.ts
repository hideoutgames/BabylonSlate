import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { createEnginePlane } from "./engine-primitives";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { sniffImageSize, sniffKtx2Size } from "@haptic/assets";
import { OVERLAY_SURFACE_SIZE } from "@haptic/core";
import { applyAlbedoTexture, type MeshAssetContext } from "./mesh-assets";
import { setUnlitMaterial, type UnlitBinding, type UnlitMaterialKey } from "./unlit-material";
import { setUserInterfaceFallback } from "./user-interface-material";

/** A 2D Texture's size without a known image: the `OVERLAY_SURFACE_SIZE` square every scale-sized visual draws. */
export const OVERLAY_TEXTURE_DEFAULT_SIZE = { width: OVERLAY_SURFACE_SIZE, height: OVERLAY_SURFACE_SIZE };

/**
 * A 2D Texture's size at scale 1 in layer units: its authored Texture's pixels, one design pixel per texel.
 * GPU bytes (LOD/KTX2) are a fallback sniff only. A missing guid or size takes `OVERLAY_TEXTURE_DEFAULT_SIZE`.
 */
export function overlayTextureSize(
  guid: string | null | undefined,
  textureBytes: ReadonlyMap<string, Uint8Array | Blob> | undefined,
  texturePixelSizes?: ReadonlyMap<string, { width: number; height: number }>,
): { width: number; height: number } {
  if (!guid) {
    return { ...OVERLAY_TEXTURE_DEFAULT_SIZE };
  }
  const authored = texturePixelSizes?.get(guid);
  if (
    authored &&
    authored.width > 0 &&
    authored.height > 0
  ) {
    return { width: authored.width, height: authored.height };
  }
  if (!textureBytes) {
    return { ...OVERLAY_TEXTURE_DEFAULT_SIZE };
  }
  const bytes = textureBytes.get(guid);
  if (!(bytes instanceof Uint8Array)) {
    return { ...OVERLAY_TEXTURE_DEFAULT_SIZE };
  }
  const px = sniffKtx2Size(bytes) ?? sniffImageSize(bytes);
  if (!px) {
    return { ...OVERLAY_TEXTURE_DEFAULT_SIZE };
  }
  return { width: px.width, height: px.height };
}

export function overlayTextureVisualKind(
  guid: string | null | undefined,
  hitTest: unknown,
  textureBytes?: ReadonlyMap<string, Uint8Array | Blob>,
  texturePixelSizes?: ReadonlyMap<string, { width: number; height: number }>,
): string {
  const size = overlayTextureSize(guid, textureBytes, texturePixelSizes);
  return `2dtexture:${guid ?? ""}:${size.width}x${size.height}:${String(hitTest ?? "ignore")}`;
}

/** An overlay surface's construction look: a flat unlit colour from both sides (white by default). */
const OVERLAY_UNLIT: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: true, role: "world" };

/** An overlay surface's construction look, reapplied after an authored material or texture stops drawing in its place. */
export interface OverlayUnlitFallback {
  readonly binding: UnlitBinding;
  /** Draws `mesh` (the surface by default) with the construction look; returns the unlit Material it draws. */
  apply(mesh?: AbstractMesh): NodeMaterial;
}

/** Draws `mesh` with its construction look now, and returns it for later restores. */
export function applyOverlayUnlitMaterial(
  mesh: AbstractMesh,
  color: readonly [number, number, number] = [1, 1, 1],
  alpha = 1,
): OverlayUnlitFallback {
  const binding: UnlitBinding = { texture: null, color, alpha, cutoff: 0, blend: false, textureAlpha: false, twoSided: false };
  const fallback: OverlayUnlitFallback = { binding, apply: (target = mesh) => setUnlitMaterial(target, OVERLAY_UNLIT, binding) };
  fallback.apply();
  return fallback;
}

/**
 * `applyOverlayUnlitMaterial` for the surface of a 2D component that takes a User Interface Material: its look when it
 * draws none, which `restoreUserInterfaceFallback` brings back.
 */
export function applyUserInterfaceFallback(
  mesh: AbstractMesh,
  color?: readonly [number, number, number],
  alpha?: number,
): OverlayUnlitFallback {
  const fallback = applyOverlayUnlitMaterial(mesh, color, alpha);
  setUserInterfaceFallback(mesh, () => fallback.apply());
  return fallback;
}

/** Unlit overlay plane sized to the texture, then albedo if bytes are cached. */
export function createOverlayTextureQuad(
  scene: Scene,
  name: string,
  textureGuid: string | null | undefined,
  assets?: MeshAssetContext,
): Mesh {
  const size = overlayTextureSize(textureGuid, assets?.textureBytes, assets?.texturePixelSizes);
  // V = 0 at the quad's top and the texture unflipped (2D albedo): upright, as through a Material.
  const mesh = createEnginePlane(
    name,
    { width: size.width, height: size.height },
    scene,
  );
  try {
    applyOverlayUnlitMaterial(mesh);
    applyAlbedoTexture(mesh, scene, textureGuid, assets);
    return mesh;
  } catch (error) {
    mesh.dispose();
    throw error;
  }
}
