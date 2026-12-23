import { collision2DLightOutlines, spriteCollision2DFrame, tilemapLightOutlines, tilemapTilesetGuids } from "@haptic/assets";
import {
  collision2DBlocksLight, MIN_BLOCKING_VOLUME_HALF_EXTENT, movementColliderComponent, parseMovementProperties, resolvePixelsPerUnit, VOLUME_UNIT_SIZE,
  type SerializedActor, type SerializedTransform,
} from "@haptic/core";
import { colliderShapeOutline2D, movementCapsule, parseColliderProperties, parseRigidBodyProperties, transformOutlines2D, type Occluder2DShape } from "@haptic/physics";
import { authoredComponentActorTransform } from "./authored-transform-matrices";
import { spritePayloadFor, type MeshAssetContext } from "./mesh-assets";

const local = (transform: SerializedTransform) => ({
  position: { x: transform.position[0], y: transform.position[1], z: transform.position[2] },
  rotation: { x: transform.rotation[0], y: transform.rotation[1], z: transform.rotation[2], w: transform.rotation[3] },
  scale: { x: transform.scale[0], y: transform.scale[1], z: transform.scale[2] },
});

/** The actor's world pose a body caster depends on: its 2D scale and its angle about Z. */
export type AuthoredBodyPose = { scale: { x: number; y: number }; angle: number };

/**
 * The editor's 2D shadow casters of one actor, from its document, as Play builds them: `shapes`
 * (`SpriteTileColliders.lightOutlines`) are each solid Collider whose Blocks casts (only with `colliders2D`, a 2D
 * physics Scene), its Sprite image's Light Only shapes (and its Physics and Light ones while a non-trigger Sprite
 * Collision Collider makes them collide) and its Tilemap's Blocks Light layers, in the actor's frame before its world
 * scale, which `Occluder2DGroup` applies with its pose. `bodyShapes` (`PhysicsWorldSync.bodyLightOutlines`, 2D
 * physics only) are a Blocking Volume's box and a Movement capsule, in the body's frame and world size.
 */
export function authoredOccluders2D(
  actor: SerializedActor,
  assets: MeshAssetContext | undefined,
  colliders2D: boolean,
  pose: AuthoredBodyPose = { scale: { x: 1, y: 1 }, angle: 0 },
): { shapes: Occluder2DShape[]; bodyShapes: Occluder2DShape[] } {
  const outlines: Occluder2DShape[] = [];
  let spriteCollider = false;
  let solid = false;
  for (const component of actor.components) {
    if (component.classId !== "ColliderComponent" || !colliders2D) continue;
    let collider: ReturnType<typeof parseColliderProperties>;
    try { collider = parseColliderProperties(component.properties, "2d"); } catch { continue; }
    if (collider.isTrigger) continue;
    if (collider.blocks !== "light") solid = true;
    if (collider.shape.kind === "sprite") { spriteCollider = true; continue; }
    if (!collision2DBlocksLight(collider.blocks)) continue;
    const outline = colliderShapeOutline2D(collider.shape);
    if (outline) outlines.push(...transformOutlines2D([outline], local(authoredComponentActorTransform(actor, component))));
  }
  const guid = (value: unknown) => typeof value === "string" ? value : "";
  const sprite = actor.components.find((component) => component.classId === "SpriteComponent");
  const spritePayload = sprite ? spritePayloadFor(assets, sprite.properties.assetGuid) : undefined;
  if (sprite && spritePayload) {
    const frame = spriteCollision2DFrame({
      pivot: spritePayload.pivot,
      pixelWidth: spritePayload.width ?? 100,
      pixelHeight: spritePayload.height ?? 100,
      pixelsPerUnit: resolvePixelsPerUnit(spritePayload.pixelsPerUnit > 0 ? spritePayload.pixelsPerUnit : assets?.pixelsPerUnit),
    });
    const shapes = spritePayload.collision.filter((shape) => shape.blocks === "light" || (spriteCollider && shape.blocks === "physicsAndLight"));
    outlines.push(...transformOutlines2D(collision2DLightOutlines(shapes, frame), local(authoredComponentActorTransform(actor, sprite))));
  }
  const tilemapComponent = actor.components.find((component) => component.classId === "TilemapComponent");
  const tilemap = tilemapComponent ? assets?.tilemaps?.get(guid(tilemapComponent.properties.assetGuid)) : undefined;
  const tilesets = assets?.tilesets;
  if (tilemapComponent && tilemap && tilesets && tilemapTilesetGuids(tilemap).length > 0) {
    const ppu = resolvePixelsPerUnit(assets?.pixelsPerUnit);
    const shapes = tilemapLightOutlines(tilemap, tilesets, tilemap.tileWidth / ppu, tilemap.tileHeight / ppu);
    outlines.push(...transformOutlines2D(shapes, local(authoredComponentActorTransform(actor, tilemapComponent))));
  }
  return { shapes: outlines, bodyShapes: colliders2D ? bodyOccluders(actor, pose, solid || !!tilemapComponent) : [] };
}

