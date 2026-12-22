import { expect, test, type Page } from "@playwright/test";
import { defaultComponentAuthoringProperties } from "../packages/runtime/src/component-authoring";
import {
  createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, MAIN_SCENE_FILE,
  type PhysicsWorldKind, type SerializedComponent, type SerializedTransform,
} from "../packages/core/src/index";
import { engineScriptApiFor } from "../packages/object-model/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

const SLOPE = Math.PI / 6;
/** Where both runners start, and where the ramp's surface is at height 0. */
const START_X = -1000;
const FLOOR_Y = -1000;
/** Half extents of the floor and the ramp, whose top the runners walk on. */
const HALF = { x: 1500, y: 50, z: 200 };
/** A box Mesh's own size, scaled to the collider's. */
const BOX = 150;

/** A project whose two Runners hold the input to the right: one on a level floor, one on a ramp of 30 degrees above it. */
async function runnersProject(physicsWorld: PhysicsWorldKind): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const versions = createDefaultMigrationRegistry();
  const identity = identitySerializedTransform();
  const setInput = engineScriptApiFor("MovementComponent")!.functions!.find((entry) => entry.name === "Set Movement Input")!;
  const defaults = (classId: string) => defaultComponentAuthoringProperties(classId, physicsWorld, physicsWorld);
  const runner = (id: string, sourceId?: string): SerializedComponent[] => [
    { id: `${id}movement`, classId: "MovementComponent", name: "Movement", properties: defaults("MovementComponent"), parentId: null, transform: identity, ...(sourceId === undefined ? {} : { sourceId: `${sourceId}movement` }) },
    { ...createMeshComponent(`${id}body`, "cylinder"), transform: { ...identity, scale: [0.8, 1.2, 0.8] }, ...(sourceId === undefined ? {} : { sourceId: `${sourceId}body` }) },
  ];
  files.set("assets/Runner.class.hasset", await encodeAssetDocument({
    guid: "5a7e0000-0000-4000-8000-0000000000f1", type: "Class", name: "Runner", version: versions.currentVersion("Class"),
    payload: {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
        { id: "movement", type: "component.getNamed", position: { x: 0, y: 200 }, data: { componentClassId: "MovementComponent", componentName: "Movement", implicitSelf: true } },
        { id: "run", type: "functions.call", position: { x: 400, y: 0 }, data: {
          functionName: setInput.name, classId: "MovementComponent", implicitSelf: false, pins: setInput.pins.map((pin) => ({ ...pin })), runtime: setInput.runtime,
          "default:direction": { x: 1, y: 0, z: 0 },
        } },
      ],
      edges: [
        { id: "begin-run", source: "begin", sourceHandle: "execOut", target: "run", targetHandle: "exec" },
        { id: "target", source: "movement", sourceHandle: "out", target: "run", targetHandle: "target" },
      ],
      members: [],
      components: runner(""),
    },
  }, { parentClass: "Actor" }));

  const block = (id: string, name: string, transform: Partial<SerializedTransform>) => createActor(id, name, {
    transform: { ...identity, ...transform },
    components: [
      { id: `${id}-body`, classId: "RigidBodyComponent", properties: { ...defaults("RigidBodyComponent"), motionType: "static" }, parentId: null, transform: identity },
      { id: `${id}-collider`, classId: "ColliderComponent", properties: { ...defaults("ColliderComponent"), shape: { kind: "box", halfExtents: HALF } }, parentId: null, transform: identity },
      { ...createMeshComponent(`${id}-mesh`, "box"), transform: { ...identity, scale: [HALF.x * 2 / BOX, HALF.y * 2 / BOX, HALF.z * 2 / BOX] } },
    ],
  });
  const scene = createDefaultScene();
  scene.settings.physicsWorld = physicsWorld;
  // Up the ramp from its height 0 at the start, then half the box down from the surface.
  const middle = { x: 1000, y: 1000 * Math.tan(SLOPE) };
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    block("floor", "Floor", { position: [0, FLOOR_Y - HALF.y, 0] }),
    block("ramp", "Ramp", {
      position: [START_X + middle.x + Math.sin(SLOPE) * HALF.y, middle.y - Math.cos(SLOPE) * HALF.y, 0],
      rotation: [0, 0, Math.sin(SLOPE / 2), Math.cos(SLOPE / 2)],
    }),
    createActor("level", "Level Runner", { classId: "Runner", transform: { ...identity, position: [START_X, FLOOR_Y + 92, 0] }, components: runner("level-", "") }),
    createActor("uphill", "Uphill Runner", { classId: "Runner", transform: { ...identity, position: [START_X, 98, 0] }, components: runner("uphill-", "") }),
  ];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: versions.currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }));
  return files;
}

type PlayHost = { __hapticPlayTest: { actorPositions(): readonly { slotId: number; x: number; y: number; z: number }[] } };

const positions = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as PlayHost).__hapticPlayTest.actorPositions().map(({ slotId, x, y }) => ({ slotId, x, y })));

for (const physicsWorld of ["3d", "2d"] as const) {
  test(`a character runs up a ramp as fast as on level ground in a ${physicsWorld.toUpperCase()} Physics World`, async ({ page }) => {
    test.setTimeout(150_000);
    await openMinimalTestProject(page, await runnersProject(physicsWorld));
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    // One published frame holds both runners, the only actors that move: the level one below the other.
    const before = new Map((await positions(page)).map((actor) => [actor.slotId, actor]));
    let runners: Awaited<ReturnType<typeof positions>> = [];
    await expect.poll(async () => {
      runners = (await positions(page)).filter(({ slotId, x }) => Math.abs(x - (before.get(slotId)?.x ?? x)) > 1).sort((a, b) => a.y - b.y);
      return runners.length === 2 && runners[0]!.x > START_X + 1000;
    }, { timeout: 30_000, intervals: [50] }).toBe(true);
    const [level, uphill] = runners as [typeof runners[number], typeof runners[number]];
    expect(Math.abs(uphill.x - level.x)).toBeLessThan(10);
    // A capsule of radius 40 and height 180 on the slope: its middle is this far above the surface below it.
    const above = 40 / Math.cos(SLOPE) + 50;
    expect(Math.abs(uphill.y - above - (uphill.x - START_X) * Math.tan(SLOPE))).toBeLessThan(5);
  });
}
