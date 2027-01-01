import { mockCubeTextureIO } from "./texture-test-fixtures";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { enableHeadlessCascades, enableHeadlessCubeTargets } from "./shadow-test-fixtures";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import { SNAPSHOT_FLAG_VISIBLE, snapshotFloatCount, writeActorSlot, writeSnapshotHeader } from "@haptic/bridge";
import {
  applyScalabilityPatch, createDefaultScene, DEFAULT_RENDER_EFFECTS, normalizeRenderingQuality, normalizeRenderSettings,
  qualityPresetPatch, QUALITY_GROUPS, ScalabilitySession, type MaterialParameterValue, type QualityGroup, type RenderSettings, type WorldDebugPart,
} from "@haptic/core";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { createEngine } from "./editor-engine";
import { keptEffectCount, releaseBridgedEffects, releaseKeptEffects } from "./effect-bridge";
import { setSceneReflectiveMaterials } from "./render-settings";
import { limitManagedRenderBytes, managedRenderReservations } from "./managed-render-resources";
import { parkedShadowAtlasTextures } from "./shadow-atlas";
import { estimateTextureBytes } from "./texture-memory-estimate";

class FakeCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  readonly style = { cursor: "", touchAction: "" };
  focus(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  setPointerCapture(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
  getContext(kind: string): unknown {
    if (kind === "2d") return { clearRect() {}, drawImage() {} };
    return null;
  }
}

/**
 * High with every screen effect on, as the Feature Test main scene plays, and Ultra's Screen-Space Shadows: multisampled
 * scene colour and depth, the geometry pass with ambient occlusion, reflections, volumetrics and those shadows, bloom.
 */
const HIGH: RenderSettings = (() => {
  const high = applyScalabilityPatch(normalizeRenderSettings({}), { ...qualityPresetPatch("high"), shadows: { ...qualityPresetPatch("high").shadows, screenShadows: "medium" } });
  const on = <T extends { enabled: boolean }>(effect: T) => ({ ...effect, enabled: true });
  return { ...high, quality: normalizeRenderingQuality(high.quality),
    effects: { ...DEFAULT_RENDER_EFFECTS, bloom: on(DEFAULT_RENDER_EFFECTS.bloom),
    ambientOcclusion: on(DEFAULT_RENDER_EFFECTS.ambientOcclusion), reflections: on(DEFAULT_RENDER_EFFECTS.reflections),
    volumetricLighting: on(DEFAULT_RENDER_EFFECTS.volumetricLighting) } };
})();
/** Above the harness's frame rate, so every Engine frame the view may draw is one it draws. */
const FRAME_CAP = 1000;

type Memory = { textures: number; bytes: number };

/**
 * GPU memory across Play's session quality changes, made as the Feature Test Check's Profile makes them: console
 * commands through the session's `ScalabilitySession`, each step undone by `quality reset` and its own restore.
 */
describe("Play quality changes", () => {
  const handles: Array<{ dispose: () => void }> = [];
  const engines: NullEngine[] = [];
  afterEach(() => {
    while (handles.length > 0) handles.pop()?.dispose();
    while (engines.length > 0) engines.pop()?.dispose();
  });

  function sharedEngine(): NullEngine {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engine.customAnimationFrameRequester = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };
    mockCubeTextureIO(engine);
    // ThinEngine lists raw textures in its cache; NullEngine does not.
    const createRawTexture = engine.createRawTexture.bind(engine);
    engine.createRawTexture = (...args: Parameters<typeof createRawTexture>) => {
      const texture = createRawTexture(...args);
      engine.getLoadedTexturesCache().push(texture);
      return texture;
    };
    // What the spatial effects and 4x MSAA need.
    Object.assign(engine.getCaps(), {
      maxTextureSize: 4096, maxDrawBuffers: 4, drawBuffersExtension: true, depthTextureExtension: true,
      textureFloatRender: true, textureHalfFloatRender: true, texelFetch: true, maxMSAASamples: 4,
    });
    enableHeadlessCascades(engine);
    engines.push(engine);
    return engine;
  }

  /** The textures the Engine holds, as `estimateTextureMemory` counts them; NullEngine keeps released cache slots. */
  const live = (engine: NullEngine): InternalTexture[] => engine.getLoadedTexturesCache().filter((texture) => texture._references > 0);
  const memory = (engine: NullEngine): Memory => {
    const textures = live(engine);
    return { textures: textures.length, bytes: textures.reduce((sum, texture) => sum + estimateTextureBytes(texture), 0) };
  };

  /** An authored Post-Process Material in the stack, as the Feature Test main scene has one. */
  const POST_STACK = [{ id: "grade", materialGuid: "grade", enabled: true }];

  /** A Material whose `pin` is brighter at High than at Low. */
  const switched = (name: string, domain: "surface" | "postProcess", pin: string) => {
    const doc = createDefaultMaterialDocument(name, domain);
    doc.nodes.push({ id: "switch", type: "logic.qualitySwitch", position: { x: 0, y: 0 }, properties: { "default:low": [0.25] } },
      { id: "high", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [0.75, 0.5, 0.25] } },
      { id: "tint", type: "param.color", position: { x: 0, y: 0 }, properties: { name: "Tint", value: [1, 1, 1, 1] } });
    if (domain === "surface") doc.edges = [{ id: "e-tint", sourceNodeId: "tint", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" }];
    doc.edges = [...doc.edges.filter((edge) => edge.targetPinId !== pin),
      { id: "e-high", sourceNodeId: "high", sourcePinId: "out", targetNodeId: "switch", targetPinId: "high" },
      { id: "e-switch", sourceNodeId: "switch", sourcePinId: "out", targetNodeId: "output", targetPinId: pin }];
    return doc;
  };
  const SWITCHED = () => new Map([
    ["grade", switched("Grade", "postProcess", "color")], ["a", switched("A", "surface", "emissive")], ["b", switched("B", "surface", "emissive")],
    ["plain", createDefaultMaterialDocument("Plain")],
  ]);
  const BOXES = ["a", "b", "plain"];
  /** A box for each of `guids`, drawing its Material. */
  function spawnBoxes(play: ReturnType<typeof createEngine>, guids = BOXES) {
    guids.forEach((materialAssetGuid, index) => {
      const slotId = index + 4;
      play.applyCommand({ type: "spawn", slotId, actorGuid: `box ${materialAssetGuid}`, classId: "Actor" });
      play.applyCommand({ type: "assignMesh", slotId, actorGuid: `box ${materialAssetGuid}`, meshAssetGuid: null, meshKind: "box" });
      play.applyCommand({ type: "assignMaterial", slotId, materialAssetGuid });
    });
    return guids.map((guid) => play.scene.meshes.find((mesh) => mesh.material?.name === `material:${guid}`)!);
  }

  /** A Play session at High: a lit crate under a shadowed sun, its view prepared and drawing. */
  async function startPlay(engine = sharedEngine(), postProcess = false, documents?: Map<string, MaterialDocument>,
    duringLoad?: (play: ReturnType<typeof createEngine>, run: (line: string) => void) => Promise<void>) {
    // The session submits to the view and the view acknowledges to the session, as Play wires them.
    const session = new ScalabilitySession(HIGH, FRAME_CAP, {}, (transaction) => play.applyCommand({ type: "setScalability", transaction }));
    const play = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine, playMode: true, renderSettings: HIGH, frameCap: FRAME_CAP,
      onScalabilityApplied: (acknowledgement) => session.acknowledge(acknowledgement),
      ...(postProcess ? { materialDocuments: documents ?? new Map([["grade", createDefaultMaterialDocument("Grade", "postProcess")]]), postProcessStack: POST_STACK } : {}),
    });
    handles.push(play);
    // The Feature Test main scene has metals: its plan holds Real-Time Reflections.
    setSceneReflectiveMaterials(play.scene);
    const scene = createDefaultScene();
    if (postProcess) scene.settings.postProcessStack = POST_STACK;
    if (duringLoad) play.applyCommand({ type: "sceneLoading", sceneAssetGuid: "scene", sceneLoadId: 1 });
    play.loadScene(scene, { sceneAssetGuid: "scene" });
    play.applySceneEnvironment(scene);
    const part = (componentId: string, meshKind: string) => ({ componentId, meshKind,
      position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    play.applyCommand({ type: "spawn", slotId: 1, actorGuid: "crate", classId: "Actor" });
    play.applyCommand({ type: "assignMesh", slotId: 1, actorGuid: "crate", meshAssetGuid: null, meshKind: "box" });
    play.applyCommand({ type: "spawn", slotId: 2, actorGuid: "sun", classId: "Actor" });
    play.applyCommand({ type: "assignMesh", slotId: 2, meshAssetGuid: null, meshKind: null, actorGuid: "sun", parts: [
      { ...part("sun-light", "light:directional"), light: { color: [1, 1, 1], intensity: 1.5, enabled: true, castShadows: true } }] });
    play.applyCommand({ type: "spawn", slotId: 3, actorGuid: "camera", classId: "Actor" });
    play.applyCommand({ type: "assignMesh", slotId: 3, meshAssetGuid: null, meshKind: null, actorGuid: "camera", parts: [
      { ...part("lens", "camera"), camera: { fieldOfView: 60 } }] });
    // The runtime possesses the Scene's Default Camera when it starts.
    play.applyCommand({ type: "possessCamera", slotId: 3 });
    const snapshot = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(snapshot, { frameId: 1, tickIndex: 1, actorCount: 3, scriptMs: 0, physicsMs: 0 });
    const pose = (index: number, slotId: number, position: { x: number; y: number; z: number }, rotation = { x: 0, y: 0, z: 0, w: 1 }) =>
      writeActorSlot(snapshot, index, { slotId, position, rotation, scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE });
    pose(0, 1, { x: 0, y: 1, z: 0 });
    pose(1, 2, { x: 5, y: 8, z: -5 }, { x: 0.3827, y: 0, z: 0, w: 0.9239 });
    pose(2, 3, { x: 0, y: 3, z: -10 });
    play.pushSnapshot(snapshot);

    /** Engine frames, as the browser runs them; the largest memory any of them ended with. */
    const frames = async (count: number): Promise<Memory> => {
      const peak = memory(engine);
      for (let frame = 0; frame < count; frame++) {
        if (!engine.getRenderingCanvas())
          vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(new FakeCanvas() as unknown as HTMLCanvasElement);
        engine.beginFrame(); engine._renderViews(); engine.endFrame();
        await new Promise((resolve) => setTimeout(resolve, 5));
        const now = memory(engine);
        peak.textures = Math.max(peak.textures, now.textures);
        peak.bytes = Math.max(peak.bytes, now.bytes);
      }
      return peak;
    };
    /** A console line as the Play console runs it: `quality …` and `antialiasing method` through the session, `postprocessing` to the renderer. */
    const run = (line: string) => {
      const [name, ...words] = line.split(" ");
      if (name === "postprocessing") {
        play.applyCommand({ type: "setPostProcessingDebug", enabled: words[0] === "on" });
        return;
      }
      if (name === "worlddebug") {
        play.applyCommand({ type: "setWorldDebug", part: words[0] as WorldDebugPart, enabled: words[1] === "on" });
        return;
      }
      if (name === "antialiasing") {
        expect(session.executeAntiAliasingMethod(words[1]).success, line).toBe(true);
        return;
      }
      const group = QUALITY_GROUPS.includes(words[0] as QualityGroup) ? words.shift() as QualityGroup : undefined;
      expect(session.executeQuality(group, words[0], words[1]).success, line).toBe(true);
    };
    const work = () => {
      const diagnostics = play.renderDiagnostics();
      return { graphBuilds: diagnostics.rendererWork!.graphBuilds, drawn: diagnostics.presentation!.drawn };
    };
    await duringLoad?.(play, run);
    await frames(20);
    return { engine, play, session, frames, run, work };
  }

  /** What Medium and Ultra reserve on an Engine with room for anything: the ledger's figures the limits below are set by. */
  async function reservedAt(...levels: string[]): Promise<number[]> {
    const { engine, frames, run } = await startPlay(undefined, true);
    const reserved: number[] = [];
    for (const level of levels) {
      run(`quality ${level}`);
      await frames(30);
      reserved.push(managedRenderReservations(engine).reservedBytes);
    }
    return reserved;
  }
  const spatial = (render?: RenderSettings) => render && {
    reflections: render.effects!.reflections.enabled, screenShadows: render.shadows.screenShadows !== "off",
    fog: render.effects!.volumetricLighting.enabled, occlusion: render.effects!.ambientOcclusion.enabled,
  };

  it("applies a level that fits alone but not beside the one it replaces, back and forth", async () => {
    const [medium, ultra] = await reservedAt("medium", "ultra") as [number, number];
    const { engine, session, frames, run, work } = await startPlay(undefined, true);
    run("quality medium");
    await frames(30);
    // A little over Ultra's own targets, far less than what Medium's come to beside them.
    const slack = 2 * 1024 ** 2;
    expect(medium - 4096 ** 2 * 4).toBeGreaterThan(slack);
    limitManagedRenderBytes(engine, ultra + slack);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const level of ["ultra", "high", "ultra", "medium"]) {
      run(`quality ${level}`);
      const before = work().drawn;
      await frames(30);
      expect(session.snapshot(), level).toMatchObject({
        appliedRevision: session.snapshot().result.revision, result: { message: "Rendering settings presented." },
        effective: { render: { quality: { lighting: { profile: level } } } } });
      expect(work().drawn, level).toBeGreaterThan(before);
    }
    expect(warn.mock.calls.flat().filter((text) => /render memory/.test(String(text)))).toEqual([]);
  }, 30_000);

  it("draws a level that does not fit without the effects it names, and all of the next one that does", async () => {
    const [ultra] = await reservedAt("ultra") as [number];
    const { engine, session, frames, run, work } = await startPlay(undefined, true);
    run("quality medium");
    await frames(30);
    limitManagedRenderBytes(engine, ultra - 512 * 1024);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    run("quality ultra");
    let before = work().drawn;
    await frames(30);
    expect(work().drawn).toBeGreaterThan(before);
    const { result, effective } = session.snapshot();
    expect(result).toMatchObject({ status: "clamped", message: expect.stringMatching(/Left out for lack of render memory: Real-Time Reflections.*needs \d+ MiB, \d+ MiB free/) });
    // Only what has no room goes, and what is left out reads off.
    expect(spatial(effective!.render)).toMatchObject({ reflections: false, occlusion: true });
    expect(warn.mock.calls.flat().filter((text) => /Left out for lack of render memory/.test(String(text)))).toHaveLength(1);
    run("quality medium");
    before = work().drawn;
    await frames(30);
    expect(work().drawn).toBeGreaterThan(before);
    expect(session.snapshot()).toMatchObject({ result: { message: "Rendering settings presented." }, effective: { render: { effects: { reflections: { enabled: true } } } } });
  }, 30_000);

  it("moves every Material with a Quality Switch to the new level, one a frame, its post-process ones too, and holds no frame for it", async () => {
    const { play, frames, run, work } = await startPlay(undefined, true, SWITCHED());
    const meshes = spawnBoxes(play);
    const placed = new Float32Array(snapshotFloatCount(8));
    writeSnapshotHeader(placed, { frameId: 2, tickIndex: 2, actorCount: 6, scriptMs: 0, physicsMs: 0 });
    [[0, 1, 0], [5, 8, -5], [0, 3, -10], [-2, 1, 2], [0, 1, 2], [2, 1, 2]].forEach(([x, y, z], index) => writeActorSlot(placed, index, {
      slotId: index + 1, position: { x: x!, y: y!, z: z! }, rotation: index === 1 ? { x: 0.3827, y: 0, z: 0, w: 0.9239 } : { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 }, flags: SNAPSHOT_FLAG_VISIBLE }));
    play.pushSnapshot(placed);
    await frames(20);
    const graded = () => play.scene.materials.filter((material) => material.name.startsWith("material:grade"));
    const before = meshes.map((mesh) => mesh.material), grade = graded(), { drawn, graphBuilds } = work();
    expect([before.every(Boolean), grade.length]).toEqual([true, 1]);
    const moved: string[] = [], built: number[] = [];
    let added = 0;
    play.scene.onNewMaterialAddedObservable.add((material) => { if (/^material:(a|b|plain)/.test(material.name)) added += 1; });
    run("quality materials low");
    for (let frame = 0; frame < 20; frame++) {
      added = 0;
      await frames(1);
      built.push(added);
      moved.push(meshes.map((mesh, index) => mesh.isEnabled() && mesh.isVisible ? mesh.material === before[index] ? "0" : "1" : "-").join(""));
    }
    // Each goes over once, one after the other, and is never hidden for it; what follows no quality stays.
    expect([...new Set(moved)]).toEqual(["100", "110"]);
    expect([Math.max(...built), built.reduce((sum, count) => sum + count, 0)]).toEqual([1, 2]);
    expect(graded()).toHaveLength(1);
    expect(graded()[0]).not.toBe(grade[0]);
    // The pass drew its Material of the level before meanwhile, so no graph was built; any change of a level checks one frame more.
    expect([work().graphBuilds - graphBuilds, 20 - (work().drawn - drawn)]).toEqual([0, 1]);
    // Another group's level, that of Textures too, changes none of them.
    const low = meshes.map((mesh) => mesh.material);
    run("quality lighting low");
    run("quality textures high");
    await frames(10);
    expect(meshes.map((mesh) => mesh.material)).toEqual(low);
  }, 30_000);

  it("has every Material at the level in force as a load ends, also those it built before that changed", async () => {
    const color = { kind: "color", value: [0.5, 0.25, 0.75, 1] } satisfies MaterialParameterValue;
    let meshes: ReturnType<typeof spawnBoxes> = [], built: unknown[] = [], ended: unknown[] = [];
    const { frames } = await startPlay(undefined, true, SWITCHED(), async (play) => {
      meshes = spawnBoxes(play);
      // The second has its Material to itself: nothing else in the load asks for that again.
      play.applyCommand({ type: "setMaterialParameter", slotId: 5, materialAssetGuid: "b", parameterName: "Tint", parameter: color });
      built = meshes.map((mesh) => mesh.material);
      // Engine Settings of the device change while the load still goes on, before any frame.
      play.setLocalQualityOverrides(qualityPresetPatch("low", "materials"));
      await play.prewarmSceneMaterials();
      ended = meshes.map((mesh) => mesh.material);
    });
    expect(built.every(Boolean)).toBe(true);
    expect(ended.map((material, index) => material !== built[index])).toEqual([true, true, false]);
    // Nothing is left to change once the game shows.
    await frames(10);
    expect(meshes.map((mesh) => mesh.material)).toEqual(ended);
  }, 30_000);

  it("compiles a load's only Material at the level in force as it ends, and not at the one before", async () => {
    const engine = sharedEngine(), compiled: unknown[] = [];
    let built: NodeMaterial | null = null, ended: NodeMaterial | null = null, high = -1;
    const documents = SWITCHED(), doc = documents.get("b")!;
    // High in a program of its own, and not only with other numbers.
    doc.nodes.push({ id: "time", type: "input.time", position: { x: 0, y: 0 }, properties: {} });
    doc.edges = [...doc.edges.filter((edge) => edge.targetNodeId !== "switch"), { id: "e-time", sourceNodeId: "time", sourcePinId: "time", targetNodeId: "switch", targetPinId: "high" }];
    await startPlay(engine, true, documents, async (play) => {
      const [box] = spawnBoxes(play, ["b"]);
      built = box!.material as NodeMaterial;
      await vi.waitFor(() => expect(built!.buildIsInProgress).toBe(false));
      high = built.buildId;
      play.setLocalQualityOverrides(qualityPresetPatch("low", "materials"));
      const create = engine.createEffect.bind(engine);
      engine.createEffect = ((...args: Parameters<typeof create>) => { compiled.push((args[0] as { vertex?: unknown }).vertex); return create(...args); }) as typeof create;
      await play.prewarmSceneMaterials();
      ended = box!.material as NodeMaterial;
    });
    expect(ended).not.toBe(built);
    expect(compiled).toContain(`nodeMaterial${ended!.buildId}`);
    expect(compiled).not.toContain(`nodeMaterial${high}`);
  }, 30_000);

  it("applies a change that changes no drawn setting with no texture, no graph build and no held frame", async () => {
    const { engine, play, session, frames, run, work } = await startPlay();
    /** Runs a console line or request, then ten frames: textures created, growth, graph builds and frames not drawn. */
    const step = async (change: string | (() => void)) => {
      const textures = new Set(live(engine));
      const before = { memory: memory(engine), ...work() };
      if (typeof change === "string") run(change);
      else change();
      const peak = await frames(10);
      const after = work();
      return {
        created: live(engine).filter((texture) => !textures.has(texture)).length,
        grown: { textures: peak.textures - before.memory.textures, bytes: peak.bytes - before.memory.bytes },
        graphBuilds: after.graphBuilds - before.graphBuilds,
        held: 10 - (after.drawn - before.drawn),
      };
    };
    const nothing = { created: 0, grown: { textures: 0, bytes: 0 }, graphBuilds: 0, held: 0 };
    // No session override to clear: the session sends the renderer nothing.
    expect(await step("quality reset")).toEqual(nothing);
    // Mirrors already draw everything at High: only the geometry level's label changes, to Custom and back.
    expect(await step("quality geometry mirrors everything")).toEqual(nothing);
    expect(session.snapshot()).toMatchObject({ appliedRevision: 1, effective: { render: { quality: { geometry: { mirrorReflections: "everything", preset: "custom" } } } } });
    expect(await step("quality reset")).toEqual(nothing);
    expect(session.snapshot()).toMatchObject({ appliedRevision: 2, effective: { render: { quality: { geometry: { mirrorReflections: "everything", preset: "high" } } } } });
    // A game's Set Scalability writes the Resolution Scale the level already has: the resolution group turns Custom,
    // then back. The resolution level the view moved to since stays.
    play.scaling.configureQuality({ scale: 0.8 });
    await frames(10);
    expect(await step(() => session.request({ kind: "patch", render: { quality: { resolution: { scale: 1 } } } }))).toEqual(nothing);
    expect(session.snapshot()).toMatchObject({ appliedRevision: 3, effective: { render: { quality: { resolution: { preset: "custom" } } } } });
    expect(await step("quality reset")).toEqual(nothing);
    expect(play.scaling.getLevel()).toBe(1.25);
  });

  it("turns post-processing back on without compiling a program again, whatever Play's keep let go meanwhile", async () => {
    const { engine, frames, run } = await startPlay();
    const compiled = () => new Map(Object.entries((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects));
    const before = compiled();
    run("postprocessing off");
    await frames(20);
    // The keep lets go of what was not drawn lately once a scene's programs outnumber its budget; here it lets go of
    // all of them.
    releaseKeptEffects(engine);
    run("postprocessing on");
    await frames(20);
    const after = compiled();
    // Every program drawn before is the same Effect again: none compiled a second time.
    const compiledAgain = [...before].filter(([key, effect]) => after.get(key) !== effect).length;
    expect({ programs: before.size, compiledAgain }).toEqual({ programs: 15, compiledAgain: 0 });
    // The hold ends once the view draws with post-processing on again: back at Medium shadows, the programs only High
    // draws go with the keep.
    run("postprocessing off");
    await frames(20);
    run("quality shadows medium");
    run("postprocessing on");
    await frames(20);
    releaseKeptEffects(engine);
    await frames(5);
    const medium = compiled();
    // The Screen-Space Shadows stage, which Medium does not draw; a hold that never ended keeps it. Without them the
    // geometry pass starts from the scene's depth: it draws no variant of the crate, which reflects nothing, and
    // occlusion's march, blur and compose read that depth. The surfaces draw the variant they drew at High: whether a
    // tier has screen shadows is bound, not compiled.
    expect([...before.keys()].filter((key) => !medium.has(key))).toHaveLength(5);
  });

  // The Feature Test Check's Profile switches a setting on, then restores it with `quality reset` and its own off
  // command before each baseline. Every switch builds the world graph again, and each build makes the stack entry's
  // pass anew; back in a state already drawn, the view links nothing and holds the programs it held.
  it("links no program again when a step and its restore build the graph again, round after round", async () => {
    const { engine, frames, run, work } = await startPlay(sharedEngine(), true);
    const compiled = () => new Set(Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects));
    const rounds: Array<{ programs: number; linked: number; graphBuilds: number }> = [];
    let known = compiled();
    for (let round = 0; round < 4; round++) {
      const builds = work().graphBuilds;
      for (const [step, restore] of [
        [["worlddebug geometryonce off"], ["quality reset", "worlddebug geometryonce on"]],
        [["quality shadows medium"], ["quality reset"]],
        [["postprocessing off"], ["quality reset", "postprocessing on"]],
      ]) {
        for (const line of step) run(line);
        await frames(15);
        for (const line of restore) run(line);
        await frames(15);
      }
      const now = compiled();
      rounds.push({ programs: now.size, linked: [...now].filter((effect) => !known.has(effect)).length, graphBuilds: work().graphBuilds - builds });
      known = now;
    }
    // The first round compiles each step's own programs; later rounds draw them from the Effect cache.
    const [, ...later] = rounds;
    for (const round of rounds) expect(round.graphBuilds).toBeGreaterThanOrEqual(3);
    for (const round of later) expect({ programs: round.programs, linked: round.linked }).toEqual({ programs: rounds[0]!.programs, linked: 0 });
  }, 60_000);

  it("never holds more textures than the larger of the states before and after a step or its restore", async () => {
    const { engine, frames, run } = await startPlay();
    const counts: Record<string, { before: number; peak: number; after: number }> = {};
    const step = async (label: string, lines: string[]) => {
      const before = memory(engine);
      for (const line of lines) run(line);
      const peak = await frames(20);
      const after = memory(engine);
      counts[label] = { before: before.textures, peak: peak.textures, after: after.textures };
      // Bytes too: the replaced graph's targets go before its replacement allocates, and nothing else allocates.
      expect(peak.bytes, label).toBeLessThanOrEqual(Math.max(before.bytes, after.bytes));
    };
    // The Profile's order: each step, then `quality reset` and the step's own restore. A session quality change
    // retains the replaced graph until its replacement presents; a post-processing switch replaces it at once.
    await step("MSAA off", ["antialiasing method off"]);
    await step("MSAA restore", ["quality reset"]);
    await step("post off", ["postprocessing off"]);
    await step("post restore", ["quality reset", "postprocessing on"]);
    await step("shadows medium", ["quality shadows medium"]);
    await step("shadows restore", ["quality reset"]);
    await step("MSAA and post off", ["antialiasing method off", "postprocessing off"]);
    await step("MSAA and post restore", ["quality reset", "postprocessing on"]);
    // 23 at High: the 14 the view's graph allocates (multisampled scene colour and depth, geometry buffers, the spatial
    // stages' and bloom's targets, of which ambient occlusion's single-channel march and blur take a pair of their own
    // beside the reflection stages' half-scale RGBA pair, and High's reduced volumetric march, at a quarter scale, a
    // target of its own) and 9 the session holds besides (the sun's
    // shadow atlas among them, and the 1 × 1 cube lit programs bind while no environment lights the Scene). Post off
    // leaves the multisampled scene colour and depth, and with MSAA off too the view draws into the backbuffer; Medium
    // shadows draw no Screen-Space Shadows, whose half-size RGBA target the graph shares with a spatial stage's, so the
    // count is the same. The peak is the larger state, with no allowance above it.
    // Two counts differ from that. Until the view first draws with post-processing off the session holds 8, not 9:
    // the 1 × 1 RGBA placeholder bound where a sampler has no texture is made then and stays (22 before, 23 after).
    // And without MSAA the scene depth takes the texture of the spatial geometry pass's depth, which that pass
    // discards before the objects pass starts and clears it: one texture fewer (21).
    expect(counts).toEqual({
      "MSAA off": { before: 22, peak: 22, after: 21 },
      "MSAA restore": { before: 21, peak: 22, after: 22 },
      "post off": { before: 22, peak: 11, after: 11 },
      "post restore": { before: 11, peak: 23, after: 23 },
      "shadows medium": { before: 23, peak: 23, after: 23 },
      "shadows restore": { before: 23, peak: 23, after: 23 },
      "MSAA and post off": { before: 23, peak: 9, after: 9 },
      "MSAA and post restore": { before: 9, peak: 23, after: 23 },
    });
  });

  it("returns to the same textures, managed reservations and programs after every Play stop", async () => {
    const engine = sharedEngine();
    // NullEngine leaves a cube render target's texture detached, so disposing the target cannot release it; a WebGL
    // Engine binds its own empty cube where no environment lights a Scene and allocates none.
    enableHeadlessCubeTargets(engine);
    const programs = () => new Set(Object.values((engine as unknown as { _compiledEffects: Record<string, Effect> })._compiledEffects));
    const before = memory(engine);
    const stops: Array<{ memory: Memory; reservations: ReturnType<typeof managedRenderReservations>; programs: Set<Effect>; kept: number }> = [];
    for (let cycle = 0; cycle < 3; cycle++) {
      const { play } = await startPlay(engine);
      const playing = managedRenderReservations(engine).reservedBytes;
      play.dispose();
      await play.whenReleased();
      // As the next world view's first frame ends the bridge to it.
      releaseBridgedEffects(engine);
      const stop = { memory: memory(engine), reservations: managedRenderReservations(engine), programs: programs(), kept: keptEffectCount(engine) };
      stops.push(stop);
      // Of the session's textures only the shadow atlas, parked for the next Scene, outlives it.
      const parked = parkedShadowAtlasTextures(engine);
      expect({ textures: stop.memory.textures - parked.length,
        bytes: stop.memory.bytes - parked.reduce((sum, texture) => sum + estimateTextureBytes(texture), 0) }, `cycle ${cycle}`).toEqual(before);
      expect(stop.reservations.reservedBytes, `cycle ${cycle}`).toBeLessThan(playing);
      // Only the Play keep holds programs past the stop.
      expect(stop.programs.size, `cycle ${cycle}`).toBe(stop.kept);
    }
    expect(stops[0].kept).toBeGreaterThan(0);
    // Each later Play draws the programs the first kept, links none of its own, and stops where the first stopped.
    const [first, ...later] = stops;
    for (const stop of later) {
      const linked = [...stop.programs].filter((effect) => !first.programs.has(effect)).length;
      expect({ ...stop, programs: stop.programs.size, linked }).toEqual({ ...first, programs: first.programs.size, linked: 0 });
    }
  });
});
