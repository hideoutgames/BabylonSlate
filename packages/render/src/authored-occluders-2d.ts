import { collision2DLightOutlines, spriteCollision2DFrame, tilemapLightOutlines, tilemapTilesetGuids } from "@haptic/assets";
import { collision2DBlocksLight, type SerializedActor, type SerializedTransform } from "@haptic/core";
import { colliderShapeOutline2D, parseColliderProperties, transformOutlines2D, type Occluder2DShape } from "@haptic/physics";
import type { MeshAssetContext } from "./mesh-assets";

const local = (transform: SerializedTransform | undefined) => ({
  position: { x: transform?.position[0] ?? 0, y: transform?.position[1] ?? 0, z: transform?.position[2] ?? 0 },
  rotation: { x: transform?.rotation[0] ?? 0, y: transform?.rotation[1] ?? 0, z: transform?.rotation[2] ?? 0, w: transform?.rotation[3] ?? 1 },
  scale: { x: transform?.scale[0] ?? 1, y: transform?.scale[1] ?? 1, z: transform?.scale[2] ?? 1 },
});

/**
 * The editor's 2D shadow casters of one actor, from its document, as Play's `SpriteTileColliders.lightOutlines` builds
 * them: each solid Collider whose Blocks casts (only with `colliders2D`, a 2D physics Scene), the light shapes of its
 * Sprite's image and of its Tilemap's Blocks Light layers. None needs a body. In the actor's frame before its world
 * scale, which `Occluder2DGroup` applies with its pose.
 */
export function authoredOccluders2D(actor: SerializedActor, assets: MeshAssetContext | undefined, colliders2D: boolean): Occluder2DShape[] {
  const outlines: Occluder2DShape[] = [];
  for (const component of actor.components) {
    if (component.classId !== "ColliderComponent" || !colliders2D) continue;
    let collider: ReturnType<typeof parseColliderProperties>;
    try { collider = parseColliderProperties(component.properties, "2d"); } catch { continue; }
    if (collider.isTrigger || collider.shape.kind === "sprite" || !collision2DBlocksLight(collider.blocks)) continue;
    const outline = colliderShapeOutline2D(collider.shape);
    if (outline) outlines.push(...transformOutlines2D([outline], local(component.transform)));
  }
  const guid = (value: unknown) => typeof value === "string" ? value : "";
  const sprite = actor.components.find((component) => component.classId === "SpriteComponent");
  const spritePayload = sprite ? assets?.spritePayloads?.get(guid(sprite.properties.assetGuid)) : undefined;
  if (sprite && spritePayload) {
    const frame = spriteCollision2DFrame({
      pivot: spritePayload.pivot,
      pixelWidth: spritePayload.width ?? 100,
      pixelHeight: spritePayload.height ?? 100,
      pixelsPerUnit: spritePayload.pixelsPerUnit > 0 ? spritePayload.pixelsPerUnit : assets?.pixelsPerUnit ?? 100,
    });
    outlines.push(...transformOutlines2D(collision2DLightOutlines(spritePayload.collision, frame), local(sprite.transform)));
  }
  const tilemapComponent = actor.components.find((component) => component.classId === "TilemapComponent");
  const tilemap = tilemapComponent ? assets?.tilemaps?.get(guid(tilemapComponent.properties.assetGuid)) : undefined;
  const tilesets = assets?.tilesets;
  if (tilemapComponent && tilemap && tilesets && tilemapTilesetGuids(tilemap).length > 0) {
    const ppu = assets?.pixelsPerUnit && assets.pixelsPerUnit > 0 ? assets.pixelsPerUnit : 100;
    const shapes = tilemapLightOutlines(tilemap, tilesets, tilemap.tileWidth / ppu, tilemap.tileHeight / ppu);
    outlines.push(...transformOutlines2D(shapes, local(tilemapComponent.transform)));
  }
  return outlines;
}
