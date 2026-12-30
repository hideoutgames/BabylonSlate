import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { drawnMaterialVariants } from "./drawn-variants";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { afterEach, describe, expect, it, vi } from "vitest";
// Registers `createInstance`.
import { type InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import "@babylonjs/core/Meshes/instancedMesh";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/** The lists of visible instances Babylon keeps for a source, one for each render id that registered an instance. */
type VisibleInstances = Record<number, InstancedMesh[]> | null;

/**
 * The frame graph draws every pass through an object renderer and never evaluates the Scene's active meshes, the
 * step that starts a source's record of visible instances anew. On WebGL2 the source then kept the list of every
 * pass of every frame.
 */
it("keeps a source's visible instances for the current frame's passes only when object renderers draw it", async () => {
  const engine = new NullEngine();
  engines.push(engine);
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -5), scene);
  const source = MeshBuilder.CreateBox("source", {}, scene);
  source.material = new StandardMaterial("surface", scene);
  source.isVisible = false;
  const instances = [source.createInstance("first"), source.createInstance("second")];
  const renderer = new ObjectRenderer("pass", scene);
  renderer.activeCamera = camera;
  renderer.renderList = instances;
  const drawn = vi.spyOn(engine, "drawElementsType");
  const PASSES = 3;
  const frame = () => {
    engine.beginFrame();
    for (let pass = 0; pass < PASSES; pass += 1) {
      scene.incrementRenderId();
      renderer.initRender(64, 64);
      renderer.render();
      renderer.finishRender();
    }
    engine.endFrame();
  };
  // The NullEngine's Effects are ready a task after their first request.
  await vi.waitFor(() => { frame(); expect(drawn).toHaveBeenCalled(); });
  const lists = () => {
    const record = (source._instanceDataStorage as unknown as { dataStorageRenderPass: { visibleInstances: VisibleInstances } })
      .dataStorageRenderPass.visibleInstances;
    return Object.keys(record ?? {}).filter((key) => /^\d+$/.test(key)).length;
  };
  for (let index = 0; index < 5; index += 1) {
    drawn.mockClear();
    frame();
    expect(lists()).toBe(PASSES);
    // Every pass still draws both instances in one call.
    expect(drawn.mock.calls.map(([, , , count]) => count)).toEqual([2, 2, 2]);
  }
  renderer.dispose();
  scene.dispose();
});

