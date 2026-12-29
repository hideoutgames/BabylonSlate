import { afterEach, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { effectDrawnOn, trackFirstDraws } from "./first-draw-stats";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import * as picker from "./gpu-object-id-picker";
import { gpuPickMesh } from "./gpu-object-id-picker";
import { isDisposedNodeMaterial } from "./gpu-resource-live";
import { compileMaterialPlan } from "./material-compiler";
import { openRenderChangeReader, RenderChange, renderChangeJournalStats } from "./render-change-journal";
import { SceneOutlineHost } from "./scene-outline-host";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { SelectionWarmUp } from "./selection-warm-up";

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

/** A view that keeps its selection's targets, over boxes of two Materials and an instance, with its warm-up. */
async function view() {
  const engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: 64, renderHeight: 64, textureSize: 4, deterministicLockstep: false, lockstepMaxSteps: 1 }));
  Object.assign(engine.getCaps(), { maxDrawBuffers: 4, drawBuffersExtension: true, instancedArrays: true });
  trackFirstDraws(engine);
  const scene = new Scene(engine);
  const camera = scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -8), scene);
  camera.setTarget(Vector3.Zero());
  const material = async (name: string, height: number) => {
    const doc = createDefaultMaterialDocument();
    // Unlike vertices, so each Material has programs of its own.
    const output = doc.nodes.find((node) => node.type === "output.surface")!;
    output.properties = { ...output.properties, "default:worldPositionOffset": [0, height, 0] };
    if (height > 0) doc.blendMode = "masked";
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(await compiled.ready).toEqual([]);
    return compiled;
  };
  const plain = await material("plain", 0), raised = await material("raised", 0.1);
  const box = (name: string, z: number, drawn: typeof plain) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.position.z = z;
    mesh.material = drawn.material;
    return mesh;
  };
  const front = box("front", -2, raised), back = box("back", 0, plain), source = box("source", 2, plain);
  source.isVisible = false;
  source.isPickable = false;
  const instance = source.createInstance("instance");
  instance.position.z = 4;
  const renderer = new SceneRenderCoordinator(scene);
  const outlines = new SceneOutlineHost(scene, renderer, () => {});
  outlines.keepSelectionTargets(() => true);
  const actors = (meshes: readonly AbstractMesh[]) => outlines.replaceActors(meshes.map((mesh) => ({ id: mesh.name, meshes: [mesh], bindings: [] })));
  actors([front, back, instance]);
  await renderer.prepare();
  expect(renderer.render()).toMatchObject({ rendered: true });
  const rehearseGizmos = vi.fn();
  const warmUp = new SelectionWarmUp({ scene, outlines: outlines.view, outlined: () => outlines.outlinableMeshes(), rehearseGizmos, overLimit: () => outlines.selectionOverLimit });
  const readback = vi.spyOn(engine, "_readTexturePixels").mockImplementation(async (_texture, _width, _height, _face, _level, buffer) => buffer!);
  disposers.push(() => { warmUp.dispose(); outlines.dispose(); renderer.dispose(); scene.dispose(); engine.dispose(); });
  const programs = () => new Set(Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects));
  const drawn = () => [...programs()].filter((effect) => effectDrawnOn(engine, effect));
  return {
    engine, scene, plain, raised, front, back, instance, renderer, outlines, actors, warmUp, rehearseGizmos, readback, programs, drawn,
    /** Steps after each frame, as the view does, until nothing is left; the most programs one step drew for the first time. */
    async settle(): Promise<number> {
      let most = 0;
      for (let frame = 0; frame < 400 && !warmUp.settled; frame += 1) {
        const before = drawn().length;
        warmUp.step();
        most = Math.max(most, drawn().length - before);
        await this.frame();
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      expect(warmUp.settled).toBe(true);
      return most;
    },
    async frame() {
      outlines.refreshSettings();
      if (!renderer.render().rendered) { await renderer.prepare(); renderer.render(); }
    },
  };
}

it("leaves nothing for the first tap and selection to compile or draw for the first time, an instance's included", async () => {
  const f = await view();
  await f.settle();
  await f.frame();
  expect(f.rehearseGizmos).toHaveBeenCalledOnce();
  const programs = f.programs(), drawn = new Set(f.drawn());
  await gpuPickMesh(f.scene, 32, 32);
  expect(f.readback).toHaveBeenCalledOnce();
  for (const selected of ["front", "back", "instance"]) {
    f.outlines.setSelection([selected]);
    await f.frame();
    expect(f.renderer.sharedOutlineDiagnostics().drawingPassCount, selected).toBeGreaterThan(0);
  }
  expect([...f.programs()].filter((effect) => !programs.has(effect)).map((effect) => effect.name)).toEqual([]);
  expect(f.drawn().filter((effect) => !drawn.has(effect)).map((effect) => effect.name)).toEqual([]);
});

