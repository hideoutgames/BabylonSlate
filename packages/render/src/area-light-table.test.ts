import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { areaLightLtcTexture, retainAreaLightLookup } from "./area-light-resources";
import { areaLightTable, areaLightTablePending, provideAreaLightTable, requestAreaLightTable, setAreaLightTableBase, whenAreaLightTableSettled } from "./area-light-table";
import { OwnedRectAreaLight } from "./area-rect-light";
import { HapticLightingBlock } from "./haptic-lighting-block";
import { setHostedFileVersion } from "./hosted-file";
import { onSceneReadinessDirty } from "./scene-readiness-signal";
import { areaLightTableFile } from "./test-support/area-light-table-file";

const FILE = areaLightTableFile();
let engine: NullEngine;
/** Each request of the file, answered when the test says so. */
let requests: { url: string; answer(body: Uint8Array | number): void }[];

beforeEach(() => {
  vi.useFakeTimers();
  requests = [];
  vi.stubGlobal("fetch", (url: string) => new Promise<Response>((resolve) => {
    requests.push({ url, answer: (body) => resolve(typeof body === "number" ? new Response(null, { status: body }) : new Response(body.slice())) });
  }));
  provideAreaLightTable(null);
  engine = new NullEngine();
});
afterEach(() => {
  engine.dispose();
  provideAreaLightTable(FILE);
  setAreaLightTableBase("/area-lights/");
  setHostedFileVersion("");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A Scene with a lit mesh; `add` gives it a rectangular light. */
function lit() {
  const scene = new Scene(engine), mesh = new Mesh("mesh", scene), block = new HapticLightingBlock("light");
  // No split-sum table on a NullEngine: only the rectangular lights' is asked for here.
  scene.environmentBRDFTexture = { isReady: () => true, isRGBD: false, dispose() {} } as never;
  scene.onDisposeObservable.addOnce(retainAreaLightLookup(scene));
  return { scene, ready: () => block.isReady(mesh), add: () => new OwnedRectAreaLight("panel", Vector3.Zero(), 1, 1, scene) };
}
const pixels = (texture: RawTexture | null) => new Uint16Array((texture!.getInternalTexture()!._bufferView as Uint16Array).slice());

it("asks for the file when a Scene first holds a rectangular light, once, and never for a Scene without one", () => {
  setAreaLightTableBase("https://game.example/area-lights");
  setHostedFileVersion("b1");
  const plain = lit();
  expect(plain.ready()).toBe(true);
  expect(requests).toEqual([]);
  const first = lit();
  first.add();
  first.add();
  lit().add();
  expect(requests.map(({ url }) => url)).toEqual(["https://game.example/area-lights/areaLightsLTC.bin?v=b1"]);
  // A Scene without one draws on meanwhile.
  expect([first.ready(), plain.ready()]).toEqual([false, true]);
});

it("holds the Scene's frames until the tables are there, and fills the textures its programs already bind", async () => {
  const { scene, ready, add } = lit();
  add();
  const texture = areaLightLtcTexture(scene), marks = vi.fn();
  onSceneReadinessDirty(scene, marks);
  expect(pixels(texture).some(Boolean)).toBe(false);
  requests[0]!.answer(FILE);
  await whenAreaLightTableSettled();
  expect(ready()).toBe(true);
  expect(marks).toHaveBeenCalled();
  expect(areaLightLtcTexture(scene)).toBe(texture);
  const filled = pixels(texture);
  // Both tables, as one that was there from the start holds them.
  const other = new NullEngine();
  try {
    const whole = new Scene(other);
    retainAreaLightLookup(whole);
    expect(filled).toEqual(pixels(areaLightLtcTexture(whole)));
    expect(filled.some(Boolean)).toBe(true);
  } finally { other.dispose(); }
});

it("waits no longer than it says, and lights with a table that comes late", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { ready, add } = lit();
  add();
  await vi.advanceTimersByTimeAsync(7_900);
  expect(ready()).toBe(false);
  await vi.advanceTimersByTimeAsync(200);
  expect(ready()).toBe(true);
  expect(areaLightTable()).toBeNull();
  expect(error).toHaveBeenCalledTimes(1);
  requests[0]!.answer(FILE);
  await vi.advanceTimersByTimeAsync(0);
  expect(areaLightTable()).not.toBeNull();
});

it("asks again after a failure, then says so, lets the Scene draw, and asks for the next rectangular light", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const { ready, add } = lit();
  add();
  requests[0]!.answer(503);
  await vi.advanceTimersByTimeAsync(1_000);
  requests[1]!.answer(FILE.subarray(0, 100));
  await vi.advanceTimersByTimeAsync(5_000);
  requests[2]!.answer(404);
  await vi.advanceTimersByTimeAsync(0);
  expect(error.mock.calls.flat()).toEqual([expect.stringContaining("HTTP 404")]);
  expect([areaLightTablePending(), ready()]).toEqual([false, true]);
  // The message names the file, for whoever serves the game.
  expect(error.mock.calls.flat()).toEqual([expect.stringContaining("/area-lights/areaLightsLTC.bin")]);
  requestAreaLightTable();
  expect(requests).toHaveLength(4);
});

/** A lit Scene whose rectangular light's table has failed for good once. */
async function failedOnce() {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const view = lit();
  view.add();
  for (const wait of [1_000, 5_000, 0]) {
    requests.at(-1)!.answer(404);
    await vi.advanceTimersByTimeAsync(wait);
  }
  expect([requests.length, view.ready()]).toEqual([3, true]);
  /** Frames of 100 ms, and how many of them the Scene draws. */
  const draw = async (frames: number) => {
    let drawn = 0;
    for (let frame = 0; frame < frames; frame++) {
      if (view.ready()) drawn++;
      await vi.advanceTimersByTimeAsync(100);
    }
    return drawn;
  };
  return { ...view, draw, error };
}

it("draws every frame while the file is asked for again after a failure, in this Scene and the next, and reports the failure once", async () => {
  const { add, draw, error } = await failedOnce();
  add();
  expect(requests).toHaveLength(4);
  const next = lit();
  next.add();
  expect(next.ready()).toBe(true);
  expect(await draw(20)).toBe(20);
  requests[3]!.answer(404);
  expect(await draw(20)).toBe(20);
  requests[4]!.answer(404);
  expect(await draw(60)).toBe(60);
  requests[5]!.answer(404);
  expect(await draw(20)).toBe(20);
  expect([requests.length, error.mock.calls.length]).toEqual([6, 1]);
  add();
  expect([requests.length, await draw(5)]).toEqual([7, 5]);
});

it("lights with the table a later request brings, without having held a frame", async () => {
  const { scene, add, draw } = await failedOnce();
  add();
  const texture = areaLightLtcTexture(scene);
  expect(pixels(texture).some(Boolean)).toBe(false);
  expect(await draw(10)).toBe(10);
  requests[3]!.answer(FILE);
  expect(await draw(10)).toBe(10);
  expect(areaLightTable()).not.toBeNull();
  expect(areaLightLtcTexture(scene)).toBe(texture);
  expect(pixels(texture).some(Boolean)).toBe(true);
  add();
  expect(requests).toHaveLength(4);
});
