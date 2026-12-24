import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeWaterBody } from "@haptic/core";
import { prepareSceneStream } from "./scene-stream-preparation";
import { createSnapshotSceneBinding, retirePlaySlot } from "./snapshot-apply";
import { createWaterMesh } from "./water-mesh";
import { builtInWaterMaterial } from "./water-template";
import { sceneResourceProgress } from "./scene-resource-progress";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("streamed render resource preparation", () => {
  const engines: NullEngine[] = [];
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); for (const engine of engines.splice(0)) engine.dispose(); });
  function fixture() {
    const engine = new NullEngine(); engines.push(engine);
    const scene = new Scene(engine);
    const binding = createSnapshotSceneBinding();
    const root = MeshBuilder.CreateBox("streamed", {}, scene);
    const material = new StandardMaterial("streamed", scene);
    root.material = material;
    binding.meshes.set(1, root);
    binding.meshSorting.set(1, { actorGuid: "streamed" });
    const compile = vi.spyOn(material, "forceCompilationAsync").mockResolvedValue();
    const controller = new AbortController();
    const options = { signal: controller.signal, assertCurrent: () => {} };
    return { scene, binding, root, material, compile, controller, options };
  }

  it("waits for its model and sampled texture while unrelated loads remain pending", async () => {
    const f = fixture();
    const model = deferred();
    f.binding.slotAnimLoads!.set(1, model.promise);
    f.binding.slotAnimLoads!.set(2, new Promise(() => {}));
    const sibling = MeshBuilder.CreateBox("other stream", {}, f.scene);
    sibling.material = new StandardMaterial("other", f.scene);
    const siblingCompile = vi.spyOn(sibling.material, "forceCompilationAsync").mockImplementation(() => new Promise(() => {}));
    const texture = RawTexture.CreateRGBATexture(new Uint8Array([255, 255, 255, 255]), 1, 1, f.scene);
    f.material.diffuseTexture = texture;
    const textureReady = vi.spyOn(texture, "isReady").mockReturnValue(false);
    let ready = false;
    const work = prepareSceneStream(f.scene, f.binding, [1], f.options).then(() => { ready = true; });
    await Promise.resolve();
    expect(ready).toBe(false);
    model.resolve();
    await vi.waitFor(() => expect(textureReady).toHaveBeenCalled());
    expect(ready).toBe(false);
    expect(f.compile).not.toHaveBeenCalled();
    textureReady.mockReturnValue(true);
    await work;
    expect(ready).toBe(true);
    expect(f.compile).toHaveBeenCalledWith(f.root);
    expect(siblingCompile).not.toHaveBeenCalled();
  });

  it("warms Custom Material water but leaves built-in water to the graph's probe under its real pass", async () => {
    const f = fixture();
    const body = normalizeWaterBody({ width: 8, length: 8, resolution: 8 });
    const builtIn = createWaterMesh(f.scene, "built-in water", body, undefined, builtInWaterMaterial(f.scene));
    const custom = createWaterMesh(f.scene, "custom water", body, undefined, new StandardMaterial("custom water", f.scene));
    for (const [slot, mesh] of [[2, builtIn], [3, custom]] as const) {
      f.binding.meshes.set(slot, mesh);
      f.binding.meshSorting.set(slot, { actorGuid: mesh.name });
    }
    const builtInCompile = vi.spyOn(builtIn.material!, "forceCompilationAsync").mockResolvedValue();
    const customCompile = vi.spyOn(custom.material!, "forceCompilationAsync").mockResolvedValue();
    await prepareSceneStream(f.scene, f.binding, [1, 2, 3], f.options);
    // The pass-less warm-up would compile a variant nothing draws (its refraction and depth pre-pass forms differ).
    expect(builtInCompile).not.toHaveBeenCalled();
    expect(customCompile).toHaveBeenCalledWith(custom);
    expect(f.compile).toHaveBeenCalledWith(f.root);
  });

  it("settles cancellation without waiting for a hanging model and never warms its late result", async () => {
    const f = fixture();
    const model = deferred();
    f.binding.slotAnimLoads!.set(1, model.promise);
    const work = prepareSceneStream(f.scene, f.binding, [1], f.options);
    const rejected = expect(work).rejects.toThrow("unloaded");
    f.controller.abort(new Error("unloaded"));
    await rejected;
    model.resolve();
    await Promise.resolve();
    expect(f.compile).not.toHaveBeenCalled();
  });

  it("goes on without an actor destroyed meanwhile, whoever has its slot since, but not past a failed material", async () => {
    const f = fixture();
    const model = deferred();
    f.binding.slotAnimLoads!.set(1, model.promise);
    const work = prepareSceneStream(f.scene, f.binding, [1], f.options);
    retirePlaySlot(f.binding, 1);
    f.binding.meshSorting.set(1, { actorGuid: "of another stream" });
    f.binding.slotAnimLoads!.set(1, new Promise(() => {}));
    model.resolve();
    await work;
    expect(f.compile).not.toHaveBeenCalled();
    const other = fixture();
    other.compile.mockRejectedValue(new Error("shader failed"));
    await expect(prepareSceneStream(other.scene, other.binding, [1], other.options)).rejects.toThrow("shader failed");
  });

  it("fails a stalled native import and ignores a late successful completion", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const model = deferred();
    f.binding.slotAnimLoads!.set(1, model.promise);
    const progress = vi.fn();
    const work = prepareSceneStream(f.scene, f.binding, [1], { ...f.options, onProgress: progress });
    const rejected = expect(work).rejects.toThrow("made no progress");
    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;
    model.resolve();
    await Promise.resolve();
    expect(progress).not.toHaveBeenCalled();
    expect(f.compile).not.toHaveBeenCalled();
  });

  it("reports each model, texture and shader of the Scene as it finishes, on the main Scene's scale", async () => {
    const f = fixture();
    const shaders = [deferred(), deferred()];
    const next = MeshBuilder.CreateBox("second", {}, f.scene);
    next.material = new StandardMaterial("second", f.scene);
    f.binding.meshes.set(2, next);
    f.binding.meshSorting.set(2, { actorGuid: "second" });
    for (const slot of [1, 2]) f.binding.slotAnimLoads!.set(slot, Promise.resolve());
    f.compile.mockReturnValue(shaders[0]!.promise);
    vi.spyOn(next.material, "forceCompilationAsync").mockReturnValue(shaders[1]!.promise);
    const reported: number[] = [];
    const work = prepareSceneStream(f.scene, f.binding, [1, 2], { ...f.options, onProgress: (progress) => reported.push(progress) });
    await vi.waitFor(() => expect(f.compile).toHaveBeenCalled());
    expect(reported).toEqual(expect.arrayContaining([
      sceneResourceProgress("models", 0.5), sceneResourceProgress("models", 1),
      sceneResourceProgress("textures", 0.5), sceneResourceProgress("textures", 1), sceneResourceProgress("shaders"),
    ]));
    shaders[0]!.resolve();
    await vi.waitFor(() => expect(reported).toContain(sceneResourceProgress("shaders", 0.5)));
    expect(reported).not.toContain(sceneResourceProgress("firstFrame"));
    shaders[1]!.resolve();
    await work;
    expect(reported.at(-1)).toBe(sceneResourceProgress("firstFrame"));
  });

  it("keeps assignment validation linear while preparing a batch of mesh consumers", async () => {
    const f = fixture();
    f.compile.mockRestore();
    const compile = vi.spyOn(StandardMaterial.prototype, "forceCompilationAsync").mockResolvedValue();
    const slots = Array.from({ length: 64 }, (_, index) => index + 1);
    for (const slot of slots) {
      if (slot !== 1) {
        const root = MeshBuilder.CreateBox(`streamed-${slot}`, {}, f.scene);
        // Distinct Materials so each streamed consumer compiles its own shader unit.
        root.material = new StandardMaterial(`streamed-mat-${slot}`, f.scene);
        f.binding.meshes.set(slot, root);
        f.binding.meshSorting.set(slot, { actorGuid: `streamed-${slot}` });
      }
      f.binding.slotAnimLoads!.set(slot, Promise.resolve());
    }
    const assignmentReads = vi.spyOn(f.binding.meshSorting, "get");
    await prepareSceneStream(f.scene, f.binding, slots, f.options);
    expect(compile).toHaveBeenCalledTimes(slots.length);
    // Count work rather than elapsed time: rescanning all slots at every native
    // completion would exceed this generous linear budget even on a fast host.
    expect(assignmentReads.mock.calls.length).toBeLessThanOrEqual(slots.length * 16);
  });

  it.each([1, 2])("prepares slot %s again when its visual is replaced during a later shader wait, before acknowledging readiness", async (replacedSlot) => {
    const f = fixture();
    const next = MeshBuilder.CreateBox("second streamed mesh", {}, f.scene);
    const material = new StandardMaterial("second streamed material", f.scene);
    next.material = material;
    f.binding.meshes.set(2, next);
    f.binding.meshSorting.set(2, { actorGuid: "second" });
    const shader = deferred(), replacementShader = deferred();
    const compile = vi.spyOn(material, "forceCompilationAsync").mockReturnValue(shader.promise);
    const progress = vi.fn();
    const work = prepareSceneStream(f.scene, f.binding, [1, 2], { ...f.options, onProgress: progress });
    await vi.waitFor(() => expect(compile).toHaveBeenCalled());
    const replacement = MeshBuilder.CreateBox("replacement", {}, f.scene);
    replacement.material = new StandardMaterial("replacement", f.scene);
    const compileReplacement = vi.spyOn(replacement.material, "forceCompilationAsync").mockReturnValue(replacementShader.promise);
    f.binding.meshes.get(replacedSlot)!.dispose();
    f.binding.meshes.set(replacedSlot, replacement);
    f.binding.meshSorting.set(replacedSlot, { ...f.binding.meshSorting.get(replacedSlot)! });
    shader.resolve();
    await vi.waitFor(() => expect(compileReplacement).toHaveBeenCalledWith(replacement));
    expect(progress).not.toHaveBeenCalledWith(sceneResourceProgress("firstFrame"));
    replacementShader.resolve();
    await work;
    expect(progress).toHaveBeenLastCalledWith(sceneResourceProgress("firstFrame"));
  });

  it("does not hold the Scene for an actor whose visual changes on every pass", async () => {
    const f = fixture();
    f.compile.mockImplementation(async () => { f.binding.meshSorting.set(1, { actorGuid: "streamed" }); });
    await prepareSceneStream(f.scene, f.binding, [1], f.options);
    expect(f.compile.mock.calls.length).toBeGreaterThan(1);
  });
});
