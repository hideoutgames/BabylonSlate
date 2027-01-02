import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  isWaterBodyClass, MIRROR_CLASS_ID, normalizeWaterBody, normalizeWaterRemoval, parseFogVolumeProperties, parseLandscapeProperties, parseMirrorProperties,
  parsePortalProperties, PORTAL_CLASS_ID, PRIMITIVE_MESH_DIMENSIONS, resolvePixelsPerUnit, VOLUME_UNIT_SIZE, waterKindForClass,
  type SerializedComponent, type SerializedScene,
} from "@haptic/core";
import { spriteWorldSize, tilemapPaintedExtent, tilemapPivot, type SpritePayload, type TilemapPayload } from "@haptic/assets";
import { parseColliderProperties } from "@haptic/physics";
import { authoredActorMatrices, authoredComponentActorTransform, authoredTransformMatrix } from "./authored-transform-matrices";
import { colliderShapePoints } from "./collider-visual";

/** What a Scene's assets measure, by guid. */
export interface SceneContentSizes {
  /** Each Model's box in its own space, Import Scale applied. */
  models?: ReadonlyMap<string, Box>;
  sprites?: ReadonlyMap<string, SpritePayload>;
  tilemaps?: ReadonlyMap<string, TilemapPayload>;
  /** The project's Pixels per Unit, which Tilemaps draw with. */
  pixelsPerUnit?: number;
}
type Triple = readonly [number, number, number];
type Box = { min: Triple; max: Triple };

const around = (x: number, y: number, z: number): Box => ({ min: [-x / 2, -y / 2, -z / 2], max: [x / 2, y / 2, z / 2] });
const cornersOf = ({ min, max }: Box): Vector3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((corner) =>
  new Vector3((corner & 1 ? max : min)[0], (corner & 2 ? max : min)[1], (corner & 4 ? max : min)[2]));

/** The points that span what a component takes up, in its own space; null for one that takes up none, or no end (a sky, an ocean). */
function contentPoints(component: SerializedComponent, physicsWorld: "3d" | "2d", sizes: SceneContentSizes): Vector3[] | null {
  const { classId, properties } = component;
  const guid = typeof properties.assetGuid === "string" ? properties.assetGuid : "";
  switch (classId) {
    case "MeshComponent": {
      if (guid) { const model = sizes.models?.get(guid); return model ? cornersOf(model) : null; }
      const { size, cylinderDiameter, groundSize } = PRIMITIVE_MESH_DIMENSIONS;
      switch (properties.meshKind) {
        case "cylinder": return cornersOf(around(cylinderDiameter, size, cylinderDiameter));
        case "plane": return cornersOf(around(size, size, 0));
        case "ground": return cornersOf(around(groundSize, 0, groundSize));
        default: return cornersOf(around(size, size, size));
      }
    }
    case "ColliderComponent": {
      const { shape } = parseColliderProperties(properties, physicsWorld, { validation: "authoring" });
      return shape.kind === "sprite" ? null : colliderShapePoints(shape);
    }
    case "BlockingVolumeComponent": return cornersOf(around(VOLUME_UNIT_SIZE, VOLUME_UNIT_SIZE, VOLUME_UNIT_SIZE));
    case "LandscapeComponent": {
      const { width, depth, heights } = parseLandscapeProperties(properties);
      let low = 0, high = 0;
      for (const height of heights) { low = Math.min(low, height); high = Math.max(high, height); }
      return cornersOf({ min: [-width / 2, low, -depth / 2], max: [width / 2, high, depth / 2] });
    }
    case "FogVolumeComponent": return cornersOf(around(...parseFogVolumeProperties(properties).size));
    case "WaterRemovalVolumeComponent": { const { width, height, length } = normalizeWaterRemoval(properties); return cornersOf(around(width, height, length)); }
    case PORTAL_CLASS_ID: { const { width, height } = parsePortalProperties(properties); return cornersOf(around(width, height, 0)); }
    case MIRROR_CLASS_ID: { const { width, height } = parseMirrorProperties(properties); return cornersOf(around(width, height, 0)); }
    case "SpriteComponent": {
      const sprite = sizes.sprites?.get(guid);
      if (!sprite) return null;
      const { width, height } = spriteWorldSize(sprite), { x, y } = sprite.pivot;
      return cornersOf({ min: [-x * width, (y - 1) * height, 0], max: [(1 - x) * width, y * height, 0] }); // Its Pivot counts from the top left.
    }
    case "TilemapComponent": {
      const map = sizes.tilemaps?.get(guid), painted = map && tilemapPaintedExtent(map);
      if (!map || !painted) return null;
      const pivot = tilemapPivot(map), ppu = resolvePixelsPerUnit(sizes.pixelsPerUnit);
      const x = (cell: number) => (cell - pivot.x) * map.tileWidth / ppu, y = (cell: number) => (cell - pivot.y) * map.tileHeight / ppu;
      return cornersOf({ min: [x(painted.minX), y(painted.minY), 0], max: [x(painted.maxX + 1), y(painted.maxY + 1), 0] });
    }
  }
  const water = isWaterBodyClass(classId) ? waterKindForClass(classId) : null;
  if (!water || water === "ocean" || water === "global") return null;
  const { width, length, depth, points, widthScales } = normalizeWaterBody(properties, water);
  if (water !== "river") return cornersOf({ min: [-width / 2, -depth, -length / 2], max: [width / 2, 0, length / 2] });
  return points.flatMap(([x, y, z], index) => {
    const reach = width * widthScales[index]! / 2;
    return cornersOf({ min: [x - reach, y - depth, z - reach], max: [x + reach, y, z + reach] });
  });
}

/**
 * The box around what a Scene's actors show and collide with, in the Scene's own space: what a Scene Streaming actor
 * needs for its bounds. Null when nothing in it has a size. Skies, open water, lights and what only scripts make are no
 * part of it, and a Model that is not in `sizes` is left out.
 */
export function sceneContentBounds(scene: Pick<SerializedScene, "actors" | "settings">, sizes: SceneContentSizes = {}): { center: [number, number, number]; size: [number, number, number] } | null {
  const world = authoredActorMatrices(scene.actors);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const actor of scene.actors) {
    for (const component of actor.components) {
      const points = contentPoints(component, scene.settings.physicsWorld, sizes);
      if (!points) continue;
      const matrix = authoredTransformMatrix(authoredComponentActorTransform(actor, component)).multiply(world(actor));
      for (const point of points) {
        const at = Vector3.TransformCoordinates(point, matrix).asArray();
        for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis]!, at[axis]!); max[axis] = Math.max(max[axis]!, at[axis]!); }
      }
    }
  }
  if (![...min, ...max].every(Number.isFinite)) return null;
  // To a hundredth of a centimetre: rounding of the matrices is no size.
  const tidy = (value: number) => Math.round(value * 100) / 100 + 0;
  return {
    center: [0, 1, 2].map((axis) => tidy((min[axis]! + max[axis]!) / 2)) as [number, number, number],
    size: [0, 1, 2].map((axis) => tidy(max[axis]! - min[axis]!)) as [number, number, number],
  };
}
