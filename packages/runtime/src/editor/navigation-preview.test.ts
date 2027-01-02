import { expect, it } from "vitest";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile, type TilemapPayload } from "@haptic/assets";
import { createActor, createDefaultSceneSettings, serializeLandscapeProperties, parseLandscapeProperties, type CollisionTriangleMesh, type SerializedActor, type SerializedScene } from "@haptic/core";
import { navMeshDebugPrimitives, withNavigation } from "@haptic/navigation";
import { createInProcessRuntime } from "../driver";
import type { NavigationGround } from "../navigation-ground";
import { buildNavigationPreview } from "./navigation-preview";

type Vec = [number, number, number];
const part = (id: string, classId: string, properties: Record<string, unknown> = {}) => ({ id, classId, properties });
const thing = (id: string, position: Vec, components: ReturnType<typeof part>[], scale: Vec = [1, 1, 1], extra: Partial<SerializedActor> = {}) =>
  createActor(id, id, { transform: { position, rotation: [0, Math.sin(0.2), 0, Math.cos(0.2)], scale }, components, ...extra });
const mesh = (id: string, properties: Record<string, unknown>) => part(`${id}-mesh`, "MeshComponent", properties);
const sceneOf = (actors: SerializedActor[], world: "2d" | "3d"): SerializedScene =>
  ({ name: "Level", viewportMode: world, settings: { ...createDefaultSceneSettings(world), physicsWorld: world }, folders: [], actors });

/** A hill of 2,000 triangles, 4 m wide. */
function hill(): CollisionTriangleMesh {
  const side = 32, positions = new Float32Array((side + 1) ** 2 * 3), indices: number[] = [];
  for (let z = 0; z <= side; z++) for (let x = 0; x <= side; x++) positions.set([x * 12.5 - 200, 90 * Math.sin(x / 10) * Math.sin(z / 10), z * 12.5 - 200], (z * (side + 1) + x) * 3);
  for (let z = 0; z < side; z++) for (let x = 0; x < side; x++) { const a = z * (side + 1) + x; indices.push(a, a + side + 1, a + 1, a + 1, a + side + 1, a + side + 2); }
  return { positions, indices: new Uint32Array(indices) };
}

/** Every triangle of a navmesh, whatever order its tiles came in. */
const triangles = (bytes: Uint8Array) => withNavigation(() => navMeshDebugPrimitives(bytes).flatMap(({ type, vertices }) => type === "tris"
  ? Array.from({ length: vertices.length / 3 }, (_, n) => vertices.slice(n * 3, n * 3 + 3).flatMap((vertex) => [vertex[0], vertex[1], vertex[2]].map((value) => value!.toFixed(3))).join(" ")) : []).sort());

/** What the game has of a Scene once all of it is built. */
async function played(scene: SerializedScene, content: Partial<Parameters<typeof createInProcessRuntime>[0]>, models: Record<string, CollisionTriangleMesh | null> = {}): Promise<Uint8Array> {
  const runtime = createInProcessRuntime({ seed: 1, ...content, playScene: scene, onCommand: (command) => {
    if (command.type === "requestModelTriangles") queueMicrotask(() => { const found = models[command.assetGuid]; runtime.receiveModelTriangles(command.assetGuid, found ? { positions: found.positions.slice(), indices: found.indices.slice() } : null); });
  } });
  runtime.start();
  await runtime.realizePlayWorld();
  const { ground } = (runtime as unknown as { navigation: { ground: NavigationGround } }).navigation;
  while (ground.mesh.waiting > 0) runtime.tick();
  const bytes = ground.mesh.bytes();
  runtime.stop();
  return bytes;
}

const none = { tilemaps: new Map(), tilesets: new Map(), sprites: new Map(), pixelsPerUnit: 1 };

