import { afterEach, expect, it, vi } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { createActor, createDefaultScene, FOLIAGE_FLOATS_PER_INSTANCE, packFoliageTransforms, parseFoliageProperties, parseLandscapeProperties, serializeFoliageProperties, serializeLandscapeProperties, UNITS_PER_METRE, type SerializedScene, type SerializedTransform } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { EditorSceneSync } from "./editor-scene-sync";
import { attachSceneBrushInput, type SceneBrushState } from "./scene-brush-input";
import type { EngineHandle } from "./create-engine";
import { RenderScheduler } from "./render-scheduler";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { installAssetBytes } from "@haptic/assets";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { isShadowDistanceCulled } from "./shadow-caster-list";
import { geometryRevision, unwatchGeometry, watchGeometry } from "./geometry-revision";

class Canvas extends EventTarget {
  captures = new Set<number>();
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
  setPointerCapture(id: number) { this.captures.add(id); }
  hasPointerCapture(id: number) { return this.captures.has(id); }
  releasePointerCapture(id: number) { this.captures.delete(id); }
  private readonly pressed = new Set<number>();
  pointer(type: string, x: number, y: number, pointerType = "mouse", pointerId = 1) {
    if (type === "pointerdown") this.pressed.add(pointerId); else if (type !== "pointermove") this.pressed.delete(pointerId);
    this.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { clientX: x, clientY: y, pointerType, pointerId, button: 0, buttons: this.pressed.has(pointerId) ? 1 : 0, isPrimary: pointerId === 1 }));
  }
}
/** World units per metre: pointer positions, brushes and placements are written in metres. */
const M = UNITS_PER_METRE;
const dispose: Array<() => void> = [];
afterEach(() => { while (dispose.length) dispose.pop()!(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function fixture(mode: "landscape" | "foliage" = "landscape", options: { transform?: SerializedTransform; strength?: number; heights?: Float32Array; subdivisions?: number; lag?: boolean } = {}) {
  const { scene, engine } = createTestEngine();
  const camera = new ArcRotateCamera("camera", -Math.PI / 2, Math.PI / 4, 35 * M, Vector3.Zero(), scene);
  scene.activeCamera = camera;
  const sync = new EditorSceneSync(scene);
  const size = options.subdivisions ?? 32;
  const initialProps = serializeLandscapeProperties(parseLandscapeProperties({ width: size * M, depth: size * M, subdivisions: size, heights: options.heights?.map((height) => height * M) }));
  const initial: SerializedScene = { ...createDefaultScene(), actors: [createActor("land", "Land", { ...(options.transform ? { transform: options.transform } : {}), components: [{ id: "surface", classId: "LandscapeComponent", properties: { ...initialProps } }] })] };
  sync.apply(initial); scene.render();
  const canvas = new Canvas(); const windowTarget = new EventTarget(); vi.stubGlobal("window", windowTarget); vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  const state: SceneBrushState = {
    scene: initial, mode, enabled: true, landscapeSelection: "land/surface", landscapeTool: "raise",
    landscapeBrush: { tool: "raise", radius: 4 * M, strength: options.strength ?? 1, falloff: 0.5, height: 0, layer: 0 },
    foliageTool: "paint", foliageBrush: { radius: 3 * M, density: 1 / (M * M), spacing: 0.5 * M, maxSlope: 60, alignToNormal: true, randomYaw: true },
    group: { id: "trees", name: "Trees", models: ["oak", "pine"].map((modelGuid) => ({ modelGuid, materialGuid: null, weight: 1, minScale: 1, maxScale: 1, cullDistance: 120 * M, fadeRange: 15 * M, shadowDistance: 45 * M })) },
  };
  const committed: SerializedScene[] = [];
  // Time stands still unless a test moves it, so no pause of the machine cuts a stroke's planting short.
  vi.spyOn(performance, "now").mockReturnValue(0);
  const turns: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (turn: FrameRequestCallback) => turns.push(turn));
  vi.stubGlobal("cancelAnimationFrame", () => { turns.length = 0; });
  /** Runs the next frame a wide stroke still plants in, if there is one. */
  const frame = () => { const turn = turns.shift(); turn?.(0); return turn !== undefined; };
  /** Runs all of them; returns how many there were. */
  const frames = () => { let ran = 0; while (frame()) ran++; return ran; };
  let seed = 1;
  const detach = attachSceneBrushInput({ scene, editor: { sync }, scheduler: new RenderScheduler() } as unknown as EngineHandle, canvas as unknown as HTMLCanvasElement, {
    getState: () => state,
    commit: async (next) => { committed.push(next); state.scene = next; if (!options.lag) sync.apply(next); return true; },
    random: () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 0x100000000),
  });
  dispose.push(() => { detach(); sync.dispose(); scene.dispose(); engine.dispose(); });
  const pointer = (type: string, x = 0, z = 0, pointerType = "mouse", id = 1) => {
    const p = Vector3.Project(new Vector3(x * M, 0, z * M), Matrix.Identity(), scene.getTransformMatrix(), camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()));
    canvas.pointer(type, p.x, p.y, pointerType, id);
  };
  const centerHeight = () => sync.meshForComponent("land", "surface")!.getChildMeshes()[0]!.getVerticesData(VertexBuffer.PositionKind)![(16 * 33 + 16) * 3 + 1];
  return { scene, initial, state, committed, sync, canvas, windowTarget, pointer, frame, frames, detach, centerHeight };
}

