import { afterEach, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FrameGraphObjectRendererTask } from "@babylonjs/core/FrameGraph/Tasks/Rendering/objectRendererTask";
import type { FrameGraphTask } from "@babylonjs/core/FrameGraph/frameGraphTask";
import { FrameGraphClearTextureTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/clearTextureTask";
import { FrameGraphCopyToBackbufferColorTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToBackbufferColorTask";
import { RENDER_QUALITY_PROFILES } from "@haptic/core";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { MaterialLibrary } from "./material-library";
import { updateSceneRenderingSettings } from "./render-settings";
import { ScenePostProcessOwner } from "./scene-post-process-owner";
import { prepareScenePostProcessPlan } from "./scene-post-process-plan";
import { AREA_LIGHT_LOOKUP_BYTES } from "./area-light-resources";
import { syncSceneLighting } from "./scene-lighting";
import {
  createScenePostProcessGraph,
  type ScenePostProcessGraph,
} from "./scene-post-process-graph";
import {
  beginManagedRenderAllocation,
  limitManagedRenderBytes,
  managedRenderReservations,
} from "./managed-render-resources";
const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
  vi.restoreAllMocks();
});

function document(resource?: "sceneDepth" | "sceneNormal") {
  const doc = createDefaultMaterialDocument("Post-Process", "postProcess");
  doc.nodes.push(
    {
      id: "gain",
      type: "param.float",
      properties: { name: "Gain", value: [0.5] },
      position: { x: 0, y: 0 },
    },
    {
      id: "gain-mul",
      type: "math.multiply",
      properties: {},
      position: { x: 0, y: 0 },
    },
  );
  doc.edges = doc.edges.filter((edge) => edge.id !== "e-scene-output");
  doc.edges.push(
    {
      id: "scene-gain",
      sourceNodeId: "sceneColor",
      sourcePinId: "color",
      targetNodeId: "gain-mul",
      targetPinId: "a",
    },
    {
      id: "gain-value",
      sourceNodeId: "gain",
      sourcePinId: "out",
      targetNodeId: "gain-mul",
      targetPinId: "b",
    },
  );
  let output = "gain-mul";
  if (resource) {
    doc.nodes.push(
      {
        id: "buffer",
        type: `input.${resource}`,
        properties: {},
        position: { x: 0, y: 0 },
      },
      {
        id: "multiply",
        type: "math.multiply",
        properties: {},
        position: { x: 0, y: 0 },
      },
    );
    doc.edges.push({
      id: "uv",
      sourceNodeId: "screenUv",
      sourcePinId: "uv",
      targetNodeId: "buffer",
      targetPinId: "uv",
    });
    if (resource === "sceneNormal") {
      doc.nodes.push({
        id: "split",
        type: "vector.split",
        properties: {},
        position: { x: 0, y: 0 },
      });
      doc.edges.push({
        id: "normal-split",
        sourceNodeId: "buffer",
        sourcePinId: "normal",
        targetNodeId: "split",
        targetPinId: "value",
      });
    }
    doc.edges.push(
      {
        id: "buffer-mul",
        sourceNodeId: resource === "sceneDepth" ? "buffer" : "split",
        sourcePinId: resource === "sceneDepth" ? "depth" : "x",
        targetNodeId: "multiply",
        targetPinId: "a",
      },
      {
        id: "scene-mul",
        sourceNodeId: "gain-mul",
        sourcePinId: "out",
        targetNodeId: "multiply",
        targetPinId: "b",
      },
    );
    output = "multiply";
  }
  doc.edges.push({
    id: "out",
    sourceNodeId: output,
    sourcePinId: "out",
    targetNodeId: "output",
    targetPinId: "color",
  });
  return doc;
}
function host(bytes?: number) {
  const engine = new NullEngine({
    renderWidth: 16,
    renderHeight: 8,
    textureSize: 16,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  Object.assign(engine.getCaps(), {
    maxTextureSize: 4096,
    maxDrawBuffers: 4,
    drawBuffersExtension: true,
    depthTextureExtension: true,
    textureFloatRender: true,
    textureHalfFloatRender: true,
    blendFloat: true,
  });
  // Preserve native graph/material/texture ownership. NullEngine only lacks the
  // WebGL FrameGraph allocation and MRT layout boundaries.
  vi.spyOn(engine, "_createInternalTexture").mockImplementation(
    (size, options) => {
      const creation = typeof options === "object" ? options : {};
      const wrapper = engine.createRenderTargetTexture(size, {
        ...creation,
        generateDepthBuffer: false,
      });
      const texture = wrapper.texture!;
      texture.format = creation.format ?? Constants.TEXTUREFORMAT_RGBA;
      wrapper.dispose(true);
      return texture;
    },
  );
  vi.spyOn(engine, "createMultipleRenderTarget").mockImplementation((size) =>
    engine._createHardwareRenderTargetWrapper(true, false, size),
  );
  vi.spyOn(engine, "buildTextureLayout").mockImplementation((enabled) =>
    enabled.map((value, index) => (value ? 0x8ce0 + index : 0)),
  );
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -2), scene);
  scene.activeCamera = camera;
  // The Scene's light block holds its LTC tables from its first lighting sync; `bytes` is the room beside them.
  if (bytes !== undefined) {
    syncSceneLighting(scene);
    limitManagedRenderBytes(engine, AREA_LIGHT_LOOKUP_BYTES + bytes);
  }
  const library = new MaterialLibrary();
  const graph = new FrameGraph(scene);
  let owned: ScenePostProcessGraph | null = null;
  const callerTasks: FrameGraphTask[] = [];
  const disposeGraph = () => {
    owned?.disposeTasks();
    for (const task of callerTasks.splice(0)) task.dispose();
    graph.dispose();
  };
  const retire = async () => {
    disposeGraph();
    if (owned) {
      await owned.whenDisposed();
      await owned.releaseAfterGraphDisposal();
    }
  };
  cleanup.push(async () => {
    if (!engine.isDisposed) await retire();
    library.dispose();
    scene.dispose();
    engine.dispose();
  });
  const create = (
    plan: ReturnType<typeof prepareScenePostProcessPlan>,
    resolutionScale = 1,
  ) => {
    const result = createScenePostProcessGraph({
      frameGraph: graph,
      library,
      camera,
      width: 16,
      height: 8,
      plan,
      resolutionScale,
    });
    owned = result.owner ?? null;
    return result;
  };
  const connect = (owner: ScenePostProcessGraph) => {
    const mainClear = new FrameGraphClearTextureTask("Scene source", graph);
    mainClear.targetTexture = owner.sceneColorTexture;
    mainClear.depthTexture = owner.depthTexture;
    graph.addTask(mainClear);
    callerTasks.push(mainClear);
    for (const task of owner.geometryTasks) graph.addTask(task);
    const objects = new FrameGraphObjectRendererTask(
      "Scene surfaces",
      graph,
      scene,
    );
    objects.camera = camera;
    objects.objectList = { meshes: [], particleSystems: [] };
    objects.targetTexture = mainClear.outputTexture;
    objects.depthTexture = mainClear.outputDepthTexture;
    graph.addTask(objects);
    callerTasks.push(objects);
    for (const task of owner.postProcessTasks) graph.addTask(task);
    const present = new FrameGraphCopyToBackbufferColorTask("Present", graph);
    present.sourceTexture = owner.outputTexture;
    graph.addTask(present);
    callerTasks.push(present);
  };
  return {
    engine,
    scene,
    camera,
    graph,
    library,
    create,
    connect,
    retire,
    disposeGraph,
  };
}
function successful(
  result: ReturnType<typeof createScenePostProcessGraph>,
): ScenePostProcessGraph {
  expect(result.ok).toBe(true);
  expect(result.owner).toBeTruthy();
  return result.owner!;
}

