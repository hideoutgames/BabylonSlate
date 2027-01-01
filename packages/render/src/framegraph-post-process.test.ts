import { afterEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { InputBlock } from "@babylonjs/core/Materials/Node/Blocks/Input/inputBlock";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { Effect } from "@babylonjs/core/Materials/effect";
import { ShaderStore } from "@babylonjs/core/Engines/shaderStore";
import { OwnedPostProcess } from "./owned-post-process";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import type { WebGLPipelineContext } from "@babylonjs/core/Engines/WebGL/webGLPipelineContext";
import { FrameGraphCopyToBackbufferColorTask } from "@babylonjs/core/FrameGraph/Tasks/Texture/copyToBackbufferColorTask";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  type MaterialDocument,
} from "@haptic/shader-graph";
import { RENDER_QUALITY_PROFILES } from "@haptic/core";
import { MaterialLibrary } from "./material-library";
import { updateSceneRenderingSettings } from "./render-settings";
import { AuthoredPostProcessTask } from "./framegraph-post-process";
import type { PostProcessStackDiagnostic } from "./post-process-material";
import { completeRawUploads } from "./test-support/null-engine-uploads";
import { nodeBlockName } from "./test-support/material-node-blocks";

const dispose: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (dispose.length) dispose.pop()!();
});

function gainDocument() {
  const doc = createDefaultMaterialDocument("Gain", "postProcess");
  doc.nodes.push(
    {
      id: "gain",
      type: "param.float",
      properties: { name: "Gain", value: [0.5] },
      position: { x: 0, y: 0 },
    },
    {
      id: "multiply",
      type: "math.multiply",
      properties: {},
      position: { x: 0, y: 0 },
    },
  );
  doc.edges = doc.edges.filter((edge) => edge.id !== "e-scene-output");
  doc.edges.push(
    {
      id: "color-mul",
      sourceNodeId: "sceneColor",
      sourcePinId: "color",
      targetNodeId: "multiply",
      targetPinId: "a",
    },
    {
      id: "gain-mul",
      sourceNodeId: "gain",
      sourcePinId: "out",
      targetNodeId: "multiply",
      targetPinId: "b",
    },
    {
      id: "mul-output",
      sourceNodeId: "multiply",
      sourcePinId: "out",
      targetNodeId: "output",
      targetPinId: "color",
    },
  );
  return doc;
}

/** `gainDocument` adding the parameter instead of multiplying by it: other generated code. */
function offsetDocument() {
  const document = gainDocument();
  document.nodes = document.nodes.map((node) => node.id === "multiply" ? { ...node, type: "math.add" } : node);
  return document;
}

function textureDocument() {
  const document = gainDocument();
  document.nodes = document.nodes.map((node) =>
    node.id === "gain"
      ? { ...node, type: "texture.sample", properties: { textureGuid: "mask" } }
      : node,
  );
  document.edges = document.edges.map((edge) =>
    edge.sourceNodeId === "gain" ? { ...edge, sourcePinId: "rgba" } : edge,
  );
  document.edges.push({
    id: "uv-mask",
    sourceNodeId: "screenUv",
    sourcePinId: "uv",
    targetNodeId: "gain",
    targetPinId: "uv",
  });
  return document;
}