it.each(["mouse", "touch", "pen"])("commits one undoable landscape stroke for %s, preserving the document until release", async (pointerType) => {
  const f = fixture();
  f.pointer("pointerdown", 0, 0, pointerType);
  f.pointer("pointermove", 2, 0, pointerType);
  expect(f.state.scene).toBe(f.initial);
  expect(f.centerHeight()).toBeGreaterThan(0);
  f.pointer("pointerup", 2, 0, pointerType);
  await Promise.resolve();
  expect(f.committed).toHaveLength(1);
  expect(typeof f.committed[0]!.actors[0]!.components[0]!.properties.data).toBe("string");
  expect(parseLandscapeProperties(f.committed[0]!.actors[0]!.components[0]!.properties).heights.some((height) => height > 0)).toBe(true);
  f.sync.apply(f.initial);
  expect(f.centerHeight()).toBe(0);
  expect(f.canvas.captures.size).toBe(0);
});

it("updates chunks directly during drag without full scene sync or base64 encoding, and commits the shown terrain once on release", async () => {
  const f = fixture();
  const apply = vi.spyOn(f.sync, "apply");
  f.pointer("pointerdown", -6, 0);
  f.pointer("pointermove", 6, 0); // 12 units at a 0.8 spacing interpolates 15 dabs
  // Zero full EditorSceneSync.apply calls during active drag!
  expect(apply).not.toHaveBeenCalled();
  const shownCenter = f.centerHeight();
  expect(shownCenter).toBeGreaterThan(0);
  f.pointer("pointerup", 6, 0);
  await Promise.resolve();
  expect(f.committed).toHaveLength(1);
  expect(apply).toHaveBeenCalledTimes(1);
  expect(parseLandscapeProperties(f.committed[0]!.actors[0]!.components[0]!.properties).heights[16 * 33 + 16]).toBeCloseTo(shownCenter!, 5);
});

it("re-uploads only the chunks within a sample of a drag's dabs, once per pointer event", () => {
  // 4 x 4 chunks of 32 one-metre cells; chunk edges at local -64, -32, 0, 32 and 64.
  const f = fixture("landscape", { subdivisions: 128 });
  const chunks = f.sync.meshForComponent("land", "surface")!.getChildMeshes() as Mesh[];
  expect(chunks).toHaveLength(16);
  for (const chunk of chunks) watchGeometry(chunk.geometry!);
  const revisions = () => chunks.map((chunk) => geometryRevision(chunk.geometry!)!.revision);
  // Radius 4 dabs from (-16, -16) to (-14, -16) change samples 44..54 x 44..52, inside the chunk over 32..64.
  f.pointer("pointerdown", -16, -16);
  f.pointer("pointermove", -14, -16);
  const changed = chunks.filter((_, index) => revisions()[index]! > 0);
  expect(changed.map((chunk) => chunk.name.split(":").slice(-2).join(":"))).toEqual(["32:32"]);
  const once = revisions();
  // A dab reaching within one sample of a chunk edge also re-uploads the neighbour whose edge normals read it.
  f.pointer("pointermove", -29, -16);
  expect(chunks.filter((_, index) => revisions()[index]! > once[index]!).map((chunk) => chunk.name.split(":").slice(-2).join(":")).sort())
    .toEqual(["0:32", "32:32"]);
  f.pointer("pointerup", -29, -16);
  for (const chunk of chunks) unwatchGeometry(chunk.geometry!);
});

