import { afterEach, expect, it, vi } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import type { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { managedRenderReservations } from "./managed-render-resources";
import { markTwoDViewCamera } from "./ortho-depth-fit";
import { withReadinessProbeScope } from "./readiness-scope";
import { SHARED_OUTLINE_ATTRIBUTE, SHARED_OUTLINE_MAX_WIDTH, SharedOutlineOwner } from "./shared-outline";
import { FrameGraphSharedOutlineTask } from "./shared-outline-task";
import { SHARED_OUTLINE_COMPOSE_SHADER } from "./shared-outline-shaders";
import { SHARED_OUTLINE_TILE, strokeTileReach } from "./shared-outline-stroke";
import type { FrameGraphRenderContext } from "@babylonjs/core/FrameGraph/frameGraphRenderContext";
import type { FrameGraphRenderPass } from "@babylonjs/core/FrameGraph/Passes/renderPass";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { removeOutlineContribution, setOutlineContribution } from "./test-support/shared-outline-contributions";

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

/**
 * A 16 × 8 graph holding only a shared outline task, outlining one box with an Outline component; `sceneDepth`: a scene
 * depth texture of that size (and `samples`, one by default) for it to read; `others`: the through and selection groups also outline a box each as
 * the task is built; `externalCompose`: another pass composites the stroke.
 */
async function outlineGraph(sceneDepth?: { width: number; height: number; samples?: number }, others = false, externalCompose = false) {
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  Object.assign(engine.getCaps(), { maxMSAASamples: 4, maxDrawBuffers: 4, drawBuffersExtension: true, textureFloatRender: true, textureHalfFloatRender: true, blendFloat: true });
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -4), scene);
  scene.activeCamera = camera;
  const member = MeshBuilder.CreateBox("member", {}, scene);
  const graph = new FrameGraph(scene);
  const view = SharedOutlineOwner.forScene(scene).createView("test");
  disposers.push(() => { view.dispose(); graph.dispose(); scene.dispose(); engine.dispose(); });
  setOutlineContribution(view, "component", { kind: "component", color: [1, 0, 0], width: 2, targets: [{ key: "member", meshes: [member] }] });
  expect(view.groupActive("strict")).toBe(true);
  if (others) {
    setOutlineContribution(view, "through", { kind: "component", color: [0, 1, 0], width: 2, throughMeshes: true,
      targets: [{ key: "through", meshes: [MeshBuilder.CreateBox("through", {}, scene)] }] });
    setOutlineContribution(view, "selection", { kind: "selection", color: [1, 1, 0], width: 2,
      targets: [{ key: "selected", meshes: [MeshBuilder.CreateBox("selected", {}, scene)] }] });
  }
  const task = new FrameGraphSharedOutlineTask("Outlines", graph, view, { externalCompose });
  task.camera = camera;
  task.targetTexture = graph.textureManager.createRenderTargetTexture("scene color", {
    size: { width: 16, height: 8 }, sizeIsPercentage: false,
    options: { createMipMaps: false, samples: 1, types: [Constants.TEXTURETYPE_UNSIGNED_BYTE], formats: [Constants.TEXTUREFORMAT_RGBA], useSRGBBuffers: [false] },
  });
  if (sceneDepth) task.sceneDepthTexture = graph.textureManager.createRenderTargetTexture("scene depth", {
    size: { width: sceneDepth.width, height: sceneDepth.height }, sizeIsPercentage: false,
    options: { createMipMaps: false, samples: sceneDepth.samples ?? 1, types: [Constants.TEXTURETYPE_FLOAT], formats: [Constants.TEXTUREFORMAT_DEPTH32_FLOAT], useSRGBBuffers: [false] },
  });
  graph.addTask(task);
  await graph.buildAsync(false);
  return { engine, scene, camera, view, task };
}

