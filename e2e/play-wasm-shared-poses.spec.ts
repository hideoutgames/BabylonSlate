import { expect, test, type Page } from "@playwright/test";
import { createActor, createDefaultScene, createMeshComponent, identitySerializedTransform, MAIN_SCENE_FILE } from "../packages/core/src/index";
import { encodeAssetDocument } from "../packages/assets/src/asset-document";
import { createDefaultMigrationRegistry } from "../packages/assets/src/migration";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { defaultComponentAuthoringProperties } from "../packages/runtime/src/component-authoring";
import { openMinimalTestProject } from "./minimal-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded } from "./play";
import { withholdSharedArrayBuffer } from "./snapshot-transport";
import { SOFTWARE_GL_ARGS } from "./software-gl";

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1" || process.env.CI)
  test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

const START_Y = 5000;
/** More Actors than the first layout holds, so Play also moves to a second one. */
const STILL_ACTORS = 300;
const FALLING = ["left", "middle", "right"];
/** Where each falls: far from every other Actor, the camera included. */
const FALLING_X = [10_000, 11_000, 12_000];

async function fallingProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const identity = identitySerializedTransform();
  const defaults = (classId: string) => defaultComponentAuthoringProperties(classId, "3d", "3d");
  const scene = createDefaultScene();
  scene.settings.physicsWorld = "3d";
  scene.actors = [
    ...scene.actors.filter((actor) => actor.id === scene.settings.defaultCameraActorId),
    ...Array.from({ length: STILL_ACTORS }, (_, index) => createActor(`still-${index}`, `Still ${index}`)),
    ...FALLING.map((id, index) => createActor(id, id, {
      transform: { ...identity, position: [FALLING_X[index]!, START_Y, 0] },
      components: [
        { id: `${id}-body`, classId: "RigidBodyComponent", properties: { ...defaults("RigidBodyComponent"), motionType: "dynamic" }, parentId: null, transform: identity },
        { id: `${id}-collider`, classId: "ColliderComponent", properties: { ...defaults("ColliderComponent"), shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } } }, parentId: null, transform: identity },
        createMeshComponent(`${id}-mesh`, "box"),
      ],
    })),
  ];
  files.set(MAIN_SCENE_FILE, await encodeAssetDocument({
    guid: "00000000-0000-4000-8000-000000000001", type: "Scene", name: "Main", version: createDefaultMigrationRegistry().currentVersion("Scene"),
    payload: scene as unknown as Record<string, unknown>,
  }));
  return files;
}

type Layout = { capacity: number; buffers: Array<{ kind: string; bytes: number }> };
type Host = {
  __hapticPlayTest: { actorPositions(): readonly { slotId: number; x: number; y: number; z: number }[] };
  __layouts: Layout[]; __poseMessages: number;
};

const falling = (page: Page) => page.evaluate((columns) => (globalThis as unknown as Host).__hapticPlayTest.actorPositions()
  .map(({ x, y }) => ({ x: Math.round(x), y })).filter(({ x }) => columns.includes(x)).sort((a, b) => a.x - b.x), FALLING_X);

test("an isolated page without the SharedArrayBuffer constructor, as the iOS app's is, plays on poses in shared WebAssembly memory", async ({ page }) => {
  // The breaks: a reader or writer that takes a view to cover its whole buffer, which here is longer than the snapshot;
  // a check that asks for the constructor, which sends Play back to transferred poses.
  test.setTimeout(180_000);
  await withholdSharedArrayBuffer(page);
  await page.addInitScript(() => {
    const host = globalThis as unknown as Host;
    host.__layouts = [];
    host.__poseMessages = 0;
    const Native = globalThis.Worker;
    type Message = { channel?: string; payload?: { type?: string; capacity: number; shared?: Record<string, ArrayBufferLike> } } | null;
    globalThis.Worker = class extends Native {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event: MessageEvent<Message>) => {
          if (event.data?.channel === "snapshot") host.__poseMessages += 1;
          const command = event.data?.channel === "command" ? event.data.payload : undefined;
          if (command?.type === "snapshotLayout") host.__layouts.push({ capacity: command.capacity,
            buffers: Object.values(command.shared ?? {}).map((buffer) => ({ kind: Object.prototype.toString.call(buffer), bytes: buffer.byteLength })) });
        });
      }
    };
  });
  await openMinimalTestProject(page, await fallingProject());
  expect(await page.evaluate(() => [crossOriginIsolated, typeof SharedArrayBuffer])).toEqual([true, "undefined"]);
  await clickPlayAndWaitForOverlay(page);
  await waitForPlayLoaded(page);

  await expect.poll(async () => (await falling(page)).length, { timeout: 30_000 }).toBe(FALLING.length);
  const before = await falling(page);
  await expect.poll(async () => (await falling(page)).every(({ y }, index) => y < before[index]!.y - 100), { timeout: 30_000, intervals: [50] }).toBe(true);
  // Three bodies let go at one height fall as one: a torn or shifted row would part them.
  const now = await falling(page);
  expect(now.map(({ x }) => x)).toEqual(FALLING_X);
  for (const { y } of now) expect(y).toBeCloseTo(now[0]!.y, 1);

  const { layouts, poseMessages } = await page.evaluate(() => {
    const host = globalThis as unknown as Host;
    return { layouts: host.__layouts, poseMessages: host.__poseMessages };
  });
  expect(layouts.length).toBeGreaterThan(1);
  expect(layouts.at(-1)!.capacity).toBeGreaterThan(STILL_ACTORS);
  for (const { buffers } of layouts) {
    expect(buffers.map(({ kind }) => kind)).toEqual(Array(3).fill("[object SharedArrayBuffer]"));
    expect(buffers.every(({ bytes }) => bytes % 65_536 === 0)).toBe(true);
  }
  expect(poseMessages).toBe(0);
});