it("creates no auxiliary resources or Material instances for a disabled stack", () => {
  const h = host(0);
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [{ id: "disabled", materialGuid: "unused", order: 0, enabled: false }],
    () => {
      throw new Error("Disabled document loaded");
    },
  );
  const declare = vi.spyOn(h.graph.textureManager, "createRenderTargetTexture");
  const acquire = vi.spyOn(h.library, "acquire");
  expect(h.create(plan)).toEqual({ ok: true, owner: null });
  expect(declare).not.toHaveBeenCalled();
  expect(acquire).not.toHaveBeenCalled();
  expect(managedRenderReservations(h.engine).reservedBytes).toBe(AREA_LIGHT_LOOKUP_BYTES);
});

it("rejects unsupported depth and a constrained replacement before declaring targets", () => {
  const h = host(1024);
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [{ id: "depth", materialGuid: "depth", order: 0, enabled: true }],
    () => document("sceneDepth"),
  );
  const declare = vi.spyOn(h.graph.textureManager, "createRenderTargetTexture");
  h.engine.getCaps().textureFloatRender = false;
  h.engine.getCaps().textureHalfFloatRender = false;
  expect(h.create(plan)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/float/),
  });
  h.engine.getCaps().textureHalfFloatRender = true;
  expect(h.create(plan)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/reservation/),
  });
  expect(declare).not.toHaveBeenCalled();
  expect(managedRenderReservations(h.engine).reservedBytes).toBe(AREA_LIGHT_LOOKUP_BYTES);
});

