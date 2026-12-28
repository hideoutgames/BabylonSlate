import { afterEach, describe, expect, it, vi } from "vitest";
import { ACTOR_FRAMING_MIN_RADIUS } from "./actor-framing";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ScenePerformancePriority } from "@babylonjs/core/scene";
import { ShaderMaterial } from "@babylonjs/core/Materials/shaderMaterial";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { createDefaultTilemapPayload, normalizeTilesetPayload, setTile } from "@haptic/assets";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  DEFAULT_SCENE_SKYBOX_ACTOR_ID,
  DEFAULT_SCENE_SUN_ACTOR_ID,
  DEFAULT_SCENE_SUN_COMPONENT_ID,
} from "@haptic/core";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";
import { createEngine } from "./editor-engine";
import { isEngineDefaultMaterial } from "./default-material";
import { GRID_MESH_NAME, CAMERA_BOUNDS_MESH_NAME } from "./editor-grid";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { editorComponentMeshName, editorMeshName } from "./scene-loader";
import { createTilemapMeshes } from "./tilemap-mesh";
import { visualMeshes } from "./visual-meshes";

class FakeCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  readonly listeners = new Map<string, Set<EventListener>>();

  addEventListener(type: string, listener: EventListener): void {
    const set = this.listeners.get(type) ?? new Set<EventListener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: EventListener): void {
    this.listeners.get(type)?.delete(listener);
  }

  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
    };
  }
}

function activeMeshesOf(scene: {
  render: () => void;
  getActiveMeshes: () => { data: unknown[]; length: number };
}): unknown[] {
  // The coordinated editor collects each presented frame; loading alone no
  // longer manufactures a frozen list containing off-frustum geometry.
  scene.render();
  const active = scene.getActiveMeshes();
  return active.data.slice(0, active.length);
}

function sceneMaps(scene: { useMaterialMeshMap: boolean; useClonedMeshMap: boolean }) {
  const geometries = (scene as unknown as { _geometriesByUniqueId: unknown })
    ._geometriesByUniqueId;
  return {
    materials: scene.useMaterialMeshMap,
    clones: scene.useClonedMeshMap,
    geometries: geometries != null,
  };
}