it("prepares nothing in a view whose selection would hold more than the limit, until it fits, by the size the view draws at the time", async () => {
  const f = await view();
  const held = () => f.renderer.taskNames().includes("Shared outlines");
  const bytes = f.renderer.selectionTargetBytes();
  f.outlines.limitSelectionTargets(bytes - 1);
  await f.frame();
  for (let frame = 0; frame < 5; frame += 1) { f.warmUp.step(); f.warmUp.press(32, 32); await f.frame(); }
  expect(f.warmUp.diagnostics()).toEqual({ settled: false, waiting: 0, prepared: 0, overLimit: true });
  expect([held(), f.rehearseGizmos.mock.calls.length]).toEqual([false, 0]);
  // A selection still outlines, with targets of its own while it lasts.
  f.outlines.setSelection(["front"]);
  await f.frame();
  expect(f.renderer.sharedOutlineDiagnostics().drawingPassCount).toBeGreaterThan(0);
  f.outlines.setSelection([]);
  await f.frame();
  expect(held()).toBe(false);

  // At the limit it fits.
  f.outlines.limitSelectionTargets(bytes);
  await f.frame();
  await f.settle();
  expect([held(), f.warmUp.diagnostics().overLimit]).toEqual([true, false]);
  expect(f.warmUp.diagnostics().prepared).toBeGreaterThan(0);

  // A larger view holds more: everything goes, and comes back with the smaller size, or without a limit.
  const width = vi.spyOn(f.engine, "getRenderWidth").mockReturnValue(128);
  await f.frame();
  f.warmUp.step();
  expect([held(), f.warmUp.diagnostics().prepared, f.warmUp.diagnostics().overLimit]).toEqual([false, 0, true]);
  width.mockReturnValue(64);
  await f.frame();
  await f.settle();
  expect(held()).toBe(true);
  width.mockReturnValue(128);
  f.outlines.limitSelectionTargets(null);
  await f.frame();
  await f.settle();
  expect([held(), f.warmUp.diagnostics().overLimit]).toEqual([true, false]);
});

it("draws at most one program for its first time a step, and nothing at all once it has settled", async () => {
  const f = await view();
  expect(await f.settle()).toBe(1);
  const execute = vi.spyOn(f.engine, "drawElementsType"), isReady = vi.spyOn(f.front, "isReady");
  for (let frame = 0; frame < 5; frame += 1) f.warmUp.step();
  expect(execute).not.toHaveBeenCalled();
  expect(isReady).not.toHaveBeenCalled();
});

it("prepares a mesh that is added, and one that is given another Material", async () => {
  const f = await view();
  await f.settle();
  const { prepared } = f.warmUp.diagnostics();
  const added = MeshBuilder.CreateBox("added", { updatable: true }, f.scene);
  // A layout of its own: vertex colours.
  added.setVerticesData("color", new Array(added.getTotalVertices() * 4).fill(1));
  added.material = f.plain.material;
  f.actors([f.front, f.back, f.instance, added]);
  // Babylon announces an added mesh on a later task.
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(f.warmUp.settled).toBe(false);
  await f.settle();
  expect(f.warmUp.diagnostics().prepared).toBe(prepared + 1);
  added.material = f.raised.material;
  expect(f.warmUp.settled).toBe(false);
  await f.settle();
  await f.frame();
  const programs = f.programs();
  await gpuPickMesh(f.scene, 32, 32);
  f.outlines.setSelection(["added"]);
  await f.frame();
  expect([...f.programs()].filter((effect) => !programs.has(effect)).map((effect) => effect.name)).toEqual([]);
});

