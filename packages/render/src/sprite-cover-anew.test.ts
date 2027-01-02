import { BoundingSphere } from "@babylonjs/core/Culling/boundingSphere";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sceneShadowController } from "./shadow-controller";
import { coveredSprites } from "./test-support/covered-sprites";
import * as unlit from "./unlit-material";
import * as blocks from "./unlit-material-blocks";

vi.mock("./unlit-material", async (importOriginal) => { const module = await importOriginal<typeof unlit>(); return { ...module, setUnlitMaterial: vi.fn(module.setUnlitMaterial) }; });
vi.mock("./unlit-material-blocks", async (importOriginal) => { const module = await importOriginal<typeof blocks>(); return { ...module, updateUnlitBinding: vi.fn(module.updateUnlitBinding) }; });

let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

function covered(images: number) {
  const sprites = coveredSprites(images);
  ({ dispose } = sprites);
  return sprites;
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
  // What is made and dropped at once is for `sprite-cover-temporaries.test.ts`, which sees every object but not why: here,
  // what is made anew in place of what was kept. An object for each fraction is for `sprite-cover-allocation.test.ts`.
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