it("gives the through and selection masks one depth target, since the compose samples only the strict group's", async () => {
  const { engine, task } = await outlineGraph(undefined, true);
  // Reserved: an RGBA8 mask and a DEPTH32F target of 16 × 8 texels for each of the three groups, at most, and one RGBA8
  // texel for each block of 8 × 8.
  expect(managedRenderReservations(engine).pendingBytes).toBe(3 * 16 * 8 * 8 + 2 * 4);
  task.reconcileResources();
  // Two DEPTH32F targets of 16 × 8 texels for the three groups: the strict group's and one the other two draw into in turn.
  expect(managedRenderReservations(engine).categoryBytes.depth).toBe(2 * 16 * 8 * 4);
});

it("draws every strict occluder in a frame without view culling, and only those that can affect it otherwise", async () => {
  const { scene, view, task } = await outlineGraph();
  const narrowed = vi.spyOn(view, "strictOccludersFor");
  // A steady frame narrows the strict occluders to those near a member on screen.
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(narrowed).toHaveBeenCalledTimes(1);
  // Play's starting-state draw (`skipFrustumClipping`) draws the full list, so each occluder's program draws there.
  scene.skipFrustumClipping = true;
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(narrowed).toHaveBeenCalledTimes(1);
});

it("probes after a membership change only the meshes its last ready probe did not cover", async () => {
  const { scene, view, task } = await outlineGraph();
  const [kept, leaving, arriving] = ["kept", "leaving", "arriving"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
  const member = scene.getMeshByName("member")!;
  const contribution = view.contributions.get("component")!;
  const outline = (...meshes: (typeof member)[]) => view.replaceContributions(
    new Map([["component", { ...contribution, targets: meshes.map((mesh) => ({ key: mesh.name, meshes: [mesh] })) }]]), meshes);
  outline(member, kept!, leaving!);
  expect(task.isReady()).toBe(true);
  const probed: string[] = [];
  let admitted = false;
  const { objectRenderer } = (task as unknown as { masks: { objects: { objectRenderer: ObjectRenderer } }[] }).masks[0]!.objects;
  const ready = objectRenderer.customIsReadyFunction!;
  objectRenderer.customIsReadyFunction = (mesh, ...args) => {
    probed.push(mesh.name);
    return (mesh !== arriving || admitted) && ready(mesh, ...args);
  };
  outline(member, kept!);
  expect([task.isReadyAfterOutlineChange(), probed.splice(0)]).toEqual([true, []]);
  outline(member, kept!, arriving!);
  expect([task.isReadyAfterOutlineChange(), probed.splice(0)]).toEqual([false, ["arriving"]]);
  expect(view.meshesForGroup("strict")).toEqual([member, kept, arriving]);
  admitted = true;
  expect([task.isReadyAfterOutlineChange(), probed.splice(0)]).toEqual([true, ["arriving"]]);
  expect(task.isReady()).toBe(true);
  expect(probed.splice(0)).toEqual(["member", "kept", "arriving"]);

  // A probe of the whole graph limited to other meshes answers for one it does not ask, which the next one then asks.
  const late = MeshBuilder.CreateBox("late", {}, scene);
  outline(member, kept!, arriving!, late);
  expect(withReadinessProbeScope(new Set([member]), () => task.isReady())).toBe(true);
  probed.length = 0;
  outline(kept!, arriving!, late);
  expect([task.isReadyAfterOutlineChange(), probed.splice(0)]).toEqual([true, ["late"]]);
});

it("numbers the outlined actors anew as its masks are drawn, once departed ones hold most identities", async () => {
  const { scene, view, task } = await outlineGraph();
  const owner = view.owner;
  const other = owner.createView("other");
  const [low, high] = ["low", "high"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
  const source = MeshBuilder.CreateBox("source", {}, scene), instance = source.createInstance("instance");
  setOutlineContribution(view, "low", { kind: "component", color: [0, 1, 0], width: 3, targets: [{ key: "z-low", meshes: [low!] }] });
  for (let i = 0; i < 1000; i++) setOutlineContribution(view, "passing", { kind: "component", color: [0, 0, 1], width: 2, targets: [{ key: `gone-${i}`, meshes: [] }] });
  removeOutlineContribution(view, "passing");
  setOutlineContribution(view, "high", { kind: "component", color: [0, 0, 1], width: 4, targets: [{ key: "a-high", meshes: [high!, instance] }] });
  setOutlineContribution(other, "high", { kind: "component", color: [1, 1, 0], width: 5, targets: [{ key: "a-high", meshes: [high!, instance] }] });
  other.prepare();
  // Publishing and preparing number nothing anew: only a task about to draw its masks does.
  expect(owner.identityForKey("a-high")).toBe(1003);

  task.onBeforeTaskExecute.notifyObservers(task);
  // In the order they had, which decides outline ties.
  expect(["member", "z-low", "a-high", "gone-0"].map((key) => owner.identityForKey(key))).toEqual([1, 2, 3, 0]);
  expect([owner.identityFor(low!), owner.identityFor(high!), owner.identityFor(instance)]).toEqual([2, 3, 3]);
  expect(instance.instancedBuffers[SHARED_OUTLINE_ATTRIBUTE]).toBe(3);
  const style = (of: typeof view, id: number) => [...(of.styleTexture("strict")._texture!._bufferView as Float32Array).slice(id * 4, id * 4 + 4)];
  expect([1, 2, 3].map((id) => style(view, id))).toEqual([[1, 0, 0, 2], [0, 1, 0, 3], [0, 0, 1, 4]]);
  // Another view writes its own table again before its next masks.
  expect(style(other, 3)).toEqual([1, 1, 0, 5]);
  expect(view.tableWidth * view.tableHeight).toBe(2 * 16);

  // Few departed identities stay, so an outline switched off and on keeps its place.
  removeOutlineContribution(view, "low");
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(owner.identityForKey("z-low")).toBe(2);
  other.dispose();
});

it("creates targets and passes only for the groups active as it is built, and reports a group activated later", async () => {
  // A game's view: an Outline component's strict group only, never a selection.
  const { engine, scene, view, task } = await outlineGraph();
  expect(task.groups).toEqual(["strict"]);
  expect(managedRenderReservations(engine).pendingBytes).toBe(16 * 8 * 8 + 2 * 4);
  task.reconcileResources();
  // One RGBA8 mask and one DEPTH32F target of 16 × 8 texels.
  expect(managedRenderReservations(engine).categoryBytes.depth).toBe(16 * 8 * 4);
  expect(task.coversActiveGroups()).toBe(true);
  // A selection the task has no targets for: the graph must be built again, and until then the compose reads it as inactive.
  setOutlineContribution(view, "selection", { kind: "selection", color: [1, 1, 0], width: 2, targets: [{ key: "member", meshes: [scene.getMeshByName("member")!] }] });
  expect(view.groupActive("selection")).toBe(true);
  expect(task.coversActiveGroups()).toBe(false);
  expect([task.drawingPassCount, task.depthCopies]).toEqual([3, 0]);
  // A group that deactivates keeps its targets until the next build, so toggling it costs no rebuild.
  removeOutlineContribution(view, "selection");
  expect(task.coversActiveGroups()).toBe(true);
  const both = await outlineGraph(undefined, true);
  removeOutlineContribution(both.view, "selection");
  expect(both.task.groups).toEqual(["strict", "through", "selection"]);
  expect(both.task.coversActiveGroups()).toBe(true);
  expect(both.task.drawingPassCount).toBe(4);
});

it("draws a through group's members that can show in a steady frame, and all of them in a frame without view culling", async () => {
  const { scene, view, task } = await outlineGraph(undefined, true);
  const through = scene.getMeshByName("through")!;
  expect(view.groupActive("through")).toBe(true);
  const list = () => (task as unknown as { masks: { group: string; objects: { objectList: { meshes: unknown[] } } }[] }).masks
    .find((record) => record.group === "through")!.objects.objectList.meshes.length;
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(list()).toBe(1);
  // Far beside the view: nothing of it, or of its stroke, can show.
  through.position.x = 100; through.computeWorldMatrix(true);
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(list()).toBe(0);
  // Readiness and the frame without view culling keep the whole group, so its program is ready and drawn ahead.
  expect(view.meshesForGroup("through")).toHaveLength(1);
  scene.skipFrustumClipping = true;
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(list()).toBe(1);
});

it("seeds the strict mask from a scene depth of its own size, and draws only the meshes that depth lacks", async () => {
  const own = await outlineGraph();
  // The compose, the strict mask and its blocks; a mask clears, and takes the scene's depth, in its own pass.
  expect([own.task.drawingPassCount, own.task.depthCopies]).toEqual([3, 0]);
  const { scene, camera, view, task } = await outlineGraph({ width: 16, height: 8 });
  expect([task.drawingPassCount, task.depthCopies]).toEqual([3, 1]);
  const narrowed = vi.spyOn(view, "strictOccludersFor"), listed = vi.spyOn(view, "meshesForGroup");
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(narrowed).toHaveBeenLastCalledWith(camera, 16, 8, true);
  // The frame without view culling, and readiness, take the whole list the same way.
  scene.skipFrustumClipping = true;
  listed.mockClear();
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(listed).toHaveBeenCalledWith("strict", true);
  // With no strict outline left there is nothing to seed.
  setOutlineContribution(view, "component", { kind: "component", color: [1, 0, 0], width: 2, targets: [] });
  expect([task.drawingPassCount, task.depthCopies]).toEqual([0, 0]);
});

/** What each mask's pass does as it runs, in order, and what the depth copy is told as it draws. */
function maskPasses(task: FrameGraphSharedOutlineTask) {
  const { seed, masks } = task as unknown as {
    seed: { drawWrapper: unknown; effect: Effect }; masks: { group: string; drawPass?: { _executeFunc(context: FrameGraphRenderContext): void } }[];
  };
  const engine = task.view.scene.getEngine();
  const told = vi.spyOn(seed.effect, "setFloat3");
  return Object.fromEntries(masks.map((record) => {
    const steps: string[] = [];
    let sampled: number | undefined;
    const context = {
      clearAttachments: (color: Color4, attachments: number[], ...buffers: boolean[]) =>
        steps.push(`clear ${color.asArray()} ${attachments.length} ${buffers} ${engine.getDepthWrite()}`),
      setTextureSamplingMode: (handle: number) => { sampled = handle; },
      applyFullScreenEffect: (wrapper: unknown, bind: () => void) => {
        bind();
        steps.push(`${wrapper === seed.drawWrapper && sampled === task.sceneDepthTexture ? "seed" : "other"} ${engine.getDepthFunction()} ${engine.getDepthWrite()}`);
      },
      bindTextureHandle: () => {}, setDepthStates: () => {}, pushDebugGroup: () => {}, popDebugGroup: () => {},
      bindRenderTarget: () => steps.push("bind"), render: () => steps.push("meshes"),
    };
    engine.setDepthWrite(false);
    record.drawPass!._executeFunc(context as unknown as FrameGraphRenderContext);
    return [record.group, { steps, spread: told.mock.calls.find(([name]) => name === "sampleSpread")?.slice(1) }];
  }));
}

it("clears each mask, and seeds the strict one, in the pass that draws its meshes, with depth writes on", async () => {
  const { task } = await outlineGraph({ width: 16, height: 8 }, true);
  // A pass of its own for either would store both targets for the next one to load.
  expect(task.passes.map((pass) => pass.name)).toEqual([
    "Outlines strict Mask", "Outlines through Mask", "Outlines selection Mask", "Outlines Tiles", "Outlines Compose",
  ]);
  const clear = "clear 0,0,0,0 1 true,true,false true";
  const { strict, through, selection } = maskPasses(task);
  expect(strict!.steps).toEqual([clear, `seed ${Constants.ALWAYS} true`, "bind", "meshes"]);
  for (const { steps } of [through!, selection!]) expect(steps).toEqual([clear, "bind", "meshes"]);
});

it("discards the depth that nothing reads after its pass: the through and selection masks', never the strict one's", async () => {
  const { engine, task } = await outlineGraph(undefined, true);
  const { masks } = task as unknown as { masks: { group: string; objects: { objectRenderer: ObjectRenderer }; drawPass: FrameGraphRenderPass }[] };
  const discarded: string[] = [];
  let drawing = "";
  Object.assign(engine, { _gl: { FRAMEBUFFER: 1, DEPTH_ATTACHMENT: 2, invalidateFramebuffer: (...args: unknown[]) => discarded.push(`${drawing} ${args}`) } });
  try {
    for (const { group, objects, drawPass } of masks) {
      drawing = group;
      engine._currentRenderTarget = drawPass.frameGraphRenderTarget.renderTargetWrapper!;
      objects.objectRenderer.onFinishRenderingObservable.notifyObservers(objects.objectRenderer);
      // Another pass's target bound: nothing is discarded.
      engine._currentRenderTarget = null;
      objects.objectRenderer.onFinishRenderingObservable.notifyObservers(objects.objectRenderer);
    }
  } finally { Reflect.deleteProperty(engine, "_gl"); }
  expect(discarded).toEqual(["through 1,2", "selection 1,2"]);
});

it("seeds from the farthest depth around each pixel of a multisampled scene, and from the pixel's own otherwise", async () => {
  /** What the depth copy is told as it draws: a texel's size, or zero where it reads the pixel alone. */
  const spread = async (samples: number) => maskPasses((await outlineGraph({ width: 16, height: 8, samples })).task).strict!.spread;
  expect(await spread(1)).toEqual([0, 0, 0]);
  // A multisampled depth is one sample's surface, off the pixel's centre: a shape's nearer part would hide its farther one.
  expect(await spread(4)).toEqual([1 / 16, 1 / 8, 0]);
});

it("draws none of its passes in a frame where no outlined member can show, and all of them otherwise", async () => {
  const { scene, task } = await outlineGraph({ width: 16, height: 8 });
  const internals = task as unknown as {
    masks: { group: string; drawPass?: { disabled: boolean } }[];
    tilePass?: { disabled: boolean }; composePass?: { disabled: boolean };
  };
  /** Which passes run: the strict group's mask, then the blocks and the compose. */
  const running = () => {
    const strict = internals.masks.find((record) => record.group === "strict")!;
    return [strict.drawPass, internals.tilePass, internals.composePass].map((pass) => !pass!.disabled);
  };
  const member = scene.getMeshByName("member")!;
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(running()).toEqual([true, true, true]);
  // Far beside the view: no mask would hold an identity, so the compose would blend nothing.
  member.position.x = 100; member.computeWorldMatrix(true);
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(running()).toEqual([false, false, false]);
  // The frame without view culling draws everything, and so does a frame with the member back in view.
  scene.skipFrustumClipping = true;
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(running()).toEqual([true, true, true]);
  scene.skipFrustumClipping = false;
  member.position.x = 0; member.computeWorldMatrix(true);
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(running()).toEqual([true, true, true]);
});

it("keeps drawing its own occluders when the scene depth is not the mask's pixels", async () => {
  // An authored chain at half resolution: its depth is another size than the outline's target.
  const { camera, view, task } = await outlineGraph({ width: 8, height: 4 });
  expect([task.drawingPassCount, task.depthCopies]).toEqual([3, 0]);
  const narrowed = vi.spyOn(view, "strictOccludersFor");
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(narrowed).toHaveBeenLastCalledWith(camera, 16, 8, false);
});

it("waits for the depth copy's program only where the strict mask is seeded", async () => {
  const pending = (task: FrameGraphSharedOutlineTask) =>
    vi.spyOn((task as unknown as { seed: { isReady(): boolean } }).seed, "isReady").mockReturnValue(false);
  const seeded = await outlineGraph({ width: 16, height: 8 });
  expect(seeded.task.isReady()).toBe(true);
  const compiling = pending(seeded.task);
  expect(seeded.task.isReady()).toBe(false);
  compiling.mockRestore();
  expect(seeded.task.isReady()).toBe(true);
  // A mask that draws its own occluders never draws the copy, nor compiles its program: an editor viewport's view.
  const createEffect = vi.spyOn(NullEngine.prototype, "createEffect");
  const own = await outlineGraph();
  expect(own.task.isReady()).toBe(true);
  expect(createEffect.mock.calls.map(([names]) => JSON.stringify(names)).filter((names) => names.includes("DepthSeed"))).toEqual([]);
});


it("composed externally, records only the masks and binds the stroke for the composing pass, idle where no stroke can show", async () => {
  const createEffect = vi.spyOn(NullEngine.prototype, "createEffect");
  const { scene, task } = await outlineGraph({ width: 16, height: 8 }, false, true);
  // The strict group's mask and its blocks: no composition pass and no composition program.
  expect(task.passes.map((pass) => pass.name)).toEqual(["Outlines strict Mask", "Outlines Tiles"]);
  expect(createEffect.mock.calls.map(([path]) => (path as { fragment?: string }).fragment)).not.toContain(SHARED_OUTLINE_COMPOSE_SHADER);
  expect([task.drawingPassCount, task.depthCopies]).toEqual([2, 1]);
  expect(task.isReady()).toBe(true);
  // What the composing pass declares and samples: the mask, its blocks and the strict depth.
  expect(task.strokeTextures).toHaveLength(3);
  const sampling: number[] = [];
  const bound: string[] = [];
  const context = {
    setTextureSamplingMode: (_: unknown, mode: number) => sampling.push(mode),
    bindTextureHandle: (_: unknown, name: string) => bound.push(name),
  } as unknown as FrameGraphRenderContext;
  task.setStrokeSampling(context);
  // One filtered read of the blocks mixes the four nearest; identities and depths are never filtered.
  expect(sampling).toEqual([Constants.TEXTURE_NEAREST_SAMPLINGMODE, Constants.TEXTURE_BILINEAR_SAMPLINGMODE, Constants.TEXTURE_NEAREST_SAMPLINGMODE]);
  const groups: number[][] = [];
  const areas: number[][] = [];
  const textures: string[] = [];
  const pairs = new Map<string, number[]>();
  const effect = {
    setFloat: () => {}, setFloat2: (name: string, ...values: number[]) => { pairs.set(name, values); }, setMatrix: () => {},
    setArray4: (name: string, values: number[]) => { if (name === "strokeAreas") areas.push([...values]); },
    setFloat3: (name: string, ...values: number[]) => { if (name === "activeGroups") groups.push(values); },
    setTexture: (name: string) => textures.push(name),
  } as unknown as Effect;
  const member = scene.getMeshByName("member")!;
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(task.strokesShow).toBe(true);
  task.bindStroke(context, effect);
  // The strict group reads its own mask and depth; the groups without targets read their style tables, never a target.
  expect(groups.at(-1)).toEqual([1, 0, 0]);
  expect(pairs.get("tilePixels")).toEqual([16, 8]);
  // Strokes are looked for in the member's own part of the 16 × 8 pixels, four around it; everywhere without a cull.
  const half = 16 * 0.25 * (0.5 / (3.5 * Math.tan((scene.activeCamera as FreeCamera).fov / 2)));
  expect(areas.at(-1)!.slice(0, 4).map((value) => +value.toFixed(3))).toEqual([8 - half - 4, 0, 8 + half + 4, 8].map((value) => +value.toFixed(3)));
  scene.skipFrustumClipping = true;
  task.onBeforeTaskExecute.notifyObservers(task);
  task.bindStroke(context, effect);
  expect(areas.at(-1)!.slice(0, 4)).toEqual([0, 0, 16, 8]);
  scene.skipFrustumClipping = false;
  task.onBeforeTaskExecute.notifyObservers(task);
  bound.length = 0; textures.length = 0;
  task.bindStroke(context, effect);
  expect(bound).toEqual(["strokeTiles", "strictMask", "strictDepth"]);
  expect(textures).toEqual(["strictStyle", "throughMask", "throughStyle", "selectionMask", "selectionStyle"]);
  // Far beside the view: the masks are not drawn, and the pass reads none of them (every group inactive).
  member.position.x = 100; member.computeWorldMatrix(true);
  task.onBeforeTaskExecute.notifyObservers(task);
  expect(task.strokesShow).toBe(false);
  expect(task.passes.every((pass) => pass.disabled)).toBe(true);
  task.bindStroke(context, effect);
  expect(groups.at(-1)).toEqual([0, 0, 0]);
  // Back in view, with no rebuild and no new program.
  member.position.x = 0; member.computeWorldMatrix(true);
  task.onBeforeTaskExecute.notifyObservers(task);
  task.bindStroke(context, effect);
  expect(groups.at(-1)).toEqual([1, 0, 0]);
  expect(createEffect.mock.calls.map(([path]) => (path as { fragment?: string }).fragment)).not.toContain(SHARED_OUTLINE_COMPOSE_SHADER);
});

it("fades outlines by their distance from a camera, but not through the Layer Camera, which only stands far from the plane", async () => {
  const { scene, view, camera, task } = await outlineGraph();
  setOutlineContribution(view, "global", { kind: "global", color: [0, 0, 0], width: 1, targets: [{ key: "ink", meshes: [MeshBuilder.CreateBox("ink", {}, scene)] }],
    distanceFade: { start: 5000, end: 10_000 } });
  task.onBeforeTaskExecute.notifyObservers(task);
  const fades = () => {
    const floats = new Map<string, number>(), ignore = () => {};
    task.bindStroke({ bindTextureHandle: ignore } as unknown as FrameGraphRenderContext, {
      setFloat: (name: string, value: number) => { floats.set(name, value); },
      setFloat2: ignore, setFloat3: ignore, setArray4: ignore, setMatrix: ignore, setTexture: ignore,
    } as unknown as Effect);
    return floats.get("distanceFadeEnabled");
  };
  expect(fades()).toBe(1);
  markTwoDViewCamera(camera);
  // A marked camera that draws in perspective is no 2D view.
  expect(fades()).toBe(1);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  expect(fades()).toBe(0);
});

it("looks far enough around each block that a pixel's one filtered read covers every pixel its stroke search reads", () => {
  const tile = SHARED_OUTLINE_TILE;
  for (let width = 1; width <= SHARED_OUTLINE_MAX_WIDTH; width++) {
    // The search steps out while the radius is under width + 1.5 (`reach`): this many whole pixels.
    const search = width + 1, reach = strokeTileReach(width);
    for (let pixel = 0; pixel < tile; pixel++) {
      // The two blocks a filtered read at this pixel's centre mixes, and the lesser of their weights in an 8-bit filter.
      const at = (pixel + 0.5) / tile - 0.5, first = Math.floor(at), weight = Math.min(at - first, 1 - (at - first));
      expect(weight * 255, `pixel ${pixel}`).toBeGreaterThan(1);
      expect(first * tile - reach, `width ${width}, pixel ${pixel}`).toBeLessThanOrEqual(pixel - search);
      expect((first + 2) * tile - 1 + reach, `width ${width}, pixel ${pixel}`).toBeGreaterThanOrEqual(pixel + search);
    }
    // Neighbouring blocks look at common pixels, so unmarked ones hold the same identity.
    expect(reach).toBeGreaterThanOrEqual(1);
  }
  // The strokes most outlines use cost the least: one pixel around.
  expect([1, 2, 3].map(strokeTileReach)).toEqual([1, 1, 1]);
});