it("holds no variant of a Material that no mesh draws any more, and nothing at all once released", async () => {
  const f = await view();
  await f.settle();
  // Not its shadow variant, which its casters hold.
  const variants = (name: string) => f.scene.materials.map((material) => material.name)
    .filter((each) => each.startsWith(`${name}:`) && !each.endsWith("shadowDepth")).sort();
  expect(variants("raised")).toEqual(["raised:objectId", "raised:outlineMask"]);
  // The generation a Material edit replaces is released only once every pass lets its variants go.
  f.front.material = f.plain.material;
  const released = f.raised.whenReleased();
  await f.settle();
  await released;
  expect(variants("raised")).toEqual([]);
  expect(isDisposedNodeMaterial(f.raised.material, f.scene)).toBe(true);
  expect(variants("plain")).toEqual(["plain:objectId", "plain:outlineMask"]);
  f.warmUp.release();
  await vi.waitFor(() => expect(variants("plain")).toEqual([]));
  expect(f.engine.getRenderPassNames().filter((name) => name?.startsWith("GPU Pick"))).toEqual([]);
  // The view comes back from a game: it prepares again.
  expect(f.warmUp.settled).toBe(false);
  await f.settle();
  expect(variants("plain")).toEqual(["plain:objectId", "plain:outlineMask"]);
});

it("prepares what every tap draws first, then what is in view from the nearest, and what every selection draws after them", async () => {
  const f = await view();
  // Out of view, but no bounds say so: every tap draws it. So it does "front", whose Material moves its vertices.
  const everywhere = MeshBuilder.CreateBox("everywhere", {}, f.scene);
  everywhere.position.x = 500;
  everywhere.material = f.plain.material;
  everywhere.setVerticesData("color", new Array(everywhere.getTotalVertices() * 4).fill(1));
  everywhere.addLODLevel(100, MeshBuilder.CreateBox("everywhere far", {}, f.scene));
  const behind = MeshBuilder.CreateBox("behind", {}, f.scene);
  behind.position.z = -500;
  behind.material = f.plain.material;
  behind.setVerticesData("uv2", new Array(behind.getTotalVertices() * 2).fill(0));
  f.actors([f.front, f.back, f.instance, everywhere, behind]);
  await new Promise((resolve) => setTimeout(resolve, 5));
  await f.frame();
  // However long a step takes, it looks at every mesh.
  vi.spyOn(performance, "now").mockReturnValue(1);
  const order: string[] = [], rehearse = vi.spyOn(picker, "rehearsePick");
  rehearse.mockImplementation((_scene, mesh) => { order.push(mesh.name); return "ready"; });
  const compose = vi.spyOn(f.outlines.view, "rehearsePasses").mockImplementation((stage) => { if (stage) order.push(stage); });
  for (let step = 0; step < 200 && !order.includes("behind"); step += 1) {
    f.warmUp.step();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  expect(order.filter((name) => name !== "source" && name !== "everywhere far")).toEqual(["front", "everywhere", "back", "instance", "draw", "behind"]);
  compose.mockRestore();
});

it("has a press compile what a tap there needs, and draws none of it", async () => {
  const f = await view();
  const ahead = vi.spyOn(picker, "compilePickAhead"), drawn = f.drawn().length;
  f.warmUp.press(32, 32);
  expect(ahead).toHaveBeenCalledWith(f.scene, 32, 32);
  for (let frame = 0; frame < 5; frame += 1) { await f.frame(); await new Promise((resolve) => setTimeout(resolve, 5)); }
  expect(f.outlines.view.rehearsalAsked).toBe(true);
  expect(f.drawn().length).toBe(drawn);
  // Left alone, the view prepares the rest and draws it.
  await f.settle();
  expect(f.outlines.view.rehearsalAsked).toBe(false);
});

it("keeps nothing a load disposed while it waits for its first step, nor after a release", async () => {
  const f = await view();
  const passes = async () => {
    const gone = Array.from({ length: 5 }, () => MeshBuilder.CreateBox("passing", {}, f.scene));
    for (const mesh of gone) { mesh.isVisible = false; mesh.dispose(); }
    // Babylon announces an added mesh on a later task.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await f.frame();
    return gone;
  };
  // The view's own reader, which its frames drain.
  const reader = openRenderChangeReader(f.scene, RenderChange.Visibility);
  const kept = (gone: readonly AbstractMesh[]) => {
    reader.drain(() => {});
    const { unseen } = f.warmUp as unknown as { unseen: ReadonlySet<AbstractMesh> };
    return { changes: renderChangeJournalStats(f.scene)!.entries, meshes: gone.filter((mesh) => unseen.has(mesh)).length };
  };
  await f.frame();
  expect(kept(await passes())).toEqual({ changes: 0, meshes: 0 });
  await f.settle();
  // While it follows the Scene too, though no step runs.
  expect(kept(await passes()).meshes).toBe(0);
  f.warmUp.release();
  expect(kept(await passes())).toEqual({ changes: 0, meshes: 0 });
  await f.settle();
});