it("shows a footprint ring of the brush radius that follows the surface under the pointer", () => {
  // Flat ground with a 2-unit plateau from x = 1; the ring around (-2, 0) reaches onto it.
  const f = fixture("landscape", { heights: Float32Array.from({ length: 33 * 33 }, (_, i) => i % 33 >= 17 ? 2 : 0) });
  f.pointer("pointermove", -2, 0);
  const positions = f.scene.getMeshByName("sceneBrushPreview")!.getVerticesData(VertexBuffer.PositionKind)!;
  const outer = Array.from({ length: 49 }, (_, i) => ({ x: positions[i * 3]! / M, y: positions[i * 3 + 1]! / M, z: positions[i * 3 + 2]! / M }));
  expect(outer.every(({ x, z }) => Math.abs(Math.hypot(x + 2, z) - 4) < 0.02)).toBe(true);
  const ground = outer.filter(({ x }) => x < -0.5);
  const plateau = outer.filter(({ x }) => x > 1.5);
  expect(ground.length).toBeGreaterThan(20);
  expect(plateau.length).toBeGreaterThan(4);
  expect(ground.every(({ y }) => Math.abs(y - 0.03) < 0.02)).toBe(true);
  expect(plateau.every(({ y }) => Math.abs(y - 2.03) < 0.02)).toBe(true);
});

/** The 33 x 33 vertex grid of the fixture landscape, one local unit apart, under an actor moved to (6, -3) and scaled 2x on X/Z. */
const SCALED: SerializedTransform = { position: [6 * M, 0, -3 * M], rotation: [0, 0, 0, 1], scale: [2, 1, 2] };
const worldOfVertex = (index: number) => ({ x: 6 + 2 * (index % 33 - 16), z: -3 + 2 * (Math.floor(index / 33) - 16) });
const heightsOf = (scene: SerializedScene) => parseLandscapeProperties(scene.actors[0]!.components[0]!.properties).heights;

it("sculpts a moved and scaled landscape under the pointer, with the brush radius in world units", async () => {
  const f = fixture("landscape", { transform: SCALED });
  f.pointer("pointerdown", 10, 0); f.pointer("pointerup", 10, 0);
  await Promise.resolve();
  const raised = Array.from(heightsOf(f.committed[0]!)).flatMap((height, index) => height > 0 ? [index] : []);
  // Radius 4 around the world point (10, 0); no vertex sits near the edge of that disc.
  const inside = Array.from({ length: 33 * 33 }, (_, index) => index).filter((index) => {
    const { x, z } = worldOfVertex(index);
    return Math.hypot(x - 10, z) < 4;
  });
  expect(inside.length).toBeGreaterThan(3);
  expect(raised).toEqual(inside);
});

it("sculpts the whole path of a drag across a moved and scaled landscape", async () => {
  const f = fixture("landscape", { transform: SCALED, strength: 0.01 });
  f.pointer("pointerdown", -2, 2); f.pointer("pointermove", 14, 2); f.pointer("pointerup", 14, 2);
  await Promise.resolve();
  const heights = heightsOf(f.committed[0]!);
  const toPath = (index: number) => { const { x, z } = worldOfVertex(index); return Math.hypot(x - Math.min(14, Math.max(-2, x)), z - 2); };
  const indices = Array.from({ length: heights.length }, (_, index) => index);
  const near = indices.filter((index) => toPath(index) < 3.6);
  const far = indices.filter((index) => toPath(index) > 4.25);
  expect(near.length).toBeGreaterThan(30);
  expect(near.every((index) => heights[index]! > 0)).toBe(true);
  expect(far.every((index) => heights[index] === 0)).toBe(true);
});

it.each(["pointercancel", "second-touch", "escape"])("restores the landscape without a history entry on %s", (reason) => {
  const f = fixture();
  f.pointer("pointerdown", 0, 0, "touch");
  expect(f.centerHeight()).toBeGreaterThan(0);
  if (reason === "second-touch") f.pointer("pointerdown", 1, 0, "touch", 2);
  else if (reason === "escape") f.windowTarget.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  else f.pointer("pointercancel", 0, 0, "touch");
  expect(f.committed).toEqual([]);
  expect(f.centerHeight()).toBe(0);
});