function host(
  documents: Array<MaterialDocument | null>,
  functions = {},
  disabled: number[] = [],
  parameters: Array<Record<string, import("@haptic/core").MaterialParameterValue>> = [],
) {
  const engine = new NullEngine({
    renderWidth: 16,
    renderHeight: 16,
    textureSize: 16,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  const scene = new Scene(engine);
  // Babylon 9.40 NullEngine has no FrameGraph allocation overrides. Adapt only
  // those hardware boundaries, retaining real textures, wrappers and refcounts.
  vi.spyOn(engine, "_createInternalTexture").mockImplementation(
    (size, options) => {
      const wrapper = engine.createRenderTargetTexture(size, {
        ...(typeof options === "object" ? options : {}),
        generateDepthBuffer: false,
      });
      const texture = wrapper.texture!;
      texture.format = typeof options === "object" ? (options.format ?? 5) : 5;
      wrapper.dispose(true);
      return texture;
    },
  );
  vi.spyOn(engine, "createMultipleRenderTarget").mockImplementation((size) =>
    engine._createHardwareRenderTargetWrapper(true, false, size),
  );
  completeRawUploads(engine);
  const source = RawTexture.CreateRGBATexture(
    new Uint8Array(16 * 16 * 4).fill(128),
    16,
    16,
    scene,
    false,
    false,
    Texture.NEAREST_SAMPLINGMODE,
  );
  const resolveTexture = vi.fn(() => source);
  const library = new MaterialLibrary({
    functions: () => functions,
    resolveTexture,
  });
  const graph = new FrameGraph(scene);
  const sourceTexture = graph.textureManager.importTexture(
    "Scene Color",
    source.getInternalTexture()!,
  );
  const diagnostics: PostProcessStackDiagnostic[] = [];
  // Chain one task per document, each reading the previous output, as the
  // scene post-process graph does.
  const tasks: AuthoredPostProcessTask[] = [];
  let outputTexture = sourceTexture;
  for (const [order, document] of documents.entries()) {
    const task = new AuthoredPostProcessTask(`Authored Post Process ${order}`, {
      frameGraph: graph,
      library,
      materialGuid: String(order),
      document,
      enabled: !disabled.includes(order),
      parameters: parameters[order],
      sourceTexture: outputTexture,
      sceneColorTexture: sourceTexture,
      resolutionScale: 1,
      onDiagnostic: (diagnostic) => diagnostics.push(diagnostic),
    });
    graph.addTask(task);
    tasks.push(task);
    outputTexture = task.outputTexture;
  }
  const disposeTasks = () => {
    for (const task of tasks) task.dispose();
  };
  const present = new FrameGraphCopyToBackbufferColorTask("Present", graph);
  present.sourceTexture = outputTexture;
  graph.addTask(present);
  dispose.push(() => {
    disposeTasks();
    graph.dispose();
    library.dispose();
    scene.dispose();
    engine.dispose();
  });
  return {
    engine,
    scene,
    graph,
    library,
    source,
    resolveTexture,
    diagnostics,
    tasks,
    dispose: disposeTasks,
  };
}

it("runs real authored apply bindings with independent per-entry parameters and no legacy targets", async () => {
  const { graph, tasks, engine, scene, diagnostics } = host([
    gainDocument(),
    gainDocument(),
  ]);
  const allocate = vi.spyOn(engine, "createRenderTargetTexture");
  await Promise.all(tasks.map((task) => task.initAsync()));
  expect(allocate).not.toHaveBeenCalled();
  expect(scene.postProcesses).toHaveLength(0);
  expect(engine.postProcesses).toHaveLength(2);
  await graph.buildAsync();
  expect(tasks[0]!.setParameter("Gain", { kind: "float", value: 0.25 })).toBe(
    true,
  );
  const writes = engine.postProcesses.map((pass) =>
    vi.spyOn(pass.getEffect(), "setFloat"),
  );
  graph.execute();
  expect(writes[0]!.mock.calls.some(([, value]) => value === 0.25)).toBe(true);
  expect(writes[1]!.mock.calls.some(([, value]) => value === 0.5)).toBe(true);
  expect(tasks[0]!.getParameter("Gain")).toEqual({ kind: "float", value: 0.25 });
  expect(tasks[0]!.resetParameter("Gain")).toBe(true);
  writes[0]!.mockClear();
  graph.execute();
  expect(writes[0]!.mock.calls.some(([, value]) => value === 0.5)).toBe(true);
  expect(diagnostics).toEqual([]);
});

it("waits for its attached GPU effect and preserves a downstream pass after a binding failure", async () => {
  const { graph, tasks, engine, diagnostics } = host([
    gainDocument(),
    gainDocument(),
  ]);
  await graph.buildAsync();
  const [broken, downstream] = engine.postProcesses;
  const ready = vi.spyOn(broken!.getEffect(), "isReady").mockReturnValue(false);
  expect(graph.isReady()).toBe(false);
  ready.mockRestore();
  broken!.onApplyObservable.add(() => {
    throw new Error("Authored binding failed");
  });
  const applied = vi.fn();
  downstream!.onApplyObservable.add(applied);
  engine.setDepthWrite(true);
  expect(() => graph.execute()).not.toThrow();
  expect(applied).toHaveBeenCalledOnce();
  expect(engine.getDepthWrite()).toBe(true);
  expect(diagnostics).toEqual([
    expect.objectContaining({
      materialGuid: "0",
      message: expect.stringContaining("Authored binding failed"),
    }),
  ]);
  graph.execute();
  expect(applied).toHaveBeenCalledTimes(2);
  expect(tasks[0]!.isReady()).toBe(true);
  expect(diagnostics).toHaveLength(1);
});

it("rejects transitive logical depth before compiling or allocating a legacy renderer", async () => {
  const inner = createDefaultMaterialFunctionDocument("Depth Function");
  inner.inputs = [];
  inner.outputs = [{ id: "out_depth", name: "Depth", type: "float" }];
  inner.nodes.push(
    {
      id: "uv",
      type: "input.screenUv",
      properties: {},
      position: { x: 0, y: 0 },
    },
    {
      id: "depth",
      type: "input.sceneDepth",
      properties: {},
      position: { x: 0, y: 0 },
    },
  );
  inner.edges = [
    {
      id: "uv-depth",
      sourceNodeId: "uv",
      sourcePinId: "uv",
      targetNodeId: "depth",
      targetPinId: "uv",
    },
    {
      id: "depth-out",
      sourceNodeId: "depth",
      sourcePinId: "depth",
      targetNodeId: "outputs",
      targetPinId: "out_depth",
    },
  ];
  const doc = gainDocument();
  doc.nodes = doc.nodes.map((node) =>
    node.id === "gain"
      ? {
          ...node,
          type: "function.call",
          properties: { functionGuid: "inner" },
        }
      : node,
  );
  doc.edges = doc.edges.map((edge) =>
    edge.sourceNodeId === "gain" ? { ...edge, sourcePinId: "out_depth" } : edge,
  );
  const { graph, scene, engine, diagnostics, tasks } = host(
    [doc, gainDocument()],
    { inner },
  );
  const build = vi.spyOn(NodeMaterial.prototype, "build");
  await graph.buildAsync();
  expect(diagnostics).toEqual([
    expect.objectContaining({
      code: "material.framegraph.buffer",
      nodeId: "gain/depth",
    }),
  ]);
  expect(scene.prePassRenderer).toBeFalsy();
  expect(engine.postProcesses).toHaveLength(1);
  expect(tasks.every((task) => task.isReady())).toBe(true);
  expect(build.mock.calls.length).toBeLessThanOrEqual(1);
});

it("reports a pass value whose parameter the Material lacks or has as another type, and no other", async () => {
  const { graph, diagnostics } = host([gainDocument()], {}, [], [
    { Gain: { kind: "float", value: 0.5 }, Missing: { kind: "float", value: 1 } },
  ]);
  await graph.buildAsync();
  expect(diagnostics).toEqual([expect.objectContaining({ code: "material.parameter", message: expect.stringContaining('"Missing"') })]);
  const typed = host([gainDocument()], {}, [], [{ Gain: { kind: "vec2", value: [1, 1] } }]);
  await typed.graph.buildAsync();
  expect(typed.diagnostics).toEqual([expect.objectContaining({ code: "material.parameter", message: expect.stringContaining('"Gain"') })]);
});

it("names the domain rule when a pass's Material is changed to another domain", async () => {
  const { graph, tasks, diagnostics } = host([gainDocument()]);
  await graph.buildAsync();
  expect(diagnostics).toEqual([]);
  await tasks[0]!.replaceDocument(createDefaultMaterialDocument("Surface"));
  expect(diagnostics).toEqual([expect.objectContaining({ code: "material.framegraph.domain" })]);
});

it("hot rebuilds without retaining old apply callbacks and ignores queued updates after disposal", async () => {
  const {
    graph,
    tasks,
    engine,
    scene,
    dispose: disposeStack,
  } = host([gainDocument()]);
  await graph.buildAsync();
  const oldPass = engine.postProcesses[0]!;
  expect(tasks[0]!.setParameter("Gain", { kind: "float", value: 0.75 })).toBe(
    true,
  );
  const revised = gainDocument();
  revised.name = "Revised Gain";
  await tasks[0]!.replaceDocument(revised);
  await graph.whenReadyAsync();
  expect(engine.postProcesses).toHaveLength(1);
  expect(engine.postProcesses[0]).not.toBe(oldPass);
  expect(oldPass.onApplyObservable.hasObservers()).toBe(false);
  const material = scene.materials.find(
    (entry) => entry instanceof NodeMaterial,
  ) as NodeMaterial;
  expect(
    material.attachedBlocks.find((block) => block.name === nodeBlockName(revised, "gain")),
  ).toBeInstanceOf(InputBlock);
  expect(
    (
      material.attachedBlocks.find(
        (block) => block.name === nodeBlockName(revised, "gain"),
      ) as InputBlock
    ).value,
  ).toBe(0.75);
  const create = vi.spyOn(engine, "createEffect");
  const calls = create.mock.calls.length;
  oldPass.updateEffect();
  expect(create).toHaveBeenCalledTimes(calls);
  disposeStack();
  expect(engine.postProcesses).toHaveLength(0);
  expect(
    scene.materials.filter((entry) => entry instanceof NodeMaterial),
  ).toHaveLength(0);
});

it("draws a pass's Material of the level before until the next level's is ready, and carries its values over", async () => {
  const document = gainDocument();
  // Low multiplies by Gain, held to 0 to 1, every other level by Bright: each compiles a program of its own.
  document.nodes.push({ id: "switch", type: "logic.qualitySwitch", properties: {}, position: { x: 0, y: 0 } },
    { id: "bright", type: "param.float", properties: { name: "Bright", value: [2] }, position: { x: 0, y: 0 } },
    { id: "held", type: "math.saturate", properties: {}, position: { x: 0, y: 0 } });
  document.edges = document.edges.filter((edge) => edge.id !== "gain-mul");
  for (const [source, target, pin] of [["gain", "held", "value"], ["held", "switch", "low"], ["bright", "switch", "default"], ["switch", "multiply", "b"]] as const)
    document.edges.push({ id: `${source}-${target}`, sourceNodeId: source, sourcePinId: "out", targetNodeId: target, targetPinId: pin });
  const { graph, tasks: [task], engine, scene, diagnostics } = host([document], {}, [], [{ Gain: { kind: "float", value: 0.25 } }]);
  await graph.buildAsync();
  expect(diagnostics).toEqual([]);
  expect(task!.setParameter("Bright", { kind: "float", value: 3 })).toBe(true);
  // What only another level reads is kept for it.
  expect(task!.setParameter("Gain", { kind: "float", value: 0.75 })).toBe(true);
  expect(task!.getParameter("Gain")).toEqual({ kind: "float", value: 0.75 });
  const [before] = engine.postProcesses, drawn = vi.fn();
  before!.onApplyObservable.add(drawn);
  updateSceneRenderingSettings(scene, { quality: RENDER_QUALITY_PROFILES.low });
  task!.refreshMaterial();
  task!.refreshMaterial();
  await vi.waitFor(() => expect(engine.postProcesses).toHaveLength(2));
  const next = engine.postProcesses[1]!, ready = vi.spyOn(next.getEffect(), "isReady").mockReturnValue(false);
  const frame = async () => { graph.execute(); await new Promise((resolve) => setTimeout(resolve, 0)); };
  await frame();
  await frame();
  expect(drawn).toHaveBeenCalledTimes(2);
  expect(graph.isReady()).toBe(true);
  ready.mockRestore();
  // The frame that finds it ready still draws the one before, whole.
  await frame();
  expect(drawn).toHaveBeenCalledTimes(3);
  const write = vi.spyOn(next.getEffect(), "setFloat");
  await frame();
  expect(drawn).toHaveBeenCalledTimes(3);
  expect(write.mock.calls.some(([, value]) => value === 0.75)).toBe(true);
  await vi.waitFor(() => expect(engine.postProcesses).toEqual([next]));
  expect(task!.getParameter("Bright")).toEqual({ kind: "float", value: 3 });
  // Back to the level drawn before the next one is ready: nothing changes.
  updateSceneRenderingSettings(scene, { quality: RENDER_QUALITY_PROFILES.high });
  task!.refreshMaterial();
  updateSceneRenderingSettings(scene, { quality: RENDER_QUALITY_PROFILES.low });
  task!.refreshMaterial();
  await frame();
  await frame();
  expect(engine.postProcesses).toEqual([next]);
  expect(diagnostics).toEqual([]);
});

it("keeps a Material build's shader source while a newer pass compiles from it, and removes it with the last pass", async () => {
  const { engine, graph } = host([gainDocument()]);
  await graph.buildAsync();
  const retired = engine.postProcesses[0] as OwnedPostProcess;
  const material = retired.nodeMaterialSource!;
  // The next graph build's pass of the same Material: Babylon names its source after the Material's build too.
  const pass = new OwnedPostProcess("next build", "", { engine, blockCompilation: true, shaderLanguage: material.shaderLanguage });
  dispose.push(() => pass.dispose());
  material.createEffectForPostProcess(pass);
  const effect = pass.getEffect();
  const { vertex, fragment } = effect.name as { vertex: string; fragment: string };
  // Babylon reads a new Effect's sources once its shader imports load, a tick or more after the pass registered them
  // (here, a define change), and the older pass retires meanwhile.
  pass.updateEffect(`${effect.defines}\n#define NEXT_DEFINES`, effect.getUniformNames(), effect.getSamplers(),
    undefined, undefined, undefined, vertex, fragment);
  const updated = pass.getEffect();
  expect(updated).not.toBe(effect);
  retired.dispose();
  await retired.whenReleased();
  await vi.waitFor(() => expect(updated.isReady() || Boolean(updated.getCompilationError())).toBe(true));
  expect(updated.getCompilationError()).toBeFalsy();
  expect(updated.isReady()).toBe(true);
  pass.dispose();
  await pass.whenReleased();
  expect(ShaderStore.ShadersStore[`${fragment}PixelShader`]).toBeUndefined();
});

// Every graph build makes its own task for a stack entry, which acquires the Material under a key of its own and builds
// it again. A settings change keeps the replaced build until its replacement is ready; a post-processing switch
// disposes it first, while the Play keep holds its Effect (`keepPlayEffects`), which a pass of the same name then finds.
it.each(["after", "before"] as const)("names every graph build's pass of a Material as its first, with the replaced build disposed %s the next builds", async (order) => {
  const { engine, scene, library, graph, source, dispose: disposeFirst } = host([gainDocument()]);
  await graph.buildAsync();
  const compiled = () => Object.keys((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects).length;
  const program = engine.postProcesses[0]!.getEffect();
  // As the Play keep does: the Effect outlives a pass disposed before the next build.
  program._refCount += 1;
  dispose.push(() => program.dispose());
  const programs = compiled();
  let retire = disposeFirst;
  for (let build = 0; build < 5; build++) {
    if (order === "before") retire();
    const next = new FrameGraph(scene);
    const color = next.textureManager.importTexture("Scene Color", source.getInternalTexture()!);
    const task = new AuthoredPostProcessTask("Authored Post Process 0", {
      frameGraph: next, library, materialGuid: "0", document: gainDocument(), sourceTexture: color, sceneColorTexture: color, resolutionScale: 1,
    });
    next.addTask(task);
    const present = new FrameGraphCopyToBackbufferColorTask("Present", next);
    present.sourceTexture = task.outputTexture;
    next.addTask(present);
    let ended = false;
    const end = () => { if (ended) return; ended = true; task.dispose(); next.dispose(); };
    dispose.push(end);
    await next.buildAsync();
    await next.whenReadyAsync();
    if (order === "after") retire();
    retire = end;
    expect(engine.postProcesses.at(-1)!.getEffect(), `build ${build + 1}`).toBe(program);
    expect(next.isReady(), `build ${build + 1}`).toBe(true);
  }
  expect(compiled()).toBe(programs);
});
it("disposal during deferred graph compilation cannot attach a late pass", async () => {
  const { tasks, engine, scene } = host([gainDocument()]);
  const pending = tasks[0]!.initAsync();
  tasks[0]!.dispose();
  await pending;
  expect(engine.postProcesses).toHaveLength(0);
  expect(
    scene.materials.filter((material) => material instanceof NodeMaterial),
  ).toHaveLength(0);
});

it.each(["replace", "update", "dispose", "deadline", "compile-error", "engine-dispose", "shared"] as const)(
  "%s while GPU compilation is pending retains native ownership until its release boundary",
  async (action) => {
    vi.useFakeTimers();
    try {
      const { engine, graph, tasks, diagnostics } = host([gainDocument(), gainDocument()]);
      const preparePipeline = engine._preparePipelineContextAsync.bind(engine);
      let pendingPipeline: WebGLPipelineContext | undefined;
      vi.spyOn(engine, "_preparePipelineContextAsync").mockImplementation((...args) => {
        const pipeline = args[0] as WebGLPipelineContext;
        // The graph also compiles its own copy Effect. Delay an authored pass,
        // identified by its actual native key, instead of whichever compiles first.
        if (!pendingPipeline && engine.postProcesses.some((pass) =>
          pass.getEffect()?.key.replace(/\r/g, "").replace(/\n/g, "|") ===
            (pipeline as WebGLPipelineContext & { _name: string })._name)) {
          pendingPipeline = pipeline;
          pipeline.isParallelCompiled = true;
        }
        return preparePipeline(...args);
      });
      let deletedProgramQueries = 0;
      const deletedPipelines = new Set<unknown>();
      let compiled = false;
      const deletePipeline = engine._deletePipelineContext.bind(engine);
      vi.spyOn(engine, "_deletePipelineContext").mockImplementation((pipeline) => {
        deletePipeline(pipeline);
        deletedPipelines.add(pipeline);
      });
      // Retain native Effect, pipeline, retry timer and disposal. NullEngine has
      // no GPU compiler; only its driver's pending-completion query is supplied.
      vi.spyOn(engine, "_isRenderingStateCompiled").mockImplementation((pipeline) => {
        if (deletedPipelines.has(pipeline)) deletedProgramQueries++;
        if (compiled) {
          if (action === "compile-error") throw new Error("Native driver compilation failed");
          const native = pipeline as WebGLPipelineContext;
          native.onCompiled?.();
          native.onCompiled = undefined;
          return true;
        }
        return false;
      });
      await graph.buildAsync(false);
      await vi.waitFor(() => expect(pendingPipeline).toBeDefined());
      const retiringPass = engine.postProcesses.find((pass) => pass.getEffect().getPipelineContext() === pendingPipeline)!;
      const retiring = retiringPass.getEffect();
      const sibling = engine.postProcesses.find((pass) => pass !== retiringPass)!;
      const task = tasks.find((candidate) => candidate.name === retiringPass.name)!;
      const errors = vi.fn();
      retiring.onErrorObservable.add(errors);
      await vi.waitFor(() => expect(sibling.getEffect().isReady()).toBe(true));
      expect(retiring.isReady()).toBe(false);
      const applied = vi.fn();
      sibling.onApplyObservable.add(applied);
      let shared: Effect | undefined;
      if (action === "shared") {
        shared = engine.createEffect(retiring.name, {
          attributes: retiring.getAttributesNames(), uniformsNames: retiring.getUniformNames(),
          samplers: retiring.getSamplers(), defines: retiring.defines,
          fallbacks: null, onCompiled: null, onError: null,
        }, engine);
        expect(shared).toBe(retiring);
        expect(shared._refCount).toBe(2);
      }

      // Other code: a replacement with the same code would share the pending program (`shareNamedProgram`).
      if (action === "replace") await task.replaceDocument(offsetDocument());
      else if (action === "update") {
        const name = retiring.name as { vertex: string; fragment: string };
        retiringPass.updateEffect(`${retiring.defines}\n#define OWNED_REPLACEMENT`, retiring.getUniformNames(),
          retiring.getSamplers(), undefined, undefined, undefined, name.vertex, name.fragment);
      }
      else task.dispose();
      expect(retiring.isDisposed).toBe(false);
      // Babylon gives back the wrapper's reference on a replaced Effect once it compiles, and the retirement one of its own.
      expect(retiring._refCount).toBe(action === "update" ? 2 : 1);
      await vi.advanceTimersByTimeAsync(32);
      expect(deletedProgramQueries).toBe(0);
      expect(errors).not.toHaveBeenCalled();
      expect(graph.isReady()).toBe(true);
      graph.execute();
      expect(applied).toHaveBeenCalledOnce();
      expect(sibling.getEffect().isDisposed).toBe(false);
      expect(diagnostics).toEqual([]);
      if (action === "deadline") {
        let released = false;
        void task.whenReleased().then(() => { released = true; });
        const result = task.whenDisposed().catch((error: AggregateError) => error);
        await vi.advanceTimersByTimeAsync(15_000);
        expect(await result).toMatchObject({ errors: [expect.objectContaining({
          errors: [expect.objectContaining({ message: expect.stringContaining("uncertain") })],
        })] });
        expect(retiring.isDisposed).toBe(false);
        expect(deletedPipelines.has(pendingPipeline)).toBe(false);
        expect(released).toBe(false);
      }
      if (action === "engine-dispose") {
        engine.dispose();
        await task.whenDisposed();
      } else {
        compiled = true;
        await vi.advanceTimersByTimeAsync(32);
        if (shared) {
          await task.whenDisposed();
          expect(shared.isDisposed).toBe(false);
          expect(shared.isReady()).toBe(true);
          shared.dispose();
        } else if (action === "dispose") await task.whenDisposed();
      }
      expect(retiring.isDisposed).toBe(true);
      if (action === "compile-error") expect(errors).toHaveBeenCalledOnce();
      if (action === "deadline") await task.whenReleased();
      await vi.advanceTimersByTimeAsync(32);
      expect(deletedProgramQueries).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
);

it("waits for an authored texture and copies through a terminal texture failure", async () => {
  const { graph, source, diagnostics, engine } = host([
    textureDocument(),
    gainDocument(),
  ]);
  await graph.buildAsync();
  vi.spyOn(source, "isReady").mockReturnValue(false);
  expect(graph.isReady()).toBe(false);
  vi.spyOn(source, "loadingError", "get").mockReturnValue(true);
  expect(graph.isReady()).toBe(true);
  const downstream = vi.fn();
  engine.postProcesses[1]!.onApplyObservable.add(downstream);
  expect(() => graph.execute()).not.toThrow();
  expect(downstream).toHaveBeenCalledOnce();
  expect(diagnostics).toEqual([
    expect.objectContaining({
      materialGuid: "0",
      message: expect.stringContaining("failed to load"),
    }),
  ]);
});

/** `textureDocument` whose sample reads the Texture Parameter "Picture", which starts empty. */
function pictureDocument() {
  const document = textureDocument();
  document.nodes = document.nodes.map((node) => node.id === "gain" ? { ...node, properties: {} } : node);
  document.nodes.push({ id: "picture", type: "param.texture", properties: { name: "Picture" }, position: { x: 0, y: 0 } });
  document.edges.push({ id: "picture-gain", sourceNodeId: "picture", sourcePinId: "out", targetNodeId: "gain", targetPinId: "texture" });
  return document;
}

it("decodes a Texture Parameter's picture once whichever kind it is given at run time, and compiles again only for another kind", async () => {
  const { graph, tasks, engine, scene, resolveTexture, diagnostics } = host([pictureDocument()]);
  const picture = (srgb: boolean) => {
    const texture = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    texture.getInternalTexture()!._useSRGBBuffer = srgb;
    return texture;
  };
  // Images are in an sRGB format, which the GPU decodes; a Render Target Texture's colors are decoded by the shader.
  const textures: Record<string, Texture> = { image: picture(true), another: picture(true), capture: picture(false), encoded: picture(true) };
  (resolveTexture as ReturnType<typeof vi.fn>).mockImplementation((guid: string) => textures[guid]!);
  await graph.buildAsync();
  const created = vi.spyOn(NodeMaterial.prototype, "createEffectForPostProcess");
  const applied: boolean[] = [];
  const give = (textureAssetGuid: string | null) => expect(tasks[0]!.setParameter("Picture", { kind: "texture", textureAssetGuid })).toBe(true);
  /** Whether the program that draws now decodes the picture. */
  const decodes = async () => {
    await vi.waitFor(() => expect(graph.isReady()).toBe(true));
    graph.execute();
    return /#define ISGAMMA/.test(engine.postProcesses[0]!.getEffect()!.defines);
  };
  for (const guid of ["image", "another", null, "capture", "image", "capture", null]) { give(guid); applied.push(await decodes()); }
  expect(applied).toEqual([false, false, false, true, false, true, false]);
  // Once for each change of kind.
  expect(created).toHaveBeenCalledTimes(4);

  // A device without the sRGB twin of an encoded Texture's format uploads the plain one, which shows as it loads.
  const ready = vi.spyOn(textures.encoded!, "isReady").mockReturnValue(false);
  give("encoded");
  expect(graph.isReady()).toBe(false);
  textures.encoded!.getInternalTexture()!._useSRGBBuffer = false;
  ready.mockRestore();
  textures.encoded!.onLoadObservable.notifyObservers(textures.encoded!);
  expect(await decodes()).toBe(true);
  expect(created).toHaveBeenCalledTimes(5);
  expect(diagnostics).toEqual([]);
});

it("releases owned shader sources while a sibling graph remains usable", async () => {
  const before = new Set(Object.keys(Effect.ShadersStore));
  const first = host([gainDocument()]);
  await first.graph.buildAsync();
  const owned = Object.keys(Effect.ShadersStore).filter(
    (key) => !before.has(key) && key.startsWith("material:"),
  );
  expect(owned).toHaveLength(2);
  const sibling = host([gainDocument()]);
  await sibling.graph.buildAsync();
  const applied = vi.fn();
  sibling.engine.postProcesses[0]!.onApplyObservable.add(applied);
  first.dispose();
  expect(owned.filter((key) => Effect.ShadersStore[key] !== undefined)).toEqual(
    [],
  );
  expect(sibling.graph.isReady()).toBe(true);
  sibling.graph.execute();
  expect(applied).toHaveBeenCalledOnce();
});

it("admits no disabled material and preserves overrides across disable and re-enable", async () => {
  const before = new Set(Object.keys(Effect.ShadersStore));
  const { graph, tasks, engine, scene, diagnostics, resolveTexture } = host(
    [gainDocument(), null, textureDocument()],
    {},
    [0, 1, 2],
  );
  await graph.buildAsync();
  expect(engine.postProcesses).toHaveLength(0);
  expect(
    scene.materials.filter((material) => material instanceof NodeMaterial),
  ).toHaveLength(0);
  expect(
    Object.keys(Effect.ShadersStore).filter(
      (key) => !before.has(key) && key.startsWith("material:"),
    ),
  ).toEqual([]);
  expect(diagnostics).toEqual([]);
  expect(resolveTexture).not.toHaveBeenCalled();
  const task = tasks[0]!;
  expect(task.setParameter("Gain", { kind: "float", value: 0.75 })).toBe(true);
  expect(task.setParameter("Unknown", { kind: "float", value: 0.75 })).toBe(
    false,
  );
  task.disabled = false;
  expect(task.isReady()).toBe(false);
  await task.initAsync();
  await graph.whenReadyAsync();
  const oldPass = engine.postProcesses[0]!;
  const writes = vi.spyOn(oldPass.getEffect(), "setFloat");
  graph.execute();
  expect(writes.mock.calls.some(([, value]) => value === 0.75)).toBe(true);
  const owned = Object.keys(Effect.ShadersStore).filter(
    (key) => !before.has(key) && key.startsWith("material:"),
  );
  expect(owned).toHaveLength(2);
  task.disabled = true;
  expect(task.isReady()).toBe(true);
  expect(engine.postProcesses).toHaveLength(0);
  expect(
    scene.materials.filter((material) => material instanceof NodeMaterial),
  ).toHaveLength(0);
  expect(owned.filter((key) => Effect.ShadersStore[key] !== undefined)).toEqual(
    [],
  );
  expect(task.setParameter("Gain", { kind: "float", value: 0.25 })).toBe(true);
  task.disabled = false;
  await task.initAsync();
  await graph.whenReadyAsync();
  expect(engine.postProcesses[0]).not.toBe(oldPass);
  const replay = vi.spyOn(engine.postProcesses[0]!.getEffect(), "setFloat");
  graph.execute();
  expect(replay.mock.calls.some(([, value]) => value === 0.25)).toBe(true);
  expect(diagnostics).toEqual([]);
});

it("resets to the owned authored entry override across disabled replay", async () => {
  const authored = { Gain: { kind: "float" as const, value: 0.2 } };
  const { graph, tasks, engine } = host([gainDocument()], {}, [], [authored]);
  await graph.buildAsync();
  const task = tasks[0]!;
  authored.Gain.value = 0.9;
  expect(task.setParameter("Gain", { kind: "float", value: 0.75 })).toBe(true);
  task.disabled = true;
  expect(task.resetParameter("Gain")).toBe(true);
  expect(task.getParameter("Gain")).toEqual({ kind: "float", value: 0.2 });
  task.disabled = false;
  await task.initAsync();
  await graph.whenReadyAsync();
  const writes = vi.spyOn(engine.postProcesses[0]!.getEffect(), "setFloat");
  graph.execute();
  expect(writes.mock.calls.some(([, value]) => value === 0.2)).toBe(true);
  task.dispose();
  expect(task.getParameter("Gain")).toBeNull();
  expect(task.resetParameter("Gain")).toBe(false);
});

it("cannot attach a late effect after disabling a pending acquisition", async () => {
  const { tasks, engine, scene, diagnostics } = host([gainDocument()]);
  const pending = tasks[0]!.initAsync();
  tasks[0]!.disabled = true;
  await pending;
  expect(tasks[0]!.isReady()).toBe(true);
  expect(engine.postProcesses).toHaveLength(0);
  expect(
    scene.materials.filter((material) => material instanceof NodeMaterial),
  ).toHaveLength(0);
  expect(diagnostics).toEqual([]);
});