it("uses half-float scene depth where 32-bit float targets cannot blend", async () => {
  const h = host();
  // iPad: float targets render but EXT_float_blend is absent, so a blended
  // transparent draw into a 32-bit float geometry target is INVALID_OPERATION.
  h.engine.getCaps().blendFloat = false;
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [{ id: "depth", materialGuid: "depth", order: 0, enabled: true }],
    () => document("sceneDepth"),
  );
  const owner = successful(h.create(plan));
  h.connect(owner);
  await h.graph.buildAsync();
  const depth = h.graph.textureManager.getTextureFromHandle(
    owner.geometryTask!.geometryNormViewDepthTexture,
  )!;
  expect([depth.format, depth.type]).toEqual([Constants.TEXTUREFORMAT_R, Constants.TEXTURETYPE_HALF_FLOAT]);
  await h.retire();
});

it("shares one demanded geometry set and isolated Z, reconciles every output, and scales only opted-in passes", async () => {
  const h = host();
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [
      {
        id: "normal",
        materialGuid: "normal",
        enabled: true,
        order: 2,
        scalable: true,
      },
      { id: "depth", materialGuid: "depth", enabled: true, order: 0 },
    ],
    (guid) => document(guid === "depth" ? "sceneDepth" : "sceneNormal"),
  );
  const owner = successful(h.create(plan, 0.5));
  // 3 full-resolution RGBA8 targets (scene, normal, first pass), 2 Z targets,
  // R32F normalized depth, and one 8x4 RGBA8 scalable output.
  expect(managedRenderReservations(h.engine).pendingBytes).toBe(3200);
  expect(owner.geometryTask!.textureDescriptions).toHaveLength(2);
  expect(owner.geometryTask!.depthTexture).not.toBe(owner.depthTexture);
  expect(h.graph.tasks).toEqual([]); // Caller controls ordering around surfaces.
  h.connect(owner);
  await h.graph.buildAsync();
  owner.reconcile();
  const textures = h.graph.textureManager;
  expect(
    textures.getTextureDescription(owner.sceneColorTexture).options.types,
  ).toEqual([Constants.TEXTURETYPE_UNSIGNED_BYTE]);
  expect(
    textures.getTextureDescription(owner.postProcessTasks[0]!.outputTexture)
      .size,
  ).toEqual({ width: 16, height: 8 });
  expect(textures.getTextureDescription(owner.outputTexture).size).toEqual({
    width: 8,
    height: 4,
  });
  const normalizedDepth = textures.getTextureFromHandle(
    owner.geometryTask!.geometryNormViewDepthTexture,
  )!;
  // One channel: Scene Depth reads red alone.
  expect([normalizedDepth.format, normalizedDepth.type]).toEqual([
    Constants.TEXTUREFORMAT_R,
    Constants.TEXTURETYPE_FLOAT,
  ]);
  const totals = managedRenderReservations(h.engine);
  expect(totals.pendingBytes).toBe(0);
  // Beside the light block's LTC tables, which the Scene holds while the block exists.
  expect(totals.categoryBytes.areaLight).toBe(AREA_LIGHT_LOOKUP_BYTES);
  expect(totals.reservedBytes - AREA_LIGHT_LOOKUP_BYTES).toBeLessThanOrEqual(3200);
  // R32F depth (4 B) and RGBA8 normal (4 B) over 16 × 8 pixels.
  expect(totals.categoryBytes.geometry).toBe(1024);
  expect(totals.categoryBytes.depth).toBe(1024);
  expect(() => owner.releaseAfterGraphDisposal()).toThrow(/Dispose/);
  await h.retire();
  // The graph's targets go with it; the LTC tables stay with the Scene.
  expect(managedRenderReservations(h.engine).reservedBytes).toBe(AREA_LIGHT_LOOKUP_BYTES);
});