it("strokes with the next finger after one whose release the page never heard, instead of refusing it", async () => {
  const f = fixture();
  f.pointer("pointerdown", 6, 6, "touch", 1);
  f.windowTarget.dispatchEvent(new Event("blur"));
  // The lost finger's own stroke is dropped, as a cancelled one is.
  expect(f.committed).toEqual([]);
  f.pointer("pointerdown", 0, 0, "touch", 2);
  f.pointer("pointermove", 2, 0, "touch", 2);
  f.pointer("pointerup", 2, 0, "touch", 2);
  await Promise.resolve();
  expect(f.committed).toHaveLength(1);
});

it("paints mixed Models as one component per stroke and erases them together with undo", async () => {
  const f = fixture("foliage");
  // Instances are encoded once, on release, and the stroke is one history entry however many dabs it makes.
  const toString = vi.spyOn(Buffer.prototype, "toString");
  const encodes = () => toString.mock.calls.filter(([encoding]) => encoding === "base64").length;
  f.pointer("pointerdown"); f.pointer("pointermove", 1); f.pointer("pointermove", 2); f.pointer("pointermove", 3); f.pointer("pointerup", 3);
  await Promise.resolve();
  expect(encodes()).toBe(1);
  toString.mockRestore();
  expect(f.committed).toHaveLength(1);
  const painted = f.state.scene!;
  expect(painted.actors).toHaveLength(2);
  const components = painted.actors[1]!.components;
  expect(components).toHaveLength(1);
  expect(components[0]!.classId).toBe("FoliageComponent");
  expect((components[0]!.properties.batches as Array<{ modelGuid: string }>).map((batch) => batch.modelGuid).sort()).toEqual(["oak", "pine"]);
  // The stroke is committed as one base64 HPFG chunk holding every instance, not one object per instance.
  expect(typeof components[0]!.properties.data).toBe("string");
  expect(parseFoliageProperties(components[0]!.properties).batches.every((batch) => batch.transforms.length >= FOLIAGE_FLOATS_PER_INSTANCE)).toBe(true);
  await Promise.resolve(); await Promise.resolve();
  f.state.foliageTool = "erase"; f.state.foliageBrush.radius = 10 * M;
  f.pointer("pointerdown"); f.pointer("pointerup");
  await Promise.resolve();
  expect(f.committed).toHaveLength(2);
  expect(f.state.scene!.actors).toHaveLength(1);
  f.state.scene = painted; f.sync.apply(painted);
  expect(f.sync.meshForComponent(painted.actors[1]!.id, components[0]!.id)).not.toBeNull();
});

/** The painted instances' places in metres, every stroke's. */
const plantsOf = (scene: SerializedScene) => scene.actors.flatMap((actor) => actor.components).filter((component) => component.classId === "FoliageComponent")
  .flatMap((component) => parseFoliageProperties(component.properties).batches).flatMap(({ transforms }) => Array.from({ length: transforms.length / FOLIAGE_FLOATS_PER_INSTANCE }, (_, i) =>
    [transforms[i * FOLIAGE_FLOATS_PER_INSTANCE]! / M, transforms[i * FOLIAGE_FLOATS_PER_INSTANCE + 2]! / M] as const));

it.each([[0.5, 32], [1, 64], [2, 128]])("plants a drag's ground at %s instances per square metre, and a second drag over it hardly any more", async (density, expected) => {
  const f = fixture("foliage");
  f.state.foliageBrush.density = density / (M * M);
  const drag = async () => {
    f.pointer("pointerdown", -9, 0);
    for (let x = -8; x <= 9; x += 1) f.pointer("pointermove", x, 0);
    f.pointer("pointerup", 9, 0);
    await Promise.resolve();
    // Of the painted strip, the 16 m by 4 m every part of which the brush passed over whole.
    return plantsOf(f.state.scene!).filter(([x, z]) => Math.abs(x) <= 8 && Math.abs(z) <= 2).length;
  };
  const first = await drag();
  expect(Math.abs(first - expected)).toBeLessThan(expected * 0.25);
  await Promise.resolve(); await Promise.resolve();
  expect(await drag()).toBeLessThan(expected * 1.35);
});

it("plants a click at its Density, keeping Minimum Spacing, and one instance at least", async () => {
  const f = fixture("foliage");
  f.state.foliageBrush.density = 2 / (M * M);
  f.pointer("pointerdown"); f.pointer("pointerup");
  await Promise.resolve();
  // 28.3 square metres.
  const plants = plantsOf(f.state.scene!);
  expect(Math.abs(plants.length - 57)).toBeLessThanOrEqual(2);
  for (const [i, [x, z]] of plants.entries()) for (const [ox, oz] of plants.slice(0, i)) expect(Math.hypot(x - ox, z - oz)).toBeGreaterThan(0.49);
  f.state.scene = f.initial; f.sync.apply(f.initial);
  await Promise.resolve(); await Promise.resolve();
  f.state.foliageBrush = { ...f.state.foliageBrush, density: 0.01 / (M * M) };
  f.pointer("pointerdown", 5, 0); f.pointer("pointerup", 5, 0);
  await Promise.resolve();
  expect(plantsOf(f.state.scene!)).toHaveLength(1);
});

