import { createDefaultScene, createSceneStreamingActor, lookAtRotation, type SerializedActor } from "@haptic/core";
import { actor, comp, instanceComponents, meshComp, SCENE_SAVE_ORDER, tfm, type FeatureTestContext, type Vec3 } from "./context";
import { classGraph, gChain, gExec, gNode, gWire, printString } from "./graph";
import { m, metrePoint } from "./layout";

/**
 * `FT_Navigation`: a Dynamic NavMesh, which nobody baked. A wall with a shut gate parts a small level, and a room beyond
 * it streams in. The gate goes once the mesh is built; the scout then walks through the gap into the room, over ground
 * of two Scenes. The baked types are in the main scene's arena and in FT_2D.
 */
const FOLDER = "AI";
const SCENE = "FT_Navigation";
const ROOM = "FT_NavigationRoom";
/** Box primitives are 1.5 m; positions and sizes here are in metres. */
const UNIT = 1.5;
const START: Vec3 = [-3, 0, 0];
const BEHIND_GATE: Vec3 = [3, 0, 0];
const IN_ROOM: Vec3 = [7.5, 0, 0];
const GATE = { width: 3, height: 2 };

const vector = (at: Vec3) => {
  const [x, y, z] = metrePoint(at);
  return { x, y, z };
};

function block(id: string, name: string, centre: Vec3, size: Vec3, materialGuid: string | null = null): SerializedActor {
  return actor(id, name, tfm(centre, { scale: [size[0] / UNIT, size[1] / UNIT, size[2] / UNIT] }), [
    meshComp(`${id}-mesh`, "box", { collision: "simple", materialGuid }),
  ]);
}

/** `FT_NavGate`: asserts that no way leads past it once the mesh is built, and goes. */
async function saveGate(ctx: FeatureTestContext, materialGuid: string | null) {
  const components = [meshComp("prefab-mesh", "box", { collision: "simple", materialGuid })];
  const { classId } = await ctx.saveClass({ folder: FOLDER, name: "FT_NavGate", parentClass: "Actor", graph: classGraph({
    components,
    nodes: [
      gNode("built", "flow.event.navigationGenerationFinished", 0, 0),
      gNode("way", "navigation.isPathValid", 280, 0, { "default:from": vector(START), "default:to": vector(BEHIND_GATE) }),
      gNode("check-shut", "debug.assertEqual", 560, 0, { "default:expected": false, "default:message": "A way leads past the shut gate" }),
      printString("open", 840, 0, "FT_NavGate was shut and opens"),
      gNode("leave", "actor.destroy", 1120, 0, { implicitSelf: true }),
    ],
    edges: [...gChain("built", "way", "check-shut", "open", "leave"), gWire("way", "valid", "check-shut", "actual")],
  }) });
  return { classId, components };
}

/**
 * `FT_NavScout`: each time the mesh was built it asks for a way into the room, and walks it once there is one: that
 * takes the open gate and the streamed room, whichever comes last.
 */
async function saveScout(ctx: FeatureTestContext, materialGuid: string | null) {
  const components = [
    { ...meshComp("prefab-body", "cylinder", { materialGuid }), transform: tfm([0, 0.75, 0], { scale: [0.6, 1, 0.6] }) },
    comp("prefab-agent", "NavAgentComponent", { radius: m(0.45), height: m(1.6), maxSpeed: m(8), maxAcceleration: m(40) }),
  ];
  const route = { "default:from": vector(START), "default:to": vector(IN_ROOM) };
  const { classId } = await ctx.saveClass({ folder: FOLDER, name: "FT_NavScout", parentClass: "Actor", graph: classGraph({
    components,
    nodes: [
      gNode("built", "flow.event.navigationGenerationFinished", 0, 0),
      gNode("way", "navigation.isPathValid", 280, 0, route),
      gNode("joined", "flow.branch", 560, 0),
      gNode("once", "flow.doOnce", 800, 0),
      gNode("building", "navigation.isNavigationBeingBuilt", 800, 260),
      gNode("check-built", "debug.assertEqual", 1060, 0, { "default:expected": false, "default:message": "The NavMesh is still being built after its event" }),
      gNode("path", "navigation.findPathTo", 1320, 0, route),
      gNode("corners", "array.length", 1320, 260),
      gNode("enough", "math.greaterEqual", 1580, 260, { "default:b": 2 }),
      gNode("check-path", "debug.assert", 1580, 0, { "default:message": "Find Path to found no way into the streamed room" }),
      gNode("walk", "navigation.moveTo", 1840, 0, { implicitSelf: true, "default:destination": vector(IN_ROOM) }),
      gNode("check-walk", "debug.assertEqual", 2120, 0, { "default:expected": "Success", "default:message": "The scout did not reach the streamed room" }),
      printString("arrived", 2380, 0, "FT_NavScout walked through the open gate into the streamed room"),
    ],
    edges: [
      ...gChain("built", "way", "joined"),
      gWire("way", "valid", "joined", "condition"),
      gWire("joined", "true", "once", "execIn"),
      gWire("once", "then", "check-built", "execIn"),
      gWire("building", "building", "check-built", "actual"),
      gWire("path", "path", "corners", "array"),
      gWire("corners", "out", "enough", "a"),
      gWire("enough", "out", "check-path", "condition"),
      ...gChain("check-built", "path", "check-path", "walk"),
      gWire("walk", "onFinished", "check-walk", "execIn"),
      gWire("walk", "result", "check-walk", "actual"),
      gExec("check-walk", "arrived"),
    ],
  }) });
  return { classId, components };
}