describe("p20-editor-scene-freeze", () => {
  const handles: Array<{ dispose: () => void }> = [];
  const engines: NullEngine[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.dispose();
    }
    while (engines.length > 0) {
      engines.pop()?.dispose();
    }
  });

  function sharedEngine(): NullEngine {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    return engine;
  }

  function editorHandle() {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
    });
    handles.push(handle);
    return handle;
  }

  function playHandle() {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      playMode: true,
    });
    handles.push(handle);
    return handle;
  }

  it("leaves the scene's own textures sampled as they were when Pixel-Perfect frames the 2D view", () => {
    const editor = editorHandle();
    // Engine data such as the BRDF lookup and render targets: nearest or clamped sampling would break them.
    const texture = new Texture(null, editor.scene, false, false, Texture.TRILINEAR_SAMPLINGMODE);
    editor.editor!.setViewportMode("2d");
    editor.editor!.setPixelPerfect({ pixelsPerUnit: 100 });
    expect([texture.samplingMode, texture.wrapU, texture.wrapV])
      .toEqual([Texture.TRILINEAR_SAMPLINGMODE, Texture.WRAP_ADDRESSMODE, Texture.WRAP_ADDRESSMODE]);
  });

  it("constructs editor and Play scenes with unique-id lookup maps", () => {
    const editor = editorHandle();
    const play = playHandle();
    expect(sceneMaps(editor.scene)).toEqual({
      materials: true,
      clones: true,
      geometries: true,
    });
    expect(sceneMaps(play.scene)).toEqual({
      materials: true,
      clones: true,
      geometries: true,
    });
    expect(editor.scene.skipPointerMovePicking).toBe(true);
    expect(play.scene.skipPointerMovePicking).toBe(true);
    expect(play.scene.performancePriority).toBe(
      ScenePerformancePriority.Intermediate,
    );
    expect(editor.scene.performancePriority).toBe(
      ScenePerformancePriority.BackwardCompatible,
    );
    expect(play.scene.autoClear).toBe(true);
    expect(editor.scheduler.shouldRender(0)).toBe(true);
  });

  it("collects structural edits without freezing the coordinated editor's active queue", () => {
    const handle = editorHandle();
    expect(handle.scene._activeMeshesFrozen).toBe(false);

    const freeze = vi.spyOn(handle.scene, "freezeActiveMeshes");
    const base = createDefaultScene();
    const actor = base.actors.find((entry) => entry.id === "actor-1");
    expect(actor).toBeDefined();
    actor!.transform = {
      ...actor!.transform,
      position: [3, 0, 0],
    };
    freeze.mockClear();
    handle.loadScene(base);
    expect(freeze).not.toHaveBeenCalled();
    expect(handle.scene._activeMeshesFrozen).toBe(false);

    freeze.mockClear();
    handle.loadScene({
      ...base,
      actors: [...base.actors, createActor("extra", "Extra", { components: [createMeshComponent("extra-mesh", "box")] })],
    });
    expect(freeze).not.toHaveBeenCalled();
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(activeMeshesOf(handle.scene)).toContain(handle.editor!.sync.meshForActor("extra"));
  });

  it("keeps animated tiles on their first frame while the editor view renders", () => {
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const engine = sharedEngine();
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
      sharedEngine: engine,
      editor: true,
    });
    handles.push(handle);
    const tilemap = {
      ...setTile(createDefaultTilemapPayload(), "layer-1", 0, 0, 1),
      tilesets: [{ guid: "atlas", firstGid: 1, tileCount: 2 }],
    };
    const tileset = normalizeTilesetPayload({
      atlasWidth: 32,
      tiles: [{ id: 1, animation: [1, 2] }],
    });
    const root = createTilemapMeshes(handle.scene, "map", tilemap, new Map([["atlas", tileset]]), 1, 1);
    const animated = root.getChildMeshes().find((mesh) => mesh.name.endsWith(":anim"));
    expect(animated).toBeDefined();
    const firstFrame = [...animated!.getVerticesData(VertexBuffer.UVKind)!];
    const renderLoop = runRenderLoop.mock.calls[0]![0];
    // Each time falls in the second 100 ms tile frame of a running clock.
    for (now of [150, 350, 550]) renderLoop();
    expect(handle.renderDiagnostics().presentation!.attempted).toBeGreaterThan(0);
    expect([...animated!.getVerticesData(VertexBuffer.UVKind)!]).toEqual(firstFrame);
  });

  it("collects a visible box actor on the next editor frame", () => {
    const handle = editorHandle();
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const mesh = handle.editor?.sync.meshForActor("hero");
    expect(mesh).not.toBeNull();
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(activeMeshesOf(handle.scene)).toContain(mesh);
  });

  it("culls an off-frustum box without freezing the scene queue", () => {
    const handle = editorHandle();
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("far", "Far", {
          transform: {
            position: [50_000, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const mesh = handle.editor?.sync.meshForActor("far");
    expect(mesh).not.toBeNull();
    handle.scene.updateTransformMatrix();
    expect(mesh!.isInFrustum(handle.scene.frustumPlanes)).toBe(false);
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(handle.scene.skipFrustumClipping).toBe(false);
    expect(activeMeshesOf(handle.scene)).not.toContain(mesh);
  });

  it("draws a loaded Scene's meshes outside the view once, unpresented, before its first presented frame", async () => {
    const engine = sharedEngine();
    // The test draws the frames: no timer draws one while a load step is awaited.
    engine.customAnimationFrameRequester = { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} };
    const runRenderLoop = vi.spyOn(engine, "runRenderLoop");
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true });
    handles.push(handle);
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("far", "Far", {
          transform: { position: [50_000, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const mesh = handle.editor!.sync.meshForActor("far")!;
    handle.scene.updateTransformMatrix();
    expect(mesh.isInFrustum(handle.scene.frustumPlanes)).toBe(false);
    const draws = vi.spyOn(mesh, "render");
    const renderLoop = runRenderLoop.mock.calls[0]![0];
    const frame = async () => {
      engine.onBeginFrameObservable.notifyObservers(engine);
      renderLoop();
      engine.onEndFrameObservable.notifyObservers(engine);
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    // The load, as the viewport runs it: shaders, then the first presented frame.
    await handle.prewarmSceneMaterials();
    /** References to every Effect the box's draw wrappers hold. */
    const references = () => mesh.subMeshes[0]!._drawWrappers.reduce((total, wrapper) => total + (wrapper?.effect?._refCount ?? 0), 0);
    const warmed = references();
    expect(warmed).toBeGreaterThan(0);
    let presented = false;
    const presenting = handle.presentFirstFrame().then(() => { presented = true; });
    await frame();
    // Drawn without view culling, behind the loading dialog: the load has not presented its first frame yet.
    expect(draws).toHaveBeenCalled();
    expect(presented).toBe(false);
    for (let attempt = 0; attempt < 20 && !presented; attempt++) await frame();
    await presenting;
    // The draw kept its Effects compiled only while it ran: an edited Scene's Materials come and go.
    expect(references()).toBe(warmed);
    // The view culls by its frustum again: the box outside it draws no more.
    expect(handle.scene.skipFrustumClipping).toBe(false);
    draws.mockClear();
    await frame();
    expect(draws).not.toHaveBeenCalled();
  });

  it("collects a formerly off-frustum box after a camera move without reapplying the scene", () => {
    const handle = editorHandle();
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("far", "Far", {
          transform: {
            position: [50_000, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const mesh = handle.editor?.sync.meshForActor("far");
    expect(mesh).not.toBeNull();
    const freeze = vi.spyOn(handle.scene, "freezeActiveMeshes");
    freeze.mockClear();
    handle.editor!.camera.frame(mesh!.getAbsolutePosition(), 1200);
    handle.scene.updateTransformMatrix();
    expect(freeze).not.toHaveBeenCalled();
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(activeMeshesOf(handle.scene)).toContain(mesh);
  });

  it("frames an actor once at a pull-back distance without locking the camera to the mesh", () => {
    const handle = editorHandle();
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          transform: {
            position: [8, 0, 0],
            rotation: [0, 0, 0, 1],
            scale: [1, 1, 1],
          },
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const editor = handle.editor!;
    const mesh = editor.sync.meshForActor("hero")!;
    editor.camera.camera.radius = 0.5;
    editor.frameActors(["hero"]);
    editor.camera.camera.getViewMatrix();

    expect(editor.camera.camera.target).not.toBe(mesh.getAbsolutePosition());
    expect(editor.camera.camera.target.x).toBeCloseTo(8, 1);
    expect(editor.camera.camera.radius).toBeGreaterThanOrEqual(ACTOR_FRAMING_MIN_RADIUS);
    expect(editor.camera.camera.radius).toBeGreaterThan(editor.camera.camera.minZ);

    const framedTarget = editor.camera.camera.target.clone();
    mesh.position.x = 40;
    mesh.computeWorldMatrix(true);
    editor.camera.camera.getViewMatrix();
    expect(editor.camera.camera.target.x).toBeCloseTo(framedTarget.x, 5);
    expect(editor.camera.camera.target.y).toBeCloseTo(framedTarget.y, 5);
    expect(editor.camera.camera.target.z).toBeCloseTo(framedTarget.z, 5);
  });

  it("re-frames the same actor to the viewing radius after a close zoom", () => {
    const handle = editorHandle();
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const editor = handle.editor!;
    editor.frameActors(["hero"]);
    editor.camera.camera.radius = 0.5;
    editor.frameActors(["hero"]);
    editor.camera.camera.getViewMatrix();
    expect(editor.camera.camera.radius).toBeGreaterThanOrEqual(ACTOR_FRAMING_MIN_RADIUS);
  });

  it("removes a hidden editor grid from active drawing without discarding its mesh", () => {
    const handle = editorHandle();
    const grid = handle.editor?.grid.mesh;
    expect(grid?.name).toBe(GRID_MESH_NAME);
    expect(grid?.alwaysSelectAsActiveMesh).toBe(true);
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(activeMeshesOf(handle.scene)).toContain(grid);

    handle.editor?.grid.setVisible(false);
    expect(grid?.isVisible).toBe(true);
    expect(grid?.visibility).toBe(0);
    expect(
      (grid?.material as ShaderMaterial).serialize().floats.gridVisible,
    ).toBe(0);
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(activeMeshesOf(handle.scene)).not.toContain(grid);
  });

  it("collects 2D camera bounds after grid settings change", () => {
    const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
    const handle = createEngine(canvas, {
      sharedEngine: sharedEngine(),
      editor: true,
      viewportMode: "2d",
    });
    handles.push(handle);
    handle.loadScene(createDefaultScene("2d"));
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    handle.editor!.setGridSettings({
      tileSize: 1,
      tileSubdivisions: 4,
      cameraBounds2D: { width: 32, height: 18 },
      showGrid: false,
    });
    const bounds = handle.scene.getMeshByName(CAMERA_BOUNDS_MESH_NAME);
    expect(bounds).not.toBeNull();
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(activeMeshesOf(handle.scene)).toContain(bounds);
    expect(
      (bounds!.material as ShaderMaterial).serialize().floats.boundsVisible,
    ).toBe(1);
  });

  it("collects the editor grid after hide, reload and show", () => {
    const handle = editorHandle();
    const grid = handle.editor?.grid;
    expect(grid).toBeTruthy();
    grid!.setVisible(false);
    handle.loadScene(createDefaultScene());
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(grid!.mesh.isVisible).toBe(true);
    expect(grid!.mesh.visibility).toBe(0);
    expect(
      (grid!.mesh.material as ShaderMaterial).serialize().floats.gridVisible,
    ).toBe(0);
    grid!.setVisible(true);
    expect(grid!.mesh.isVisible).toBe(true);
    expect(grid!.mesh.visibility).toBe(1);
    expect(
      (grid!.mesh.material as ShaderMaterial).serialize().floats.gridVisible,
    ).toBe(1);
    expect(activeMeshesOf(handle.scene)).toContain(grid!.mesh);
  });

  it("collects adopted GLB parts while retaining static world matrices", async () => {
    const handle = editorHandle();
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.assetGuid = "model-1";
    handle.loadScene({
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    });
    handle.setMeshAssets({
      modelBytes: new Map([["model-1", encodeTriangleGlb()]]),
    });
    await handle.whenEditorModelsReady();
    const root = handle.editor?.sync.meshForActor("hero");
    expect(root).not.toBeNull();
    const parts = visualMeshes(root!).filter((part) => part.getTotalVertices() > 0);
    expect(parts.length).toBeGreaterThan(0);
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    const active = activeMeshesOf(handle.scene);
    expect(parts.some((part) => active.includes(part))).toBe(true);
    expect(root!.isWorldMatrixFrozen).toBe(true);
  });

  it("moves the selection gizmo to the mesh an async visual load replaces the actor root with", async () => {
    const handle = editorHandle();
    const editor = handle.editor!;
    handle.setMeshAssets({ modelBytes: new Map([["model-1", encodeTriangleGlb()]]) });
    handle.loadScene({ ...createDefaultScene(), actors: [createActor("hero", "Hero", { components: [createMeshComponent("c1", "box")] })] });
    editor.setSelectedActors(["hero"]);
    const box = editor.sync.meshForActor("hero");
    expect(editor.gizmos.attachedMesh()).toBe(box);

    // The model stages beside the box and replaces it once loaded, after the apply finished.
    const model = createMeshComponent("c1", "box");
    model.properties.assetGuid = "model-1";
    handle.loadScene({ ...createDefaultScene(), actors: [createActor("hero", "Hero", { components: [model] })] });
    await handle.whenEditorModelsReady();
    const root = editor.sync.meshForActor("hero");
    expect(root).not.toBe(box);
    expect(box!.isDisposed()).toBe(true);
    expect(editor.gizmos.attachedMesh()).toBe(root);
  });

  it("freezes static actor world matrices and unfreezes them on gizmo drag", () => {
    const handle = editorHandle();
    const editor = handle.editor;
    expect(editor).not.toBeNull();
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", {
          components: [createMeshComponent("c1", "box")],
        }),
      ],
    });
    const mesh = editor!.sync.meshForActor("hero");
    expect(mesh).not.toBeNull();
    expect(mesh!.isWorldMatrixFrozen).toBe(true);

    editor!.gizmos.setTool("translate");
    editor!.setSelectedActors(["hero"]);
    editor!.gizmos.positionGizmo.xGizmo.dragBehavior.onDragStartObservable.notifyObservers(
      {} as never,
    );
    expect(mesh!.isWorldMatrixFrozen).toBe(false);

    editor!.gizmos.positionGizmo.xGizmo.dragBehavior.onDragEndObservable.notifyObservers(
      {} as never,
    );
    expect(mesh!.isWorldMatrixFrozen).toBe(true);
  });

  it("does not freeze skybox, billboard, or grid world matrices", () => {
    const handle = editorHandle();
    handle.loadScene(createDefaultScene());
    const skybox = handle.editor?.sync.meshForActor(DEFAULT_SCENE_SKYBOX_ACTOR_ID);
    expect(skybox).not.toBeNull();
    expect(skybox!.isWorldMatrixFrozen).toBe(false);

    const grid = handle.editor?.grid.mesh;
    expect(grid?.name).toBe(GRID_MESH_NAME);
    expect(grid!.isWorldMatrixFrozen).toBe(false);

    const icon = handle.scene.getMeshByName(
      editorComponentMeshName(
        DEFAULT_SCENE_SUN_ACTOR_ID,
        DEFAULT_SCENE_SUN_COMPONENT_ID,
      ),
    );
    expect(icon).not.toBeNull();
    expect(icon!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(icon!.isWorldMatrixFrozen).toBe(false);
  });

  it("freezes scene materials except those open for editing", () => {
    const handle = editorHandle();
    const document = createDefaultMaterialDocument();
    handle.setMaterialDocuments(new Map([["mat-1", document]]));
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.materialGuid = "mat-1";
    handle.loadScene({
      ...createDefaultScene(),
      actors: [createActor("hero", "Hero", { components: [mesh] })],
    });
    const visual = handle.scene.getMeshByName(editorMeshName("hero"));
    expect(visual?.material).toBeTruthy();
    expect(visual!.material!.isFrozen).toBe(true);
    const def = handle.scene.materials.find(isEngineDefaultMaterial);
    expect(def).toBeInstanceOf(NodeMaterial);
    expect(def!.isFrozen).toBe(true);

    handle.setEditingMaterialGuids(new Set(["mat-1"]));
    expect(visual!.material!.isFrozen).toBe(false);
    expect(def!.isFrozen).toBe(true);

    handle.setEditingMaterialGuids(new Set());
    expect(visual!.material!.isFrozen).toBe(true);
  });

  it("warms compiled and default materials before first draw", async () => {
    const handle = editorHandle();
    const document = createDefaultMaterialDocument();
    handle.setMaterialDocuments(new Map([["mat-1", document]]));
    const mesh = createMeshComponent("c1", "box");
    mesh.properties.materialGuid = "mat-1";
    handle.loadScene({
      ...createDefaultScene(),
      actors: [
        createActor("hero", "Hero", { components: [mesh] }),
        createActor("default", "Default", { components: [createMeshComponent("c2", "box")] }),
      ],
    });
    const visual = handle.scene.getMeshByName(editorMeshName("hero"));
    const assigned = visual?.material;
    const def = handle.scene.materials.find(isEngineDefaultMaterial);
    expect(assigned).toBeTruthy();
    expect(def).toBeTruthy();
    const assignedWarm = vi.spyOn(assigned!, "forceCompilationAsync");
    const defaultWarm = vi.spyOn(def!, "forceCompilationAsync");
    await handle.prewarmSceneMaterials();
    expect(assignedWarm).toHaveBeenCalled();
    expect(defaultWarm).toHaveBeenCalled();
  });

  it("keeps the editor queue unfrozen after shader warm", async () => {
    const handle = editorHandle();
    handle.loadScene(createDefaultScene());
    const freeze = vi.spyOn(handle.scene, "freezeActiveMeshes");
    freeze.mockClear();
    await handle.prewarmSceneMaterials();
    expect(freeze).not.toHaveBeenCalled();
    expect(handle.scene._activeMeshesFrozen).toBe(false);
    expect(handle.scene.skipFrustumClipping).toBe(false);
  });

  it("leaves Play's Materials to Babylon's Intermediate priority, which freezes each once ready so later checks skip its defines", async () => {
    // The break: Play recomputing every Material's defines on each draw (a second freeze mechanism would be one too).
    const handle = playHandle();
    handle.setMaterialDocuments(new Map([["mat-1", createDefaultMaterialDocument()]]));
    handle.applyCommand({ type: "assignMesh", slotId: 1, meshKind: "box", meshAssetGuid: null });
    handle.applyCommand({ type: "assignMaterial", slotId: 1, materialAssetGuid: "mat-1" });
    await handle.prewarmSceneMaterials();
    const material = handle.scene.materials.find((entry) => entry.name === "material:mat-1") as NodeMaterial;
    const mesh = handle.scene.meshes.find((entry) => entry.material === material && entry.subMeshes?.length);
    expect(mesh).toBeTruthy();
    const subMesh = mesh!.subMeshes[0]!;
    expect(material.isReadyForSubMesh(mesh!, subMesh)).toBe(true);
    expect(material.isFrozen).toBe(true);
    const prepare = vi.spyOn(material as unknown as { _prepareDefinesForAttributes: () => void }, "_prepareDefinesForAttributes");
    handle.scene.incrementRenderId();
    expect(material.isReadyForSubMesh(mesh!, subMesh)).toBe(true);
    expect(prepare).not.toHaveBeenCalled();
  });

  it("skips editor material freeze on Play after prewarm", async () => {
    const handle = playHandle();
    handle.setMaterialDocuments(
      new Map([["mat-1", createDefaultMaterialDocument()]]),
    );
    handle.applyCommand({
      type: "assignMesh",
      slotId: 1,
      meshKind: "box",
      meshAssetGuid: null,
    });
    handle.applyCommand({
      type: "assignMaterial",
      slotId: 1,
      materialAssetGuid: "mat-1",
    });
    await handle.prewarmSceneMaterials();
    expect(handle.playMeshMaterialNames()).toEqual(
      expect.arrayContaining(["material:mat-1"]),
    );
    const material = handle.scene.materials.find(
      (entry) => entry.name === "material:mat-1",
    );
    expect(material).toBeTruthy();
    // Play Intermediate sets checkReadyOnlyOnce via isReadyForSubMesh. Skip
    // applyEditorMaterialFreeze so a later unfreeze is not immediately
    // re-frozen by setEditingMaterialGuids / a second prewarm helper.
    material!.unfreeze();
    handle.setEditingMaterialGuids(new Set());
    expect(material!.isFrozen).toBe(false);
  });
});
