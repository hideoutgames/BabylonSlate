import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";

/**
 * A standalone Sprite quad's Tint (the Sprite component's `tint`): multiplies its colour and alpha in the unlit graph's
 * finish (`UnlitFinishBlock`), in every Shading Mode, over the overlay style's own tint. A leaf, so the unlit blocks
 * read it without an import cycle; a batched sprite carries its Tint per instance instead (`WorldSpriteBatcher`).
 */
const tints = new WeakMap<AbstractMesh, readonly [number, number, number, number]>();
const WHITE = [1, 1, 1, 1] as const;

/** Sets (or, white, clears) a mesh's Sprite Tint. */
export function setSpriteTint(mesh: AbstractMesh, tint: readonly [number, number, number, number]): void {
  if (tint[0] === 1 && tint[1] === 1 && tint[2] === 1 && tint[3] === 1) tints.delete(mesh);
  else tints.set(mesh, [tint[0], tint[1], tint[2], tint[3]]);
}

/** The mesh's Sprite Tint, white when it has none. */
export function spriteTintOf(mesh: AbstractMesh | undefined): readonly [number, number, number, number] {
  return (mesh && tints.get(mesh)) ?? WHITE;
}