/**
 * A 256 m landscape seen from above, the rays the brush casts in each thing it is given to do, and a clock that only they
 * move: `cost` milliseconds a ray, here what one takes on a desktop CPU.
 */
function wideBrush(radius: number, { cost = 0.0135, lag = false, spacing = 0.5 } = {}) {
  const f = fixture("foliage", { subdivisions: 256, lag });
  const camera = f.scene.activeCamera as ArcRotateCamera;
  camera.beta = 0.01; camera.radius = 300 * M; camera.maxZ = 1_000 * M;
  f.scene.render();
  f.state.foliageBrush = { ...f.state.foliageBrush, radius: radius * M, spacing: spacing * M };
  let cast = 0;
  const pick = f.scene.pickWithRay.bind(f.scene);
  vi.spyOn(f.scene, "pickWithRay").mockImplementation((...args) => { cast += 1; return pick(...args); });
  vi.spyOn(performance, "now").mockImplementation(() => cast * cost);
  const rays = (run: () => void) => { const before = cast; run(); return cast - before; };
  const click = (x = 0, z = 0) => { f.pointer("pointerdown", x, z); f.pointer("pointerup", x, z); };
  return { ...f, rays, click, strokes: () => f.state.scene!.actors.filter((actor) => actor.name === "Trees Stroke") };
}

it("stores a stroke on release, a wide one planted to its Density with it", () => {
  const f = wideBrush(25);
  f.click();
  expect(f.committed).toHaveLength(1);
  // 1,963 square metres at one a square metre.
  expect(Math.abs(plantsOf(f.state.scene!).length - 1_963)).toBeLessThan(40);
  expect(f.frames()).toBe(0);
});

it.each([["a desktop CPU", 0.0135], ["one three times slower", 0.04]])("plants the rest of a very wide click in the frames after a release that stays short, on %s", (_cpu, cost) => {
  const f = wideBrush(50, { cost });
  expect(f.rays(() => f.pointer("pointerdown")) * cost).toBeLessThan(10);
  expect(f.rays(() => f.pointer("pointerup")) * cost).toBeLessThan(42);
  expect(f.committed).toHaveLength(0);
  expect(f.frames()).toBeGreaterThan(5);
  expect(f.committed).toHaveLength(1);
  expect(Math.abs(plantsOf(f.state.scene!).length - 7_854)).toBeLessThan(80);
});

it.each([20, 50, 128])("keeps an event of a fast drag short at a radius of %s m", (radius) => {
  const f = wideBrush(radius);
  f.pointer("pointerdown", -100, 0);
  // The pointer's own ray, the footprint ring's and one turn of planting.
  expect(f.rays(() => f.pointer("pointermove", 100, 0)) * 0.0135).toBeLessThan(10);
});

// A ray tests each triangle of an imported Model under it, where a Landscape looks its own grid up.
it.each([0.5, 3])("plants no longer than its time at once where each ray takes a millisecond, with a Minimum Spacing of %s m", (spacing) => {
  const f = wideBrush(50, { spacing, cost: 1 });
  expect(f.rays(() => f.pointer("pointerdown")), "the press").toBeLessThanOrEqual(10);
  expect(f.rays(() => f.pointer("pointerup")), "the release").toBeLessThanOrEqual(41);
  for (let turn = 0; turn < 50; turn++) expect(f.rays(() => expect(f.frame()).toBe(true)), "a frame").toBeLessThanOrEqual(9);
  expect(f.committed).toHaveLength(0);
  expect(f.rays(() => f.windowTarget.dispatchEvent(input("keydown", { key: "Shift" }))), "a key").toBeLessThanOrEqual(11);
  expect(f.committed).toHaveLength(1);
  // Of some 460 rays, most on ground that is still free.
  expect(plantsOf(f.state.scene!).length).toBeGreaterThan(150);
});

