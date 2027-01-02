import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { BoundingSphere } from "@babylonjs/core/Culling/boundingSphere";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { sceneShadowController } from "./shadow-controller";
import { RENDERING_GROUP } from "./sorting";
import { sceneCoverPlanner } from "./sprite-cover-order";
import { lookByTurns } from "./test-support/two-views";
import * as unlit from "./unlit-material";
import * as blocks from "./unlit-material-blocks";
import { setSceneWorldSpriteBatching, worldSpriteBatcher } from "./world-sprite-batcher";

vi.mock("./unlit-material", async (importOriginal) => { const module = await importOriginal<typeof unlit>(); return { ...module, setUnlitMaterial: vi.fn(module.setUnlitMaterial) }; });
vi.mock("./unlit-material-blocks", async (importOriginal) => { const module = await importOriginal<typeof blocks>(); return { ...module, updateUnlitBinding: vi.fn(module.updateUnlitBinding) }; });

let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

/**
 * 100 opaque Sprites in a row, each overlapping the ones beside it, and 20 see-through ones under them, of `images` by
 * turns, seen from two places by turns. What draws once more differs in number and in image, so some of what draws it goes
 * back to the pool each time, and some changes its image and its batch.
 */
function covered(images: number) {
  const engine = adaptNullEngineFrameGraph(createHeadlessEngine());
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine), camera = new UniversalCamera("camera", new Vector3(0, 0, -1000), scene);
  dispose = () => { scene.dispose(); engine.dispose(); };
  camera.setTarget(Vector3.Zero());
  camera.minZ = 1; camera.maxZ = 10_000;
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 450; camera.orthoBottom = -450;
  scene.activeCamera = camera;
  setSceneWorldSpriteBatching(scene, true);
  const batcher = worldSpriteBatcher(scene);
  const textures = Array.from({ length: images }, () => { const texture = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, scene); texture.isReady = () => true; return texture; });
  const add = (index: number, at: number, alpha: number) => {
    const root = new Mesh(`${alpha < 1 ? "glass" : "solid"}-${index}`, scene);
    root.position.set((at % 100) * 16 - 790, -440, 0);
    root.scaling.set(30, 30, 1);
    root.alphaIndex = alpha < 1 ? 0 : 1; root.renderingGroupId = RENDERING_GROUP.world;
    const handle = batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "unlit" });
    (handle.primary as unknown as { texture: unknown }).texture = textures[index % images];
    if (alpha < 1) handle.setLook({ tint: [1, 1, 1, alpha], flipX: false, flipY: false });
  };
  for (let index = 0; index < 100; index += 1) add(index, index, 1);
  for (let index = 0; index < 20; index += 1) add(index, index * 5, 0.5);
  scene.incrementRenderId();
  batcher.flush();
  const planner = sceneCoverPlanner(scene)!, look = lookByTurns(camera, [-500, 300]);
  const turn = () => { look(); return planner(camera) as unknown as object; };
  /** The images of what draws once more, in order. */
  const drawn = () => { turn(); return (batcher as unknown as { copies: Array<{ texture: { uniqueId: number } }> }).copies.map(({ texture }) => texture.uniqueId); };
  return { engine, scene, batcher, turn, drawn };
}

const isOurs = (value: object): boolean => {
  const proto = Object.getPrototypeOf(value) as object | null;
  return proto === null || proto === Object.prototype || Array.isArray(value) || ArrayBuffer.isView(value) || value instanceof Map || value instanceof Set ||
    /^(SpriteCoverPlan|VisualList|CellLists|CoverInputs|FrameMap|WorldSpriteBatcher)$/.test(proto.constructor.name);
};

/** Every object, list and array of numbers that `owner` keeps, however deep, each with the field it is found in. Of what is Babylon's, only the thing itself. */
function kept(owner: object): Map<object, string> {
  const found = new Map<object, string>([[owner, "batcher"]]);
  for (const [value, name] of found) {
    if (!isOurs(value) || ArrayBuffer.isView(value)) continue;
    const entries: Iterable<[unknown, unknown]> = value instanceof Map ? value.entries() : Object.entries(value);
    for (const [key, held] of entries) if (held && typeof held === "object" && !found.has(held)) found.set(held, `${name}.${Array.isArray(value) ? "item" : String(key)}`);
  }
  return found;
}