it("keeps duplicate entry parameters independent and resets the saved value without an asset mutation", async () => {
  const h = host();
  const source = document();
  const before = structuredClone(source);
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [
      {
        id: "first",
        materialGuid: "same",
        enabled: true,
        order: 0,
        parameters: { Gain: { kind: "float", value: 0.25 } },
      },
      { id: "second", materialGuid: "same", enabled: true, order: 1 },
    ],
    () => source,
  );
  const owner = successful(h.create(plan));
  h.connect(owner);
  await h.graph.buildAsync();
  owner.reconcile();
  expect(owner.geometryTask).toBeNull();
  expect(owner.geometryTasks).toEqual([]);
  expect(
    owner.setParameter("first", "Gain", { kind: "float", value: 0.75 }),
  ).toBe(true);
  expect(owner.getParameter("first", "Gain")).toEqual({
    kind: "float",
    value: 0.75,
  });
  expect(owner.getParameter("second", "Gain")).toEqual({
    kind: "float",
    value: 0.5,
  });
  expect(owner.resetParameter("first", "Gain")).toBe(true);
  expect(owner.getParameter("first", "Gain")).toEqual({
    kind: "float",
    value: 0.25,
  });
  expect(
    owner.setParameter("missing", "Gain", { kind: "float", value: 0.2 }),
  ).toBe(false);
  expect(source).toEqual(before);
  owner.disposeTasks();
  expect(owner.setParameter("first", "Gain", { kind: "float", value: 1 })).toBe(
    false,
  );
  expect(owner.getParameter("first", "Gain")).toBeNull();
});

it("retains a failed actual allocation's reservation until the caller disposes the partial graph", async () => {
  const h = host(2048);
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [{ id: "one", materialGuid: "one", enabled: true, order: 0 }],
    () => document(),
  );
  const allocate = h.engine._createInternalTexture;
  vi.spyOn(h.engine, "_createInternalTexture").mockImplementationOnce(
    (size, options, ...rest) =>
      allocate.call(h.engine, { width: 64, height: 8 }, options, ...rest),
  );
  const owner = successful(h.create(plan));
  h.connect(owner);
  await h.graph.buildAsync();
  expect(() => owner.reconcile()).toThrow(/reserved peak/);
  expect(managedRenderReservations(h.engine)).toMatchObject({
    pendingBytes: 1536,
    resourceBytes: AREA_LIGHT_LOOKUP_BYTES,
  });
  expect(beginManagedRenderAllocation(h.engine, 513)).toBeUndefined();
  await h.retire();
  expect(managedRenderReservations(h.engine).reservedBytes).toBe(AREA_LIGHT_LOOKUP_BYTES);
});

it("retains a partial construction owner and refuses a stale plan without allocations", async () => {
  const h = host();
  const source = document();
  const plan = prepareScenePostProcessPlan(
    h.scene,
    h.library,
    [{ id: "one", materialGuid: "one", enabled: true, order: 0 }],
    () => source,
  );
  const original = h.graph.textureManager.createRenderTargetTexture.bind(
    h.graph.textureManager,
  );
  const declare = vi
    .spyOn(h.graph.textureManager, "createRenderTargetTexture")
    .mockImplementationOnce((...args) => original(...args))
    .mockImplementationOnce(() => {
      throw new Error("Backend declaration failed");
    });
  const failed = h.create(plan);
  expect(failed).toMatchObject({
    ok: false,
    reason: "Backend declaration failed",
  });
  expect(failed.owner).toBeTruthy();
  expect(managedRenderReservations(h.engine).pendingBytes).toBe(1536);
  await h.retire();
  expect(managedRenderReservations(h.engine).reservedBytes).toBe(0);
  declare.mockRestore();
  const other = host();
  // Documents are replaced, never edited in place: the entry now holds an edited copy its plan no longer matches.
  const stale = plan.entries[0]!;
  plan.entries[0] = {
    ...stale,
    document: {
      ...stale.document,
      nodes: stale.document.nodes.map((node) =>
        node.id === "gain" ? { ...node, properties: { ...node.properties, value: [0.9] } } : node),
    },
  };
  const changed = vi.spyOn(
    other.graph.textureManager,
    "createRenderTargetTexture",
  );
  expect(other.create(plan)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/plan changed/),
  });
  expect(changed).not.toHaveBeenCalled();
});