it.each([["beside", 60, 1], ["over", -60, 0]])("starts the next stroke at once %s one that is still planting, which is stored first as it is", async (_where, x, beside) => {
  // The host shows the first stroke in the viewport later: the second still finds its plants.
  const f = wideBrush(50, { lag: true });
  f.click(-60);
  expect(f.strokes()).toHaveLength(0);
  f.pointer("pointerdown", x);
  // One step of Undo, cut short.
  expect(f.committed).toHaveLength(1);
  const first = plantsOf(f.committed[0]!).length;
  expect(first).toBeGreaterThan(3_000);
  expect(first).toBeLessThan(7_000);
  f.pointer("pointerup", x); f.frames();
  expect(f.committed).toHaveLength(2);
  // The second is whole: all of its ground, or what the first left open of it.
  const plants = plantsOf(f.state.scene!).length, expected = beside ? first + 7_854 : 7_854;
  expect(plants).toBeGreaterThan(expected * 0.97);
  expect(plants).toBeLessThan(expected * (beside ? 1.03 : 1.3));
  await Promise.resolve();
}, 15_000);

it("ends a dab where Minimum Spacing leaves no more room", () => {
  const f = wideBrush(50, { spacing: 3 });
  const rays = f.rays(() => { f.click(); f.frames(); });
  const plants = plantsOf(f.state.scene!);
  // Scattered at random, circles 3 m across leave no room for another at about 600 in 7,854 square metres.
  expect(plants.length).toBeGreaterThan(510);
  expect(rays).toBeLessThan(plants.length * 40);
}, 15_000);

const input = (type: string, values = {}) => Object.assign(new Event(type, { cancelable: true }), values);
it.each<[string, (f: ReturnType<typeof wideBrush>) => void]>([
  ["a press elsewhere, as on Undo, Play or a tab's Close", (f) => f.windowTarget.dispatchEvent(input("pointerdown"))],
  ["Undo by the keyboard", (f) => f.windowTarget.dispatchEvent(input("keydown", { key: "z", ctrlKey: true }))],
  ["Redo by the keyboard", (f) => f.windowTarget.dispatchEvent(input("keydown", { key: "Z", ctrlKey: true, shiftKey: true }))],
  ["Escape", (f) => f.windowTarget.dispatchEvent(input("keydown", { key: "Escape" }))],
  ["another window", (f) => f.windowTarget.dispatchEvent(input("blur"))],
  ["a hidden page, to which no frame comes", () => { Object.assign(document, { hidden: true }); document.dispatchEvent(input("visibilitychange")); }],
  ["the brush going away", (f) => f.detach()],
])("has a wide stroke that is still planting in the document before %s is heard, as far as it is", (_input, hear) => {
  const f = wideBrush(50);
  f.click();
  expect(f.committed).toHaveLength(0);
  hear(f);
  expect(f.committed).toHaveLength(1);
  expect(plantsOf(f.state.scene!).length).toBeGreaterThan(3_000);
  expect(f.frames()).toBe(0);
});

// Trees that stand 3 m apart fill the ground long before their Density: nearly every place is then asked in vain.
it.each([[0.5, 0.0135], [0.5, 0.04], [3, 0.0135], [3, 0.04]])("ends a wide stroke at a key within 30 ms, with a Minimum Spacing of %s m at %s ms a ray", (spacing, cost) => {
  const f = wideBrush(128, { spacing, cost });
  f.click();
  expect(f.committed).toHaveLength(0);
  expect(f.rays(() => f.windowTarget.dispatchEvent(input("keydown", { key: "Shift" }))) * cost).toBeLessThan(30);
  expect(f.committed).toHaveLength(1);
  expect(f.frames()).toBe(0);
});

it("keeps both an edit made elsewhere while a wide stroke is still planting and the stroke", () => {
  const f = wideBrush(50);
  f.click();
  f.state.scene = { ...f.state.scene!, actors: [...f.state.scene!.actors, createActor("lamp", "Lamp", { components: [] })] };
  f.frames();
  expect(f.state.scene!.actors.map((actor) => actor.name)).toEqual(["Land", "Lamp", "Trees Stroke"]);
}, 15_000);

it("drops a stroke on Undo while its button is down, and not on Redo", () => {
  const f = wideBrush(5);
  for (const [shiftKey, strokes] of [[false, 0], [true, 1]] as const) {
    f.pointer("pointerdown");
    f.windowTarget.dispatchEvent(input("keydown", { key: "z", ctrlKey: true, shiftKey }));
    f.pointer("pointerup");
    expect(f.strokes()).toHaveLength(strokes);
  }
});

