import { afterEach, describe, expect, it, vi } from "vitest";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTarget } from "@babylonjs/core/Morph/morphTarget";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { SpotLight } from "@babylonjs/core/Lights/spotLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Scene, ScenePerformancePriority } from "@babylonjs/core/scene";
import { ThinEngine } from "@babylonjs/core/Engines/thinEngine";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
// Registers thin instances, which the fixture adds.
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { installTimerClock } from "./virtual-clock-test-fixtures";
import {
  applyEditorMaterialFreeze,
  isMeshFrameReady,
  isSceneFrameReady,
  markSceneReadinessDirty,
  materialLibraryAssetGuid,
  onSceneReadinessDirty,
  prewarmSceneMaterials,
  SCENE_DRIVER_COMPILE_TIMEOUT_MS,
  SCENE_SHADER_WARM_CONCURRENCY,
  SCENE_SHADER_WARM_TIMEOUT_MS,
  withMeshProbePass,
} from "./scene-perf";
import { probeVariantSwaps, toleratedInSteadyFrames } from "./variant-swaps";

it("notifies readiness-dirty listeners per scene until unsubscribed", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const sibling = new Scene(engine);
  const listener = vi.fn();
  const off = onSceneReadinessDirty(scene, listener);
  onSceneReadinessDirty(scene, listener);
  markSceneReadinessDirty(sibling);
  expect(listener).not.toHaveBeenCalled();
  markSceneReadinessDirty(scene);
  expect(listener).toHaveBeenCalledTimes(1);
  off();
  markSceneReadinessDirty(scene);
  expect(listener).toHaveBeenCalledTimes(1);
  scene.dispose();
  sibling.dispose();
  engine.dispose();
});

describe("a Play scene's Materials (Babylon's Intermediate performance priority)", () => {
  it("watch the priority once however often their meshes are probed, and stop when disposed", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      scene.performancePriority = ScenePerformancePriority.Intermediate;
      scene.activeCamera = new UniversalCamera("camera", new Vector3(0, 0, -5), scene);
      const watchers = scene.onScenePerformancePriorityChangedObservable.observers;
      const unwatched = watchers.length;
      const meshes = [new PBRMaterial("painted", scene), new StandardMaterial("plain", scene)].map((material) => {
        const mesh = MeshBuilder.CreateBox(material.name, {}, scene);
        mesh.material = material;
        return mesh;
      });
      // The NullEngine's Effects are ready a task after their first probe.
      await vi.waitFor(() => { for (const mesh of meshes) expect(isMeshFrameReady(mesh)).toBe(true); });
      expect(watchers.length).toBe(unwatched + 2);
      const disposers = meshes.map((mesh) => mesh.material!.onDisposeObservable.observers.length);
      // Every probe runs the Material's whole readiness pass: a frame's probes of a steady scene register nothing more.
      for (let probe = 0; probe < 4; probe += 1) for (const mesh of meshes) expect(isMeshFrameReady(mesh)).toBe(true);
      expect(watchers.length).toBe(unwatched + 2);
      expect(meshes.map((mesh) => mesh.material!.onDisposeObservable.observers.length)).toEqual(disposers);
      meshes[0]!.material!.dispose();
      // Babylon takes a removed observer out of the list a task later.
      await vi.waitFor(() => expect(watchers.length).toBe(unwatched + 1));
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("unfreeze at each priority change and freeze again once ready", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      scene.performancePriority = ScenePerformancePriority.Intermediate;
      const mesh = MeshBuilder.CreateBox("crate", {}, scene);
      const material = mesh.material = new PBRMaterial("painted", scene);
      for (let round = 0; round < 2; round += 1) {
        // Within one render id Babylon answers from its cache, without the pass that freezes.
        scene.incrementRenderId();
        expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true);
        expect(material.isFrozen).toBe(true);
        scene.performancePriority = ScenePerformancePriority.BackwardCompatible;
        expect(material.isFrozen).toBe(false);
        scene.performancePriority = ScenePerformancePriority.Intermediate;
      }
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

it("stops asking a compiled Material that is disposed while its compilation is awaited", async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const mesh = MeshBuilder.CreateBox("part", {}, scene);
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument(), { functions: {} });
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "compiled" });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    await compiled.ready;
    vi.useFakeTimers();
    const done = vi.fn();
    // Babylon asks again every 16 ms until the mesh's variant is ready. Its owner (a thumbnail's Material library)
    // may dispose the Material first: a disposed NodeMaterial's readiness reads state its disposal cleared.
    // The driver is the external boundary: the variant is still compiling when Babylon first asks.
    vi.spyOn(compiled.material, "isReadyForSubMesh").mockReturnValueOnce(false);
    compiled.material.forceCompilation(mesh, done);
    expect(done).not.toHaveBeenCalled();
    compiled.material.dispose();
    expect(() => vi.advanceTimersByTime(64)).not.toThrow();
    expect(done).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    scene.dispose();
    engine.dispose();
  }
});