/** The room that streams in: a floor that meets the level's, and a wall behind it. */
async function saveRoom(ctx: FeatureTestContext, materialGuid: string | null): Promise<string> {
  const scene = createDefaultScene("3d");
  scene.name = ROOM;
  scene.actors = [];
  scene.settings.defaultCameraActorId = null;
  ctx.addActor(block("ft-nav-room-floor", "Room Floor", [2.5, -0.1, 0], [5, 0.2, 6], materialGuid), { scene });
  ctx.addActor(block("ft-nav-room-wall", "Room Wall", [4.9, 1, 0], [0.2, 2, 6], materialGuid), { scene });
  return (await ctx.addSceneDocument({ kind: "scene", folder: "Scenes", name: ROOM, content: scene, order: SCENE_SAVE_ORDER.subScene })).guid;
}

export async function buildFeatureTestNavigation(ctx: FeatureTestContext): Promise<void> {
  const { surface = null, surfaceInstance = null } = ctx.assets.materials;
  const gate = await saveGate(ctx, surfaceInstance), scout = await saveScout(ctx, surfaceInstance), room = await saveRoom(ctx, surfaceInstance);
  const scene = createDefaultScene("3d");
  scene.name = SCENE;
  scene.actors = scene.actors.filter((entry) => entry.components.length > 0);
  const camera = scene.actors.find((entry) => entry.id === scene.settings.defaultCameraActorId);
  const eye: Vec3 = [2, 9, -12];
  if (camera) camera.transform = tfm(eye, { rotation: lookAtRotation(eye, [2, 0, 0]) });
  const add = (entry: SerializedActor) => ctx.addActor(entry, { scene });
  add(actor("ft-nav-navmesh", "Dynamic NavMesh", tfm([-4, 0, -3]), [comp("ft-nav-navmesh-navmesh", "NavMeshComponent", { type: "dynamic" })]));
  add(block("ft-nav-floor", "Level Floor", [0, -0.1, 0], [10, 0.2, 9], surface));
  const side = (9 - GATE.width) / 2;
  for (const [id, name, z] of [["north", "Wall North", 1], ["south", "Wall South", -1]] as const) {
    add(block(`ft-nav-wall-${id}`, name, [0, GATE.height / 2, z * (GATE.width + side) / 2], [0.5, GATE.height, side], surface));
  }
  add(actor("ft-nav-gate", "Gate", tfm([0, GATE.height / 2, 0], { scale: [0.5 / UNIT, GATE.height / UNIT, GATE.width / UNIT] }), instanceComponents("ft-nav-gate", gate.components), { classId: gate.classId }));
  add(actor("ft-nav-scout", "Scout", tfm(START), instanceComponents("ft-nav-scout", scout.components), { classId: scout.classId }));
  const stream = createSceneStreamingActor("ft-nav-room", room, ROOM, tfm([5, 0, 0]));
  Object.assign(stream.components[0]!.properties, { autoLoad: true, boundsCenter: metrePoint([2.5, 1, 0]), boundsSize: metrePoint([5, 2, 6]), loadDistance: m(40), unloadDistance: m(60) });
  add({ ...stream, name: "Room Stream" });
  await ctx.addSceneDocument({ kind: "scene", folder: "Scenes", name: SCENE, content: scene, order: SCENE_SAVE_ORDER.scene });
}