it.each([
  ["FogVolumeComponent", { size: [6 * M, 6 * M, 6 * M] }],
  ["WaterRemovalVolumeComponent", { width: 6 * M, height: 6 * M, length: 6 * M }],
  ["ReflectionProbeComponent", {}],
  ["DecalComponent", {}],
])("paints the ground inside a %s, whose guide is only the editor's", async (classId, properties) => {
  const f = fixture("foliage");
  f.state.scene = { ...f.initial, actors: [...f.initial.actors, createActor("volume", "Volume", { components: [{ id: "guide", classId, properties }] })] };
  f.sync.apply(f.state.scene); f.scene.render();
  f.pointer("pointerdown"); f.pointer("pointerup");
  await Promise.resolve();
  const batches = f.committed[0]!.actors.find((actor) => actor.name === "Trees Stroke")!.components.flatMap((component) => parseFoliageProperties(component.properties).batches);
  const heights = batches.flatMap(({ transforms }) => Array.from({ length: transforms.length / FOLIAGE_FLOATS_PER_INSTANCE }, (_, i) => transforms[i * FOLIAGE_FLOATS_PER_INSTANCE + 1]!));
  expect(heights.length).toBeGreaterThan(5);
  expect(heights.every((height) => Math.abs(height) < 0.01)).toBe(true);
});

it("shows a stroke painted beyond its group's Cull Distance in the viewport, every cell drawn and casting", async () => {
  const f = fixture("foliage");
  const model = () => installAssetBytes(encodeTriangleGlb(), "model/gltf-binary");
  f.sync.setMeshAssets({ modelSources: new Map([["oak", model()], ["pine", model()]]) });
  // The camera is 35 m away: Play would cull these cells and their shadows.
  f.state.group = { ...f.state.group!, models: f.state.group!.models.map((entry) => ({ ...entry, cullDistance: 1 * M, fadeRange: 0.5 * M, shadowDistance: 1 * M })) };
  f.pointer("pointerdown", 10, 0); f.pointer("pointermove", 12, 0); f.pointer("pointerup", 12, 0);
  await Promise.resolve();
  await f.sync.whenEditorModelsReady();
  f.scene.render();
  const stroke = f.state.scene!.actors[1]!;
  const root = f.sync.meshForComponent(stroke.id, stroke.components[0]!.id)!;
  const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
  expect(cells.length).toBeGreaterThan(0);
  for (const cell of cells) {
    expect(cell.isEnabled() && cell.isPickable).toBe(true);
    expect(isShadowDistanceCulled(cell)).toBe(false);
  }
});