describe("applyEditorMaterialFreeze", () => {
  const engines: NullEngine[] = [];

  afterEach(() => {
    while (engines.length > 0) {
      engines.pop()?.dispose();
    }
  });

  it("skips particle-domain NodeMaterials and unnamed helpers", () => {
    const engine = new NullEngine();
    engines.push(engine);
    const scene = new Scene(engine);
    const particle = new NodeMaterial("material:fx-1", scene, {
      emitComments: false,
    });
    particle.mode = NodeMaterialModes.Particle;
    const helper = new NodeMaterial("preview-tmp", scene, { emitComments: false });
    applyEditorMaterialFreeze(scene, new Set());
    expect(particle.isFrozen).toBe(false);
    expect(helper.isFrozen).toBe(false);
    expect(materialLibraryAssetGuid(particle)).toBe("fx-1");
    expect(materialLibraryAssetGuid(helper)).toBeNull();
    scene.dispose();
  });
});

describe("prewarmSceneMaterials", () => {
  it("warms each consumer in the variants Babylon draws it with", async () => {
    const engine = new NullEngine();
    // Babylon adds thin instances only where instanced arrays exist.
    engine.getCaps().instancedArrays = true;
    const scene = new Scene(engine);
    try {
      const first = MeshBuilder.CreateBox("static", {}, scene);
      const second = MeshBuilder.CreateBox("instanced", {}, scene);
      const thin = MeshBuilder.CreateBox("thin", {}, scene);
      const empty = new Mesh("empty", scene);
      first.material = second.material = thin.material = empty.material = new PBRMaterial("shared", scene);
      second.createInstance("copy");
      thin.thinInstanceAdd(Matrix.Identity());
      expect(thin.hasThinInstances).toBe(true);
      const compile = vi.spyOn(first.material, "forceCompilationAsync").mockResolvedValue();
      await prewarmSceneMaterials(scene);
      expect(compile).toHaveBeenCalledWith(first);
      expect(compile).toHaveBeenCalledWith(second);
      expect(compile).toHaveBeenCalledWith(second, { useInstances: true });
      // Thin instances draw only instanced, and a mesh without vertices draws nothing.
      expect(compile).toHaveBeenCalledWith(thin, { useInstances: true });
      expect(compile).not.toHaveBeenCalledWith(thin);
      expect(compile.mock.calls.filter(([mesh]) => mesh === empty)).toEqual([]);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("names the Material and mesh when a shader compile rejects with the bare log", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const mesh = MeshBuilder.CreateBox("crate", {}, scene);
      const material = mesh.material = new PBRMaterial("painted", scene);
      // Babylon's forceCompilationAsync rejects with the shader log itself, a string.
      const log = "FRAGMENT SHADER ERROR: 0:7: syntax error";
      vi.spyOn(material, "forceCompilationAsync").mockRejectedValue(log);
      const failure: unknown = await prewarmSceneMaterials(scene).then(() => null, (error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe(`Shader compilation failed for "painted" for "crate": ${log}`);
      expect((failure as Error).cause).toBe(log);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("rejects a ready world frame while its shadow render target is unready", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const light = new SpotLight("shadow", Vector3.Zero(), Vector3.Down(), 1, 1, scene);
      const generator = new ShadowGenerator(256, light);
      const ready = vi.spyOn(generator.getShadowMap()!, "isReadyForRendering").mockReturnValue(false);
      expect(isSceneFrameReady(scene)).toBe(false);
      ready.mockReturnValue(true);
      expect(isSceneFrameReady(scene)).toBe(true);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("waits for an unready particle system and its preparation's readiness check at a load, not in a steady frame", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const system = new ParticleSystem("spawned effect", 16, scene);
      const ready = vi.spyOn(system, "isReady").mockReturnValue(false);
      const preparing = toleratedInSteadyFrames({ isReady: () => false });
      scene.addIsReadyCheck(preparing);
      // A load, a presentation: the probe waits for it.
      expect(isSceneFrameReady(scene)).toBe(false);
      // A world view's steady frame: Babylon draws nothing for it until it is ready, and the world keeps presenting.
      expect(probeVariantSwaps(true, () => isSceneFrameReady(scene))).toBe(true);
      // Another owner's readiness check still holds a steady frame.
      const other = { isReady: () => false };
      scene.addIsReadyCheck(other);
      expect(probeVariantSwaps(true, () => isSceneFrameReady(scene))).toBe(false);
      scene.removeIsReadyCheck(other);
      scene.removeIsReadyCheck(preparing);
      ready.mockReturnValue(true);
      expect(isSceneFrameReady(scene)).toBe(true);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("probes shadow readiness in its own floating-origin scene after another scene is created", () => {
    const engine = new NullEngine();
    vi.spyOn(engine, "supportsUniformBuffers", "get").mockReturnValue(true);
    vi.spyOn(engine, "getCreationOptions").mockReturnValue({ useLargeWorldRendering: true });
    const scene = new Scene(engine);
    scene.activeCamera = new UniversalCamera("editor", new Vector3(2000, 3, -10), scene);
    const light = new SpotLight("shadow", new Vector3(2000, 5, 0), Vector3.Down(), 1, 1, scene);
    new ShadowGenerator(256, light);
    // A newly mounted helper/preview owns Babylon's global floating-origin
    // context but has never rendered, so it has no view/projection matrices.
    const sibling = new Scene(engine);
    try {
      expect(() => isSceneFrameReady(scene)).not.toThrow();
    } finally {
      sibling.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("ignores unrelated cached effects while an owned material effect still blocks presentation", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const sibling = new Scene(engine);
    const shader = {
      vertexSource: "attribute vec3 position; void main() { gl_Position = vec4(position, 1.0); }",
      fragmentSource: "precision highp float; void main() { gl_FragColor = vec4(1.0); }",
    };
    try {
      const unrelated = engine.createEffect(shader, ["position"], [], [], "#define PREVIEW");
      vi.spyOn(unrelated, "isReady").mockReturnValue(false);
      // NullEngine bypasses the cache; use the installed WebGL cache traversal.
      vi.spyOn(engine, "areAllEffectsReady").mockImplementation(() => ThinEngine.prototype.areAllEffectsReady.call(engine));
      expect(engine.areAllEffectsReady()).toBe(false);
      expect(scene.isReady()).toBe(false);
      expect(isSceneFrameReady(scene)).toBe(true);

      const mesh = MeshBuilder.CreateBox("owned", {}, scene);
      const material = new ShaderMaterial("owned", scene, shader, { attributes: ["position"], uniforms: [] });
      material.checkReadyOnEveryCall = true;
      mesh.material = material;
      material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!);
      const effect = mesh.subMeshes[0]!.effect!;
      const ownReady = vi.spyOn(effect, "isReady").mockReturnValue(false);
      expect(isSceneFrameReady(scene)).toBe(false);
      ownReady.mockReturnValue(true);
      expect(isSceneFrameReady(scene)).toBe(true);
      expect(engine.areAllEffectsReady()).toBe(false);
    } finally {
      sibling.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it.each([PBRMaterial, StandardMaterial])("waits for a requested hot-swap variant on a frozen %s without waiting for another scene's effect", async (MaterialType) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.activeCamera = new UniversalCamera("camera", new Vector3(0, 2, -10), scene);
    engine.currentRenderPassId = scene.activeCamera.renderPassId;
    new HemisphericLight("fill", Vector3.Up(), scene);
    const mesh = MeshBuilder.CreateBox("owned", {}, scene);
    const material = new MaterialType("owned", scene);
    mesh.material = material;
    try {
      await material.forceCompilationAsync(mesh);
      expect(isSceneFrameReady(scene)).toBe(true);
      const previous = mesh.subMeshes[0]!.effect!;
      material.freeze();
      scene.incrementRenderId();
      expect(mesh.isReady(true)).toBe(true);
      const onBind = vi.fn();
      mesh.onBeforeBindObservable.add(onBind);
      const unrelated = engine.createEffect({
        vertexSource: "attribute vec3 position; void main() { gl_Position = vec4(position, 1.0); }",
        fragmentSource: "precision highp float; void main() { gl_FragColor = vec4(1.0); }",
      }, ["position"], [], [], "#define UNRELATED_PREVIEW");
      vi.spyOn(unrelated, "isReady").mockReturnValue(false);
      vi.spyOn(engine, "areAllEffectsReady").mockImplementation(() => ThinEngine.prototype.areAllEffectsReady.call(engine));

      // NullEngine completes GPU compilation synchronously. Delay that boundary
      // while keeping real material defines, hot swapping and draw wrappers.
      let compiled = false;
      const delayed = new WeakSet<Effect>();
      const createEffect = engine.createEffect.bind(engine);
      vi.spyOn(engine, "createEffect").mockImplementation((...args) => {
        const effect = createEffect(...args);
        if (effect !== previous && !delayed.has(effect)) {
          delayed.add(effect);
          const isReady = effect.isReady.bind(effect);
          vi.spyOn(effect, "isReady").mockImplementation(() => compiled && isReady());
        }
        return effect;
      });
      new SpotLight("new light", new Vector3(0, 3, -2), Vector3.Down(), 1, 1, scene);
      // A settings update can request a new variant within the same scene frame.
      expect(mesh.isReady(true)).toBe(true); // Babylon can still draw the old variant.
      expect(mesh.subMeshes[0]!.effect).toBe(previous);
      expect(isSceneFrameReady(scene)).toBe(false);
      expect(material.allowShaderHotSwapping).toBe(true);
      expect(material.checkReadyOnEveryCall).toBe(false);
      expect(material.isFrozen).toBe(true);
      // The probe waits without replacing the drawn Effect: a native draw binds the previous, ready variant,
      // never the one still compiling.
      expect(mesh.subMeshes[0]!.effect).toBe(previous);
      expect(mesh.isReady(true)).toBe(true);
      scene.render();
      expect(onBind).toHaveBeenCalledTimes(1);
      expect(mesh.subMeshes[0]!.effect).toBe(previous);
      // Inside a world view's steady frame the same mesh is ready, drawing its previous Effect meanwhile.
      expect(probeVariantSwaps(true, () => isSceneFrameReady(scene))).toBe(true);
      compiled = true;
      expect(isSceneFrameReady(scene)).toBe(true);
      expect(mesh.subMeshes[0]!.effect).not.toBe(previous);
      expect(mesh.subMeshes[0]!.effect!.defines).toContain("#define SPOTLIGHT1");
      scene.render();
      expect(onBind).toHaveBeenCalledTimes(2);
      expect(engine.areAllEffectsReady()).toBe(false);
      const failure = new Error("material probe failed");
      vi.spyOn(material, "isReadyForSubMesh").mockImplementationOnce(() => { throw failure; });
      expect(() => isSceneFrameReady(scene)).toThrow(failure);
      expect(material.allowShaderHotSwapping).toBe(true);
      expect(material.checkReadyOnEveryCall).toBe(false);
      expect(material.isFrozen).toBe(true);
    } finally {
      vi.restoreAllMocks();
      scene.dispose();
      engine.dispose();
    }
  });

  it.each([PBRMaterial, StandardMaterial])("waits for lazily activated morph shaders on %s before presenting", async (MaterialType) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    scene.activeCamera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    engine.currentRenderPassId = scene.activeCamera.renderPassId;
    const mesh = MeshBuilder.CreateBox("morphed", {}, scene);
    const material = new MaterialType("receiver", scene); mesh.material = material;
    const manager = new MorphTargetManager(scene); mesh.morphTargetManager = manager;
    const target = MorphTarget.FromMesh(mesh, "pose", 0); manager.addTarget(target);
    try {
      await material.forceCompilationAsync(mesh);
      expect(isSceneFrameReady(scene)).toBe(true);
      const previous = mesh.subMeshes[0]!.effect!;
      let compiled = false;
      const delayed = new WeakSet<Effect>();
      const createEffect = engine.createEffect.bind(engine);
      vi.spyOn(engine, "createEffect").mockImplementation((...args) => {
        const effect = createEffect(...args);
        if (effect !== previous && !delayed.has(effect)) {
          delayed.add(effect);
          const ready = effect.isReady.bind(effect);
          vi.spyOn(effect, "isReady").mockImplementation(() => compiled && ready());
        }
        return effect;
      });
      target.influence = 1;
      // No bind/draw or manager getter should be necessary to invalidate the
      // old no-morph variant before the strict presentation gate examines it.
      expect(isSceneFrameReady(scene)).toBe(false);
      compiled = true;
      expect(isSceneFrameReady(scene)).toBe(true);
      expect(mesh.subMeshes[0]!.effect).not.toBe(previous);
      expect(mesh.subMeshes[0]!.effect!.defines).toContain("#define MORPHTARGETS");
      expect(material.allowShaderHotSwapping).toBe(true);
    } finally { vi.restoreAllMocks(); scene.dispose(); engine.dispose(); }
  });

  it("restores shared render state when a PCF shadow readiness callback throws", () => {
    const engine = new NullEngine();
    engine._features.supportShadowSamplers = true;
    vi.spyOn(engine, "supportsUniformBuffers", "get").mockReturnValue(true);
    vi.spyOn(engine, "getCreationOptions").mockReturnValue({ useLargeWorldRendering: true });
    const scene = new Scene(engine);
    const camera = scene.activeCamera = new UniversalCamera("world", new Vector3(2000, 3, -10), scene);
    scene.render();
    const sceneUbo = scene.getSceneUniformBuffer();
    const view = Array.from(scene.getViewMatrix().asArray());
    const projection = Array.from(scene.getProjectionMatrix().asArray());
    const light = new SpotLight("shadow", new Vector3(2000, 5, 0), Vector3.Down(), 1, 1, scene);
    const generator = new ShadowGenerator(256, light);
    generator.usePercentageCloserFiltering = true;
    const mesh = MeshBuilder.CreateBox("caster", {}, scene);
    // GPU compilation is unavailable in NullEngine; preserve the actual RTT lifecycle.
    vi.spyOn(mesh, "isReady").mockReturnValue(true);
    const map = generator.getShadowMap()!;
    map.renderList = [mesh];
    const failure = new Error("shadow readiness failed");
    map.customIsReadyFunction = () => {
      expect(engine.getColorWrite()).toBe(false);
      expect(scene.getSceneUniformBuffer()).not.toBe(sceneUbo);
      throw failure;
    };
    const sibling = new Scene(engine);
    sibling.activeCamera = new UniversalCamera("sibling", new Vector3(0, 4, -8), sibling);
    const previousScene = FloatingOriginCurrentScene.getScene;
    FloatingOriginCurrentScene.eyeAtCamera = false;
    const viewport = new Viewport(0.2, 0.1, 0.5, 0.7);
    engine.setViewport(viewport);
    engine.currentRenderPassId = 42;
    engine.setColorWrite(true);
    try {
      expect(() => isSceneFrameReady(scene)).toThrow(failure);
      expect(engine.getColorWrite()).toBe(true);
      expect(engine.currentRenderPassId).toBe(42);
      expect(engine.currentViewport).toEqual(viewport);
      expect(scene.activeCamera).toBe(camera);
      expect(scene.getSceneUniformBuffer()).toBe(sceneUbo);
      expect(Array.from(scene.getViewMatrix().asArray())).toEqual(view);
      expect(Array.from(scene.getProjectionMatrix().asArray())).toEqual(projection);
      expect(FloatingOriginCurrentScene.getScene).toBe(previousScene);
      expect(FloatingOriginCurrentScene.eyeAtCamera).toBe(false);
      sibling.onBeforeRenderObservable.add(() => { expect(engine.getColorWrite()).toBe(true); });
      expect(() => sibling.render()).not.toThrow();
    } finally {
      sibling.dispose();
      scene.dispose();
      engine.dispose();
    }
  });

  it("fails readiness when compilation times out and stops the late warm continuation", async () => {
    vi.useFakeTimers();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const mesh = MeshBuilder.CreateBox("warm-mesh", {}, scene);
    mesh.material = scene.defaultMaterial;
    let finishCompile!: () => void;
    vi.spyOn(scene.defaultMaterial, "forceCompilationAsync").mockReturnValue(
      new Promise((resolve) => { finishCompile = resolve; }),
    );
    // Queued behind the stuck unit: the same Material compiles one unit at a time.
    const next = MeshBuilder.CreateBox("next-mesh", {}, scene);
    next.material = scene.defaultMaterial;
    const compile = vi.mocked(scene.defaultMaterial.forceCompilationAsync);
    const done = prewarmSceneMaterials(scene);
    const rejected = expect(done).rejects.toThrow(
      'Scene shaders did not become ready before the loading deadline. Stalled compiling "default material" for "warm-mesh" after 0 compiled variants.',
    );
    await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS);
    await rejected;
    finishCompile();
    await vi.advanceTimersByTimeAsync(0);
    expect(compile.mock.calls.map(([mesh]) => mesh.name)).toEqual(["warm-mesh"]);
    scene.dispose();
    engine.dispose();
    vi.useRealTimers();
  });

  it("measures compile stalls per variant so a slow host that keeps progressing stays in budget", async () => {
    vi.useFakeTimers();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const perVariant = SCENE_SHADER_WARM_TIMEOUT_MS / 2;
    const compiles: string[] = [];
    // More distinct variants than SCENE_SHADER_WARM_CONCURRENCY: batches run back-to-back beyond the per-variant budget.
    const total = SCENE_SHADER_WARM_CONCURRENCY * 3;
    for (let index = 0; index < total; index++) {
      const mesh = MeshBuilder.CreateBox(`slow-mesh-${index}`, {}, scene);
      const material = new PBRMaterial(`slow-material-${index}`, scene);
      vi.spyOn(material, "forceCompilationAsync").mockImplementation(
        (target) => new Promise((resolve) => setTimeout(() => { compiles.push(target.name); resolve(); }, perVariant)),
      );
      mesh.material = material;
    }
    let settled: "ready" | "failed" | null = null;
    const done = prewarmSceneMaterials(scene).then(() => { settled = "ready"; }, () => { settled = "failed"; });
    await vi.advanceTimersByTimeAsync(perVariant * 3);
    await done;
    expect(compiles).toHaveLength(total);
    expect(perVariant * 3).toBeGreaterThan(SCENE_SHADER_WARM_TIMEOUT_MS);
    expect(settled).toBe("ready");
    scene.dispose();
    engine.dispose();
    vi.useRealTimers();
  });

  describe("a compile in flight on the driver", () => {
    /** One unit whose effect stays pending on the driver until `finish()`. */
    function pendingUnit(parallel: boolean) {
      vi.useFakeTimers();
      const engine = new NullEngine();
      if (parallel) engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
      const scene = new Scene(engine);
      const mesh = MeshBuilder.CreateBox("water-mesh", {}, scene);
      const material = new PBRMaterial("water-material", scene);
      mesh.material = material;
      let compiled = false;
      (engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects["water-effect"] =
        { isReady: () => compiled, getCompilationError: () => "" };
      let finish!: () => void;
      vi.spyOn(material, "forceCompilationAsync").mockImplementation(
        () => new Promise<void>((resolve) => { finish = () => { compiled = true; resolve(); }; }),
      );
      const settled: { value: "ready" | Error | null } = { value: null };
      const done = prewarmSceneMaterials(scene).then(() => { settled.value = "ready"; }, (error: Error) => { settled.value = error; });
      return { settled, done, finish: () => finish(), dispose: () => { scene.dispose(); engine.dispose(); vi.useRealTimers(); } };
    }

    it("outlasts the stall budget while the driver compiles in parallel", async () => {
      const unit = pendingUnit(true);
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS * 3);
      expect(unit.settled.value).toBeNull();
      unit.finish();
      await unit.done;
      expect(unit.settled.value).toBe("ready");
      unit.dispose();
    });

    it("still fails a driver compile that never completes", async () => {
      const unit = pendingUnit(true);
      await vi.advanceTimersByTimeAsync(SCENE_DRIVER_COMPILE_TIMEOUT_MS + SCENE_SHADER_WARM_TIMEOUT_MS * 2);
      await unit.done;
      expect(unit.settled.value).toEqual(expect.objectContaining({
        message: expect.stringContaining('Stalled compiling "water-material" for "water-mesh" after 0 compiled variants.'),
      }));
      unit.dispose();
    });

    it("fails at the stall budget on a driver without parallel compile", async () => {
      const unit = pendingUnit(false);
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS);
      await unit.done;
      expect(unit.settled.value).toBeInstanceOf(Error);
      unit.dispose();
    });
  });

  // A synchronous call held the thread past the stall budget without finishing a shader; the stall timer, due
  // meanwhile, fires late once the thread is free.
  it("starts a fresh window when a held gap makes the stall timer fire late, and still fails a stuck unit", async () => {
    const clock = installTimerClock();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const mesh = MeshBuilder.CreateBox("held-mesh", {}, scene);
    mesh.material = new PBRMaterial("held-material", scene);
    vi.spyOn(mesh.material, "forceCompilationAsync").mockReturnValue(new Promise(() => {}));
    let outcome: string | null = null;
    void prewarmSceneMaterials(scene).then(() => { outcome = "ready"; }, (error: Error) => { outcome = error.message; });
    try {
      clock.hold(15_000);
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(outcome).toBeNull();
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS);
      expect(outcome).toContain('Stalled compiling "held-material" for "held-mesh"');
    } finally {
      scene.dispose();
      engine.dispose();
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("compiles distinct variants of the same and different Materials concurrently up to the concurrency bound and restores allowShaderHotSwapping", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const started: string[] = [];
      const finish = new Map<string, () => void>();
      const unit = (mesh: AbstractMesh) => new Promise<void>((resolve) => {
        started.push(mesh.name);
        finish.set(mesh.name, resolve);
      });
      const shared = new PBRMaterial("shared", scene);
      shared.allowShaderHotSwapping = true;
      vi.spyOn(shared, "forceCompilationAsync").mockImplementation(unit);
      const sharedA = MeshBuilder.CreateBox("shared-a", {}, scene);
      sharedA.receiveShadows = true;
      sharedA.material = shared;
      const sharedB = MeshBuilder.CreateBox("shared-b", {}, scene);
      sharedB.receiveShadows = false;
      sharedB.material = shared;
      for (let index = 0; index < SCENE_SHADER_WARM_CONCURRENCY; index++) {
        const mesh = MeshBuilder.CreateBox(`own-${index}`, {}, scene);
        mesh.material = new PBRMaterial(`own-material-${index}`, scene);
        vi.spyOn(mesh.material, "forceCompilationAsync").mockImplementation(unit);
      }
      const done = prewarmSceneMaterials(scene);
      await vi.waitFor(() => expect(started).toHaveLength(SCENE_SHADER_WARM_CONCURRENCY));
      // Both variants of the shared Material start in parallel instead of serializing behind one another.
      expect(started).toContain("shared-a");
      expect(started).toContain("shared-b");
      expect(shared.allowShaderHotSwapping).toBe(false);
      // Completing one variant keeps hot-swapping disabled until the sibling variant also completes.
      finish.get("shared-a")!();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(shared.allowShaderHotSwapping).toBe(false);
      finish.get("shared-b")!();
      await vi.waitFor(() => expect(shared.allowShaderHotSwapping).toBe(true));
      for (;;) {
        const pending = [...finish].filter(([name]) => started.includes(name));
        if (pending.length === 0) break;
        for (const [name, resolve] of pending) { finish.delete(name); resolve(); }
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      await done;
      expect(shared.allowShaderHotSwapping).toBe(true);
      expect(new Set(started)).toEqual(new Set(["shared-a", "shared-b", ...Array.from({ length: SCENE_SHADER_WARM_CONCURRENCY }, (_, index) => `own-${index}`)]));
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });

  it("restores allowShaderHotSwapping when a parallel same-Material compile rejects or times out", async () => {
    vi.useFakeTimers();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const shared = new PBRMaterial("shared-timeout", scene);
      shared.allowShaderHotSwapping = true;
      vi.spyOn(shared, "forceCompilationAsync").mockReturnValue(new Promise(() => {}));
      const a = MeshBuilder.CreateBox("a", {}, scene);
      a.receiveShadows = true;
      a.material = shared;
      const b = MeshBuilder.CreateBox("b", {}, scene);
      b.receiveShadows = false;
      b.material = shared;
      const rejected = expect(prewarmSceneMaterials(scene)).rejects.toThrow("Stalled compiling");
      await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS);
      await rejected;
      expect(shared.allowShaderHotSwapping).toBe(true);
    } finally {
      scene.dispose();
      engine.dispose();
      vi.useRealTimers();
    }
  });

  it("names the stalled variant after earlier variants completed", async () => {
    vi.useFakeTimers();
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const quick = MeshBuilder.CreateBox("quick-mesh", {}, scene);
    quick.material = new PBRMaterial("quick-material", scene);
    vi.spyOn(quick.material, "forceCompilationAsync").mockResolvedValue();
    const stuck = MeshBuilder.CreateBox("stuck-mesh", {}, scene);
    stuck.material = new PBRMaterial("stuck-material", scene);
    vi.spyOn(stuck.material, "forceCompilationAsync").mockReturnValue(new Promise(() => {}));
    const rejected = expect(prewarmSceneMaterials(scene)).rejects.toThrow(
      'Stalled compiling "stuck-material" for "stuck-mesh" after 1 compiled variant.',
    );
    await vi.advanceTimersByTimeAsync(SCENE_SHADER_WARM_TIMEOUT_MS);
    await rejected;
    scene.dispose();
    engine.dispose();
    vi.useRealTimers();
  });

  it("deduplicates identical (Material, shader-variant) static meshes to one compile while compiling distinct variants", async () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const material = new PBRMaterial("wall", scene);
      const compile = vi.spyOn(material, "forceCompilationAsync").mockResolvedValue();
      for (let index = 0; index < 12; index++) {
        const box = MeshBuilder.CreateBox(`wall-${index}`, {}, scene);
        box.material = material;
      }
      // One mesh with a distinct shader flag must still compile separately (default receiveShadows is false).
      const shadowReceiver = MeshBuilder.CreateBox("wall-shadow", {}, scene);
      shadowReceiver.receiveShadows = true;
      shadowReceiver.material = material;
      const counts: Array<{ done: number; total: number }> = [];
      await prewarmSceneMaterials(scene, undefined, undefined, (count) => counts.push({ ...count }));
      expect(compile).toHaveBeenCalledTimes(2);
      expect(counts[0]).toEqual({ done: 0, total: 2 });
      expect(counts.at(-1)).toEqual({ done: 2, total: 2 });
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});

describe("withMeshProbePass", () => {
  it("deduplicates InstancedMesh probes per sourceMesh and renderPassId within a single pass", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const material = new StandardMaterial("instanced-mat", scene);
      const source = MeshBuilder.CreateBox("source", { size: 1 }, scene);
      source.material = material;
      const instances = Array.from({ length: 12 }, (_, index) => source.createInstance(`inst-${index}`));
      const spy = vi.spyOn(material, "isReadyForSubMesh");

      withMeshProbePass(() => {
        for (const inst of instances) expect(isMeshFrameReady(inst)).toBe(true);
      });
      expect(spy).toHaveBeenCalledTimes(1);

      // A different renderPassId inside the same pass must still probe once for that pass.
      spy.mockClear();
      withMeshProbePass(() => {
        engine.currentRenderPassId = 1;
        for (const inst of instances) expect(isMeshFrameReady(inst)).toBe(true);
        engine.currentRenderPassId = 2;
        for (const inst of instances) expect(isMeshFrameReady(inst)).toBe(true);
      });
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  });
});