/** What is done to the lists that `owner` keeps: each emptied for good, so that V8 makes its room anew, and each asked for a copy of itself or an iterator. */
function watchLists(owner: object, seen: (what: string) => void): void {
  for (const [value, name] of kept(owner)) {
    if (!isOurs(value) || Array.isArray(value) || ArrayBuffer.isView(value) || value instanceof Map) continue;
    for (const [key, list] of Object.entries(value)) if (Array.isArray(list) && Object.getOwnPropertyDescriptor(value, key)!.writable) (value as Record<string, unknown>)[key] = new Proxy(list, {
      set(target, property, next: unknown) {
        if (property === "length" && next === 0 && target.length > 1) seen(`${name}.${key} emptied`);
        return Reflect.set(target, property, next);
      },
      get(target, property) {
        if (typeof property === "symbol" || /^(slice|map|filter|concat|splice|flat|flatMap|toSorted|toReversed|toSpliced|sort|entries|keys|values)$/.test(property)) { if (property !== Symbol.toStringTag) seen(`${name}.${key} ${String(property)}`); }
        return Reflect.get(target, property) as unknown;
      },
    });
  }
}

describe.each([["one image", 1], ["two images by turns, so that each draw over what fades changes its image", 2]])("the plan, made anew for two views by turns, of %s", (_name, images) => {
  // Counted, and not in bytes: V8 makes an object of a number here and not there, by what it has optimised and inlined.
  // Kilobytes a frame are for `sprite-cover-order.test.ts`, and an object for each fraction for `sprite-cover-allocation.test.ts`.
  it("makes nothing anew: what it keeps, what it hands on, the room of its lists, its meshes and their Materials stay", () => {
    const { engine, scene, batcher, turn, drawn } = covered(images), turns = () => { for (let call = 0; call < 20; call += 1) turn(); };
    const [left, right] = [drawn(), drawn()];
    expect([left!.length > 0, right!.length > left!.length, new Set(left).size]).toEqual([true, true, images]);
    expect(left!.some((image, index) => image !== right![index])).toBe(images > 1);
    /** Each object handed to one of these, by name, that none was handed before. */
    const known = new Set<unknown>(), anew: string[] = [], setMaterial = vi.mocked(unlit.setUnlitMaterial), bind = vi.mocked(blocks.updateUnlitBinding);
    const spies = { bind, buffer: vi.spyOn(engine, "updateDynamicVertexBuffer"), newBuffer: vi.spyOn(engine, "createDynamicVertexBuffer"), shadows: vi.spyOn(sceneShadowController(scene), "setParticipation") };
    const handed = () => {
      let calls = 0;
      for (const [name, { mock }] of Object.entries(spies)) for (const args of mock.calls as unknown[][]) {
        calls += 1;
        for (const arg of args) if (arg && typeof arg === "object" && !known.has(arg)) { known.add(arg); anew.push(name); }
      }
      for (const spy of Object.values(spies)) spy.mockClear();
      return calls;
    };
    const spheres = vi.spyOn(BoundingSphere.prototype, "reConstruct");
    turns();
    expect(handed()).toBeGreaterThan(100);
    anew.length = 0;
    setMaterial.mockClear(); spheres.mockClear();
    const before = kept(batcher), { length: meshes } = scene.meshes, { length: materials } = scene.materials;
    turns();
    handed();
    expect({
      kept: [...kept(batcher)].filter(([value]) => !before.has(value)).map(([, name]) => name), handed: anew,
      meshes: scene.meshes.length - meshes, materials: scene.materials.length - materials, set: setMaterial.mock.calls.length, spheres: spheres.mock.calls.length,
    }).toEqual({ kept: [], handed: [], meshes: 0, materials: 0, set: 0, spheres: 0 });
    const lists = new Set<string>();
    watchLists(batcher, (what) => lists.add(what));
    turns();
    expect([...lists]).toEqual([]);
  });
});