type Instance = { position: [number, number, number]; rotation: [number, number, number, number]; scale: [number, number, number] };
const instanceAt = (x: number, z: number): Instance => ({ position: [x * M, 0, z * M], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
const foliageActor = (id: string, parentId: string | null, batches: Array<{ modelGuid: string; transforms: Instance[] }>) => createActor(id, id, {
  parentId, components: [{ id: `${id}-foliage`, classId: "FoliageComponent", properties: { ...serializeFoliageProperties({ groupId: "trees", batches: batches.map((batch) => ({
    modelGuid: batch.modelGuid, materialGuid: null, cullDistance: 120 * M, fadeRange: 15 * M, shadowDistance: 45 * M, transforms: packFoliageTransforms(batch.transforms),
  })) }) } }],
});
/** A decoded batch's instances as transforms. */
const instancesOf = (transforms: Float32Array): Instance[] => Array.from({ length: transforms.length / FOLIAGE_FLOATS_PER_INSTANCE }, (_, i) => {
  const at = i * FOLIAGE_FLOATS_PER_INSTANCE;
  return { position: [transforms[at]!, transforms[at + 1]!, transforms[at + 2]!], rotation: [transforms[at + 3]!, transforms[at + 4]!, transforms[at + 5]!, transforms[at + 6]!], scale: [transforms[at + 7]!, transforms[at + 8]!, transforms[at + 9]!] };
});
/** Replaces the fixture scene with the landscape plus these actors, as an applied, committed document. */
function populate(f: ReturnType<typeof fixture>, actors: ReturnType<typeof foliageActor>[]) {
  const scene = { ...f.initial, actors: [...f.initial.actors, ...actors] };
  f.state.scene = scene; f.sync.apply(scene);
  for (const actor of actors) expect(f.sync.meshForComponent(actor.id, actor.components[0]!.id)).not.toBeNull();
  return scene;
}

it("erases the instances along a drag, keeping the rest of each batch and dropping emptied batches", async () => {
  const f = fixture("foliage");
  const oak = Array.from({ length: 25 * 13 }, (_, i) => instanceAt(-6 + (i % 25) * 0.5, -3 + Math.floor(i / 25) * 0.5));
  // Every pine stands within the swept corridor, so its whole batch goes.
  const pine = [instanceAt(1, 0.25), instanceAt(0.5, -0.5), instanceAt(-2, 0.5), instanceAt(2.5, 0.25), instanceAt(0, 1)];
  populate(f, [foliageActor("grove", null, [{ modelGuid: "oak", transforms: oak }, { modelGuid: "pine", transforms: pine }])]);
  f.state.foliageTool = "erase"; f.state.foliageBrush.radius = 2 * M;
  // 6.2 units at a 0.4 spacing: dabs at -3, -2.6 ... 3 (15 interpolated), the last 0.2 short of the pointer.
  f.pointer("pointerdown", -3, 0); f.pointer("pointermove", 3.2, 0); f.pointer("pointerup", 3.2, 0);
  await Promise.resolve();
  expect(f.committed).toHaveLength(1);
  const erased = f.committed[0]!;
  expect(erased.actors.map((actor) => actor.id)).toEqual(["land", "grove"]);
  const properties = parseFoliageProperties(erased.actors[1]!.components[0]!.properties);
  expect(properties.groupId).toBe("trees");
  expect(properties.batches.map((batch) => batch.modelGuid)).toEqual(["oak"]);
  // Distance to the swept segment from (-3, 0) to (3, 0), where dabs of radius 2 fall every 0.4.
  const toPath = ([x, , z]: Instance["position"]) => Math.hypot(x / M - Math.min(3, Math.max(-3, x / M)), z / M);
  const survivors = instancesOf(properties.batches[0]!.transforms);
  const kept = new Set(survivors.map((instance) => instance.position.join()));
  expect(oak.filter((instance) => toPath(instance.position) > 2.01).every((instance) => kept.has(instance.position.join()))).toBe(true);
  expect(survivors.every((instance) => toPath(instance.position) > 1.8)).toBe(true);
  expect(survivors.length).toBeGreaterThan(100);
  expect(survivors.length).toBeLessThan(oak.length);
  const order = survivors.map((instance) => oak.findIndex((original) => original.position.join() === instance.position.join()));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(survivors.every((instance, i) => JSON.stringify(instance) === JSON.stringify(oak[order[i]!]))).toBe(true);
});

it("removes an emptied parent only once its own children are gone, keeping it while a child still existed", async () => {
  const f = fixture("foliage");
  // Child at -4 is emptied by the stroke's first dab, the parent at +4 by a later one: by then the child is gone, so the parent goes too.
  populate(f, [foliageActor("parent", null, [{ modelGuid: "oak", transforms: [instanceAt(4, 0), instanceAt(4.5, 0.5)] }]),
    foliageActor("child", "parent", [{ modelGuid: "oak", transforms: [instanceAt(-4, 0), instanceAt(-4.5, -0.5)] }])]);
  f.state.foliageTool = "erase"; f.state.foliageBrush.radius = 1.5 * M;
  f.pointer("pointerdown", -4, 0); f.pointer("pointermove", 4.5, 0); f.pointer("pointerup", 4.5, 0);
  await Promise.resolve();
  expect(f.committed).toHaveLength(1);
  expect(f.committed[0]!.actors.map((actor) => actor.id)).toEqual(["land"]);
});

it("keeps an emptied parent as an empty actor when its child was emptied in the same dab", async () => {
  const f = fixture("foliage");
  populate(f, [foliageActor("parent", null, [{ modelGuid: "oak", transforms: [instanceAt(0, 0), instanceAt(0.5, 0)] }]),
    foliageActor("child", "parent", [{ modelGuid: "oak", transforms: [instanceAt(0, 0.5), instanceAt(-0.5, 0)] }])]);
  f.state.foliageTool = "erase"; f.state.foliageBrush.radius = 1.5 * M;
  f.pointer("pointerdown", 0, 0); f.pointer("pointermove", 0.5, 0); f.pointer("pointerup", 0.5, 0);
  await Promise.resolve();
  const [result] = f.committed;
  expect(f.committed).toHaveLength(1);
  expect(result!.actors.map((actor) => actor.id)).toEqual(["land", "parent"]);
  expect(result!.actors[1]!.components).toEqual([]);
});