it("is the ground the game builds: Landscapes, Models it can read, shapes, Colliders and every blocker", async () => {
  const land = parseLandscapeProperties({ width: 4000, depth: 4000, subdivisions: 32 });
  land.heights.forEach((_, index) => { land.heights[index] = 120 * Math.sin(index / 7); });
  const models = { hill: hill(), draco: null }, box = { shape: { kind: "box", halfExtents: { x: 80, y: 80, z: 80 } } };
  const actors = [
    thing("navmesh", [0, 0, 0], [part("n", "NavMeshComponent", { type: "dynamic" })]),
    thing("land", [0, 0, 0], [part("terrain", "LandscapeComponent", { ...serializeLandscapeProperties(land) })]),
    thing("floor", [3500, 50, 0], [mesh("floor", { meshKind: "ground" })], [3, 1, 3], { classId: "RoomOfTheProject" }),
    thing("hill", [3500, 50, 500], [mesh("hill", { assetGuid: "hill" })], [1, 0.6, 1]),
    thing("draco", [3500, 300, -600], [mesh("draco", { assetGuid: "draco" })]),
    thing("rug", [3200, 90, 0], [mesh("rug", { meshKind: "box", affectsNavigation: "never" })]),
    thing("cart", [3200, 90, -300], [mesh("cart", { meshKind: "box" }), part("body", "RigidBodyComponent", { motionType: "kinematic" })]),
    thing("crate", [4200, 120, 300], [part("box", "ColliderComponent", { ...box, affectsNavigation: "always" })]),
    thing("gate", [3900, 100, 0], [part("gate-b", "NavMeshBlockerComponent", { dynamic: true, kind: "box", area: "unwalkable" })], [3, 3, 3]),
    thing("mud", [2900, 100, 300], [part("mud-b", "NavMeshBlockerComponent", { dynamic: false, kind: "cylinder", area: "cost", cost: 5 })], [3, 3, 3]),
    thing("walker", [3500, 50, 0], [part("walker-n", "NavAgentComponent", {}), part("walker-b", "NavMeshBlockerComponent", { dynamic: true, kind: "box", area: "unwalkable" })], [2, 2, 2]),
    thing("sign", [3000, 60, 600], [part("sign-c", "AClassNobodyKnows", {}), { ...mesh("sign", { meshKind: "box" }), parentId: "sign-c" }] as never),
  ];
  const scene = sceneOf(actors, "3d"), preview = await buildNavigationPreview({ scene, ...none }, async (guid) => models[guid as keyof typeof models]);
  const shown = await triangles(preview!);
  expect(shown.length).toBeGreaterThan(200);
  expect(shown).toEqual(await triangles(await played(scene, {}, models)));
  // Each of these is part of it: without any one the ground is another.
  for (const id of ["land", "floor", "hill", "crate", "gate", "mud"]) {
    const less = await buildNavigationPreview({ scene: sceneOf(actors.filter((actor) => actor.id !== id), "3d"), ...none }, async (guid) => models[guid as keyof typeof models]);
    expect(await triangles(less!), id).not.toEqual(shown);
  }
}, 60_000);

it("is the ground the game builds of a 2D Scene, around its Tilemaps and Colliders", async () => {
  let map: TilemapPayload = { ...createDefaultTilemapPayload(), tilesets: [{ guid: "tiles", firstGid: 1, tileCount: 1 }], tileWidth: 100, tileHeight: 100, unbounded: true, pivot: { x: 0, y: 0 } };
  for (let y = -6; y < 9; y++) map = setTile(map, "layer-1", 0, y, 1);
  const tiles = normalizeTilesetPayload({ tileWidth: 100, tileHeight: 100, tiles: [{ id: 1, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }] });
  const scene = sceneOf([
    createActor("navmesh", "navmesh", { components: [part("n", "NavMeshComponent", { type: "dynamic", plane: "xy" })] }),
    createActor("map", "map", { components: [part("tilemap", "TilemapComponent", { assetGuid: "map" })] }),
    createActor("rock", "rock", { transform: { position: [600, 200, 0], rotation: [0, 0, 0.3, 0.954], scale: [1, 2, 1] }, components: [part("box", "ColliderComponent", { shape: { kind: "box2d", halfExtents: { x: 90, y: 60 } } })] }),
  ], "2d");
  const preview = await buildNavigationPreview({ scene, ...none, tilemaps: new Map([["map", map]]), tilesets: new Map([["tiles", tiles]]) }, async () => null);
  const shown = await triangles(preview!);
  expect(shown.length).toBeGreaterThan(20);
  expect(shown).toEqual(await triangles(await played(scene, { pixelsPerUnit: 1, tilemaps: { map }, tilesets: { tiles } })));
}, 60_000);

it("ends when something newer is wanted, and has nothing to show of a Scene whose NavMesh is baked", async () => {
  const floor = thing("floor", [0, 0, 0], [mesh("floor", { meshKind: "ground" })], [30, 1, 30]);
  const scene = (type: string) => sceneOf([thing("navmesh", [0, 0, 0], [part("n", "NavMeshComponent", { type })]), floor], "3d");
  let turns = 0;
  expect(await buildNavigationPreview({ scene: scene("dynamic"), ...none }, async () => null, async () => ++turns < 5)).toBeNull();
  expect(turns).toBe(5);
  expect(await buildNavigationPreview({ scene: scene("static"), ...none }, async () => null)).toBeNull();
});