it.each(["released", "uncertain"] as const)(
  "retains the graph reservation through %s task retirement independently of GPU frame drain",
  async (outcome) => {
    const h = host(2048);
    const plan = prepareScenePostProcessPlan(
      h.scene,
      h.library,
      [{ id: "one", materialGuid: "one", enabled: true, order: 0 }],
      () => document(),
    );
    const owner = successful(h.create(plan));
    h.connect(owner);
    await h.graph.buildAsync();
    owner.reconcile();
    const task = owner.postProcessTasks[0]!;
    const nativeRetirement = task.whenDisposed.bind(task);
    const nativeRelease = task.whenReleased.bind(task);
    let resolveNative!: () => void;
    let rejectNative!: (error: Error) => void;
    const native = new Promise<void>((resolve, reject) => {
      resolveNative = resolve;
      rejectNative = reject;
    });
    let confirmRelease!: () => void;
    const confirmed = new Promise<void>((resolve) => {
      confirmRelease = resolve;
    });
    // Keep the real task disposal, but control its asynchronous native boundary.
    vi.spyOn(task, "whenDisposed").mockImplementation(() =>
      nativeRetirement().then(() => native),
    );
    vi.spyOn(task, "whenReleased").mockImplementation(() =>
      nativeRelease().then(() => confirmed),
    );
    h.disposeGraph();
    const cpu = owner.whenDisposed();
    const actual = owner.whenReleased();
    const gpu = owner.releaseAfterGraphDisposal();
    void cpu.catch(() => {});
    void gpu.catch(() => {});
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      h.engine.endFrame();
      expect(managedRenderReservations(h.engine).reservedBytes).toBeGreaterThan(
        0,
      );
      expect(beginManagedRenderAllocation(h.engine, 2048)).toBeUndefined();
      if (outcome === "uncertain") {
        rejectNative(new Error("Native retirement deadline"));
        await expect(cpu).rejects.toThrow("Native retirement deadline");
        h.engine.endFrame();
        expect(
          managedRenderReservations(h.engine).reservedBytes,
        ).toBeGreaterThan(0);
        expect(beginManagedRenderAllocation(h.engine, 2048)).toBeUndefined();
      } else {
        resolveNative();
        await cpu;
      }
      confirmRelease();
      await actual;
      expect(managedRenderReservations(h.engine).reservedBytes).toBeGreaterThan(
        0,
      );
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      h.engine.endFrame();
      await gpu;
      expect(managedRenderReservations(h.engine).reservedBytes).toBe(AREA_LIGHT_LOOKUP_BYTES);
    } finally {
      resolveNative();
      confirmRelease();
      h.engine.dispose();
    }
  },
);

it.each([["halved", true], ["gain-mul", false]] as const)("follows a quality level in the graph it has, unless that level reads other scene buffers (Low gives %s)", async (low, inPlace) => {
  const h = host();
  /** Low gives `low` in place of the color that reads the Scene Depth. */
  const switched = (): MaterialDocument => {
    const doc = document("sceneDepth"), output = doc.edges.find((edge) => edge.targetNodeId === "output")!;
    doc.nodes.push({ id: "switch", type: "logic.qualitySwitch", properties: {}, position: { x: 0, y: 0 } },
      { id: "halved", type: "math.saturate", properties: {}, position: { x: 0, y: 0 } });
    doc.edges = [...doc.edges.filter((edge) => edge !== output),
      { ...output, id: "full", targetNodeId: "switch", targetPinId: "default" }, { ...output, id: "full-halved", targetNodeId: "halved", targetPinId: "value" },
      { id: "low", sourceNodeId: low, sourcePinId: "out", targetNodeId: "switch", targetPinId: "low" },
      { ...output, id: "switched", sourceNodeId: "switch", sourcePinId: "out" }];
    return doc;
  };
  updateSceneRenderingSettings(h.scene, { quality: RENDER_QUALITY_PROFILES.high });
  const stack = new ScenePostProcessOwner({ scene: h.scene, camera: h.scene.activeCamera!, library: h.library, documentFor: () => switched(),
    stack: [{ id: "grade", materialGuid: low, order: 0, enabled: true }] });
  expect(stack.refreshMaterials()).toBe(true);
  const graph = successful(h.create(stack.plan()));
  stack.useGraph(graph);
  const refresh = vi.spyOn(graph, "refreshMaterials");
  updateSceneRenderingSettings(h.scene, { quality: RENDER_QUALITY_PROFILES.low });
  expect(stack.refreshMaterials(), low).toBe(inPlace);
  expect(refresh).toHaveBeenCalledTimes(inPlace ? 1 : 0);
  await h.retire();
});
