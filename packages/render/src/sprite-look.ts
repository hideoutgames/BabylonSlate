import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SpriteLook } from "@haptic/core";
import { batchedSpriteOf } from "./sprite-batch-handle";
import { isSpriteQuad, setSpriteQuadFlip } from "./sprite-quad";
import { setSpriteTint } from "./sprite-tint";

/**
 * Draws a Sprite component's visual with its Tint, Flip X and Flip Y (`SpriteLook`), the one path the editor viewport
 * and Play share: a batched sprite takes it per instance (`BatchedSpriteHandle.setLook`); a standalone quad and its
 * crossfade quad (`<name>-blend`) mirror their frames (`setSpriteQuadFlip`) and tint in the unlit finish
 * (`setSpriteTint`). A white placeholder with no Sprite only tints. Sizes, sorting, colliders and children are untouched.
 */
export function applySpriteLook(mesh: Mesh, look: SpriteLook): void {
  const batched = batchedSpriteOf(mesh);
  if (batched) {
    batched.setLook(look);
    return;
  }
  for (const target of [mesh, ...mesh.getChildMeshes(true).filter((child) => child.name === `${mesh.name}-blend`)] as Mesh[]) {
    if (isSpriteQuad(target)) setSpriteQuadFlip(target, look.flipX, look.flipY);
    setSpriteTint(target, look.tint);
  }
}