/**
 * A Blocking Volume's box (half its scaled `VOLUME_UNIT_SIZE`, at least `MIN_BLOCKING_VOLUME_HALF_EXTENT`) and a
 * Movement capsule (world size, upright), as `PhysicsColliderSets` builds them, in the body's frame. `solid` says the
 * actor has shapes of its own, which a Movement steering a dynamic Rigid Body keeps instead of the capsule.
 */
function bodyOccluders(actor: SerializedActor, pose: AuthoredBodyPose, solid: boolean): Occluder2DShape[] {
  const outlines: Occluder2DShape[] = [];
  const has = (classId: string) => actor.components.some((component) => component.classId === classId);
  const volume = actor.components.some((component) => component.classId === "BlockingVolumeComponent");
  if (volume) {
    const hx = Math.max(Math.abs(pose.scale.x) * VOLUME_UNIT_SIZE / 2, MIN_BLOCKING_VOLUME_HALF_EXTENT);
    const hy = Math.max(Math.abs(pose.scale.y) * VOLUME_UNIT_SIZE / 2, MIN_BLOCKING_VOLUME_HALF_EXTENT);
    outlines.push({ closed: true, points: [-hx, -hy, hx, -hy, hx, hy, -hx, hy] });
  }
  const movements = actor.components.filter((component) => component.classId === "MovementComponent");
  const rigid = actor.components.find((component) => component.classId === "RigidBodyComponent");
  const motion = rigid ? parseRigidBodyProperties(rigid.properties).motionType : null;
  if (movements.length !== 1 || has("NavAgentComponent") || has("RagdollComponent") || has("WaterBuoyancyComponent") || motion === "static") return outlines;
  if (motion === "dynamic" && (solid || volume)) return outlines;
  const props = parseMovementProperties(movements[0]!.properties);
  // The capsule Collider that Movement names gives the capsule its size and its centre.
  const named = movementColliderComponent(actor.components, props.colliderComponentId);
  let shape: ReturnType<typeof parseColliderProperties>["shape"] | undefined;
  try { shape = named ? parseColliderProperties(named.properties, "2d").shape : undefined; } catch { shape = undefined; }
  const pose2d = named ? local(authoredComponentActorTransform(actor, named)) : undefined;
  const { radius, height, center } = movementCapsule(props, shape && pose2d ? { shape, position: pose2d.position, scale: pose2d.scale } : null, { x: pose.scale.x, y: pose.scale.y, z: 1 });
  const capsule = colliderShapeOutline2D({ kind: "capsule2d", radius, halfHeight: Math.max(0, height / 2 - radius) });
  // Upright in the world: turned back by the actor's angle in its body's frame.
  if (capsule) outlines.push(...transformOutlines2D([capsule], {
    position: center,
    rotation: { x: 0, y: 0, z: Math.sin(-pose.angle / 2), w: Math.cos(-pose.angle / 2) },
    scale: { x: 1, y: 1, z: 1 },
  }));
  return outlines;
}
