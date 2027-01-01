/**
 * What a 2D collision shape blocks: bodies and 2D light (`physicsAndLight`), bodies only (`physics`), or 2D light
 * only (`light`). Tileset tiles, Sprites, Sprite Animation frames and 2D Colliders share it.
 */
export type Collision2DBlocks = "physicsAndLight" | "physics" | "light";

export const COLLISION_2D_BLOCKS: readonly Collision2DBlocks[] = ["physicsAndLight", "physics", "light"];

export const COLLISION_2D_BLOCKS_LABELS: Readonly<Record<Collision2DBlocks, string>> = {
  physicsAndLight: "Physics and Light",
  physics: "Physics Only",
  light: "Light Only",
};

/** A stored value as a Blocks setting; anything else is the default, Physics and Light. */
export function parseCollision2DBlocks(value: unknown): Collision2DBlocks {
  return value === "physics" || value === "light" ? value : "physicsAndLight";
}

/** Whether a shape with `blocks` takes part in physics: a collider, traces, sweeps, overlaps, nav bake and Drop. */
export function collision2DBlocksPhysics(blocks: Collision2DBlocks): boolean {
  return blocks !== "light";
}

/** Whether a shape with `blocks` casts 2D light shadows. */
export function collision2DBlocksLight(blocks: Collision2DBlocks): boolean {
  return blocks !== "physics";
}

/**
 * Whether a 2D Collider with these stored properties is Light Only, so makes no physics collider. Never with Sprite
 * Collision, whose shapes carry their own Blocks: the value an earlier shape left there is not shown and counts for nothing.
 */
export function isLightOnlyCollider(blocks: unknown, shape: unknown): boolean {
  return blocks === "light" && (shape as { kind?: unknown } | null | undefined)?.kind !== "sprite";
}