/** What a source that shows itself draws once its instance is gone, hidden or drawn apart. */
describe("a visible source whose instance leaves", () => {
  async function fixture({ shown = true, intermediate = true } = {}) {
    const engine = new NullEngine();
    engines.push(engine);
    engine.getCaps().instancedArrays = true;
    const scene = new Scene(engine);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -5), scene);
    const source = MeshBuilder.CreateBox("source", {}, scene);
    source.material = new StandardMaterial("surface", scene);
    const instance = source.createInstance("instance");
    source.isVisible = shown;
    const renderer = new ObjectRenderer("pass", scene);
    renderer.activeCamera = camera;
    renderer.renderList = [source, instance];
    const drawn = vi.spyOn(engine, "drawElementsType");
    /** How many copies each draw of `render` makes. */
    const copies = (render: () => void) => {
      drawn.mockClear();
      render();
      return drawn.mock.calls.map(([, , , count]) => count);
    };
    // A frame graph draws its passes as intermediate renders; a renderer used alone does not.
    const flag = scene as unknown as { _intermediateRendering: boolean };
    const pass = (list?: AbstractMesh[]) => copies(() => {
      const whole = renderer.renderList;
      if (list) renderer.renderList = list;
      scene.incrementRenderId();
      flag._intermediateRendering = intermediate;
      renderer.initRender(64, 64);
      renderer.render();
      renderer.finishRender();
      flag._intermediateRendering = false;
      renderer.renderList = whole;
    });
    const frame = <T>(passes: () => T) => { engine.beginFrame(); try { return passes(); } finally { engine.endFrame(); } };
    // The NullEngine's Effects are ready a task after their first request.
    await vi.waitFor(() => expect(frame(pass)).toEqual([shown ? 2 : 1]));
    return { engine, scene, source, instance, renderer, copies, pass, frame };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const endings: Record<string, (context: Fixture) => void> = {
    "is disposed": ({ renderer, source, instance }) => { instance.dispose(); renderer.renderList = [source]; },
    "is hidden": ({ instance }) => { instance.isVisible = false; },
    "is disabled": ({ instance }) => { instance.setEnabled(false); },
    "leaves the pass's list": ({ renderer, source }) => { renderer.renderList = [source]; },
  };

  it.each(Object.keys(endings).flatMap((name) => [true, false].flatMap((shown) => [true, false].map((intermediate) => [name, shown, intermediate] as const))))(
    "draws itself once when it %s (shown before: %s, in a frame graph: %s), by the program it draws with", async (name, shown, intermediate) => {
      const context = await fixture({ shown, intermediate });
      const { engine, source, pass, frame } = context;
      const programs = vi.spyOn(engine, "createEffect"), effect = source.subMeshes[0]!.effect;
      endings[name]!(context);
      source.isVisible = true;
      for (let index = 0; index < 3; index++) expect(frame(() => [pass(), pass()])).toEqual([[1], [1]]);
      // Another program would be drawn a while by the one before it, with matrices it does not have.
      expect(programs).not.toHaveBeenCalled();
      expect(source.subMeshes[0]!.effect).toBe(effect);
    });

  it("draws an instance that mirrors apart from it, once", async () => {
    const { instance, pass, frame } = await fixture();
    instance.scaling.x = -1;
    await vi.waitFor(() => expect(frame(pass).map((count) => count || 1)).toEqual([1, 1]));
  });

  it("draws in each pass of a frame the instances that pass lists", async () => {
    for (const intermediate of [true, false]) {
      const { source, pass, frame } = await fixture({ intermediate });
      for (let index = 0; index < 2; index++) expect(frame(() => [pass(), pass([source]), pass()])).toEqual([[2], [1], [2]]);
    }
  });

  it("draws what the frame's passes listed, or itself alone, in a render that lists nothing itself", async () => {
    const { scene, source, instance, copies, pass, frame } = await fixture();
    // As an outline's mask draws a sub-mesh the passes before it listed.
    const mask = () => copies(() => { scene.incrementRenderId(); source.render(source.subMeshes[0]!, false); });
    expect(frame(() => [pass(), mask()])).toEqual([[2], [2]]);
    instance.isVisible = false;
    for (let index = 0; index < 2; index++) expect(frame(() => [pass(), mask()])).toEqual([[1], [1]]);
    instance.isVisible = true;
    expect(frame(() => [pass(), mask()])).toEqual([[2], [2]]);
  });

  it("draws itself alone in renders that evaluate nothing after its instance is disposed, frame after frame", async () => {
    // As a Scene Layer's retained draw list does, whose frames fill the queues without an evaluation.
    const { scene, source, instance, copies, pass, frame } = await fixture();
    const draw = () => copies(() => { scene.incrementRenderId(); source.render(source.subMeshes[0]!, false); });
    frame(pass);
    instance.dispose();
    for (let index = 0; index < 3; index++) expect(frame(draw)).toEqual([1]);
  });

  it("asks for the program it draws with after its last instance is gone, another Material's too", async () => {
    const context = await fixture();
    const { engine, scene, source, pass, frame } = context;
    endings["is disposed"]!(context);
    expect(source.hasInstances).toBe(true);
    expect(drawnMaterialVariants(source).instanced).toBe(true);
    const material = new StandardMaterial("another", scene);
    material.emissiveColor.set(1, 0, 0);
    material.backFaceCulling = false;
    // Another program than the first Material's.
    material.linkEmissiveWithDiffuse = true;
    source.material = material;
    await vi.waitFor(() => expect(source.isReady(true)).toBe(true));
    const programs = () => Object.keys((engine as unknown as { _compiledEffects: object })._compiledEffects).length, asked = programs();
    expect(frame(pass)).toEqual([1]);
    expect(programs()).toBe(asked);
    expect(source.subMeshes[0]!.effect!.defines).toContain("#define INSTANCES");
  });

  it("says that it has no instances once one that never showed is gone, and is asked for the plain program alone", async () => {
    const { scene } = await fixture();
    const other = MeshBuilder.CreateBox("other", {}, scene);
    expect([other.hasInstances, drawnMaterialVariants(other)]).toEqual([false, { plain: true, instanced: false }]);
    const never = other.createInstance("never");
    never.dispose();
    expect([other.hasInstances, drawnMaterialVariants(other)]).toEqual([false, { plain: true, instanced: false }]);
  });

  it("leaves the list that frozen queues read, though a render evaluates the source without an instance", async () => {
    const { scene, source } = await fixture();
    const internals = source as unknown as {
      _preActivateForIntermediateRendering(renderId: number): void;
      _instanceDataStorage: { dataStorageRenderPass: { visibleInstances: { defaultRenderId: number } } };
    };
    // `RenderingManager` keys the batches of its frozen queues from -2 down.
    const record = internals._instanceDataStorage.dataStorageRenderPass.visibleInstances;
    record.defaultRenderId = -2;
    scene.getEngine().beginFrame();
    internals._preActivateForIntermediateRendering(scene.getRenderId());
    expect(record.defaultRenderId).toBe(-2);
  });

  it("makes no list for a frame without instances", async () => {
    const { source, instance, pass, frame } = await fixture();
    instance.isVisible = false;
    frame(pass);
    const storage = (source as unknown as { _instanceDataStorage: { dataStorageRenderPass: { visibleInstances: object; batchCache: { visibleInstances: unknown[] } } } })
      ._instanceDataStorage.dataStorageRenderPass;
    const record = storage.visibleInstances, keys = Object.keys(record), list = storage.batchCache.visibleInstances[0];
    for (let index = 0; index < 3; index++) frame(pass);
    expect(storage.visibleInstances).toBe(record);
    expect(Object.keys(record)).toEqual(keys);
    expect(list).toEqual([]);
    expect(storage.batchCache.visibleInstances[0]).toBe(list);
  });

  it("draws nothing of a hidden source whose instances are all hidden", async () => {
    const { instance, pass, frame } = await fixture({ shown: false });
    instance.isVisible = false;
    expect(frame(() => [pass(), pass()])).toEqual([[], []]);
  });
});

it("runs a draw's mesh stages without asking them for an iterator", async () => {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine), mesh = MeshBuilder.CreateBox("box", {}, scene);
  mesh.material = new StandardMaterial("surface", scene);
  new FreeCamera("camera", new Vector3(0, 0, -5), scene);
  const seen = new Set<string>(), asked: string[] = [];
  for (const stage of ["_beforeRenderingMeshStage", "_afterRenderingMeshStage"] as const) {
    scene[stage].registerStep(0, { name: stage } as never, () => { seen.add(stage); });
    Object.defineProperty(scene[stage], Symbol.iterator, { get: () => { asked.push(stage); return Array.prototype[Symbol.iterator]; } });
  }
  await vi.waitFor(() => { scene.render(); expect([...seen]).toEqual(["_beforeRenderingMeshStage", "_afterRenderingMeshStage"]); });
  expect(asked).toEqual([]);
});
