import type { SpritePayload, TilemapPayload, TilesetPayload } from "@haptic/assets";
import type { CollisionTriangleMesh, SerializedScene } from "@haptic/core";
import { createNavigationBackend, initNavigation } from "@haptic/navigation";
import { ClassRegistry, createActorFromSerialized, World } from "@haptic/object-model";
import { createSoftwarePhysicsBackend } from "@haptic/physics";
import { carriedByNavAgent } from "../nav-agent-owners";
import { GroundModels, NavigationGround, type NavigationGroundHost } from "../navigation-ground";
import { dynamicNavMeshOf } from "../runtime-navigation-scene";

/** A Scene whose NavMesh is Dynamic, with what the editor has of the assets that its ground is made of. */
export interface NavigationPreviewInput {
  scene: SerializedScene;
  /** What 2D Colliders and Tilemaps are made from. */
  tilemaps: ReadonlyMap<string, TilemapPayload>;
  tilesets: ReadonlyMap<string, TilesetPayload>;
  sprites: ReadonlyMap<string, SpritePayload>;
  pixelsPerUnit: number;
}

/** Tiles built before `pause` is asked. */
const TILES_A_TURN = 16;

/**
 * The navmesh a game builds of `scene` before anything in it moves, as a bake's bytes: the Scene's actors in a World in
 * which nothing runs, and the game's own code on them (`NavigationGround`), so that Show Navmesh is the game's ground.
 * `model` gives a Model's triangles as the game reads them, null where it cannot. `pause` is awaited now and then;
 * once it answers false the work ends with null.
 */
export async function buildNavigationPreview(
  { scene, tilemaps, tilesets, sprites, pixelsPerUnit }: NavigationPreviewInput,
  model: (assetGuid: string) => Promise<CollisionTriangleMesh | null>,
  pause: () => Promise<boolean> = async () => true,
): Promise<Uint8Array | null> {
  const properties = dynamicNavMeshOf(scene);
  if (!properties) return null;
  await initNavigation();
  const world = new World({ seed: 0, dt: 1 / 60, classRegistry: new ClassRegistry() });
  for (const row of scene.actors) {
    // No script runs here: a Class of the project gives its actor nothing that its row does not hold.
    const actor = createActorFromSerialized(world, { ...row, classId: "Actor", variables: {} });
    if (actor) world.spawnActorNow(actor);
  }
  const models: GroundModels = new GroundModels((assetGuid) => {
    // The ground takes the arrays over.
    void model(assetGuid).catch(() => null).then((mesh) => { models.receive(assetGuid, mesh && { positions: mesh.positions.slice(), indices: mesh.indices.slice() }); });
  }, () => {});
  const backend = createNavigationBackend();
  let solidShapes2D: NavigationGroundHost["solidShapes2D"] = () => [];
  if (properties.plane === "xy") {
    const { PhysicsWorldSync } = await import("../physics-sync");
    const physics = new PhysicsWorldSync(createSoftwarePhysicsBackend("2d"));
    physics.setTileContent({ tilemaps, tilesets, pixelsPerUnit });
    physics.setSpriteContent({ sprites, spriteAnimations: new Map(), pixelsPerUnit });
    solidShapes2D = (actor, component) => physics.solidShapes2D(actor, component);
  }
  const ground = new NavigationGround(backend, properties, models, {
    world: () => world, ready: () => true, streamOf: () => null, gameTimeSeconds: () => 0, warn: () => {}, solidShapes2D,
    carriedByAgent: (actor) => carriedByNavAgent(actor, (guid) => world.findActor(guid)),
  });
  try {
    await models.load(scene);
    if (!await pause()) return null;
    for (const actors = ground.collect(); !actors.next().done;);
    while (ground.mesh.build(TILES_A_TURN) > 0) if (!await pause()) return null;
    return ground.mesh.bytes();
  } finally {
    ground.dispose();
    backend.dispose();
  }
}
