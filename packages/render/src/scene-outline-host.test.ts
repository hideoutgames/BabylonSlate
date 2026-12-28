import { afterEach, describe, expect, it } from "vitest";
import { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createActor, createDefaultScene, createMeshComponent, normalizePixelArtSettings, outlineBindings, type PixelArtSettings } from "@haptic/core";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { SceneOutlineHost, isOutlineOnlySceneEdit } from "./scene-outline-host";
import { EditorSceneSync } from "./editor-scene-sync";
import { setSceneRenderSettings } from "./scene-render-mode";
import { allowSceneScreenShadows } from "./render-settings";
import { GRID_MESH_NAME } from "./editor-grid";
import { encodeTriangleGlb } from "./glb-test-fixtures";
import { SHARED_OUTLINE_ATTRIBUTE, STRICT_SPLIT_CHECK_INTERVAL, verifySharedOutlineCulls } from "./shared-outline";
import { markWaterSurfaceMesh } from "./water-mesh-surface";
import { ViewportShadingOverlay } from "./viewport-shading-mode";

const cleanups: (() => void)[] = [];
afterEach(() => { for (const dispose of cleanups.splice(0)) dispose(); });
function setup(invalidate = () => {}) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const renderer = new SceneRenderCoordinator(scene);
  const host = new SceneOutlineHost(scene, renderer, invalidate);
  cleanups.push(() => { host.dispose(); renderer.dispose(); engine.dispose(); });
  return { scene, host };
}
function authored(actorId: string, width = 2) {
  return outlineBindings(actorId, [{ id: "ink", classId: "OutlineComponent", properties: { color: [1, 0, 0], width } }]);
}

describe("authored scene outline host", () => {
  it("applies live fade only to global CEL without camera-driven membership or style uploads", () => {
    const { scene, host } = setup();
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -3), scene);
    const mesh = MeshBuilder.CreateBox("actor", {}, scene);
    setSceneRenderSettings(scene, { mode: "cel" }, { outlineDistanceFadeEnabled: true, outlineFadeStart: 2, outlineFadeEnd: 5 });
    host.replaceActors([{ id: "actor", meshes: [mesh], bindings: authored("actor") }]);
    host.setSelection(["actor"]);
    host.refreshSettings(); host.view.prepare();
    expect(host.view.contributions.get("global")?.distanceFade).toEqual({ start: 2, end: 5 });
    expect(host.view.contributions.get("component:actor:ink")?.distanceFade).toBeUndefined();
    expect(host.view.contributions.get("selection")?.distanceFade).toBeUndefined();
    const before = host.view.diagnostics();
    camera.position.z = -10;
    host.refreshSettings(); host.view.prepare();
    expect(host.view.diagnostics()).toEqual(before);
    setSceneRenderSettings(scene, { mode: "cel" }, { outlineDistanceFadeEnabled: false, outlineFadeStart: 2, outlineFadeEnd: 5 });
    host.refreshSettings();
    expect(host.view.contributions.get("global")?.distanceFade).toBeUndefined();
    expect(host.view.contributions.get("component:actor:ink")?.width).toBe(2);
  });
  it("keeps a selection's targets only while an actor with a mesh can be outlined by its silhouette", () => {
    let invalidated = 0;
    const { scene, host } = setup(() => { invalidated += 1; });
    const flat = MeshBuilder.CreatePlane("flat", {}, scene), box = MeshBuilder.CreateBox("box", {}, scene);
    const actor = (id: string, ...meshes: AbstractMesh[]) => ({ id, meshes, bindings: [] });
    host.keepSelectionTargets((id) => id !== "flat");
    // Elements outlined by their bounds, and an actor whose model is still loading.
    host.replaceActors([actor("flat", flat), actor("box")]);
    expect(host.view.planned).toBe(false);
    expect(host.outlinableMeshes().size).toBe(0);
    invalidated = 0;
    host.replaceActors([actor("flat", flat), actor("box", box)]);
    expect(host.view.plansGroup("selection")).toBe(true);
    expect([...host.outlinableMeshes()]).toEqual([box]);
    expect(invalidated).toBe(1);
    // An edit that changes nothing about it asks for no frame.
    host.replaceActors([actor("box", box), actor("flat", flat)]);
    expect(invalidated).toBe(1);
    host.replaceActors([actor("flat", flat)]);
    expect(host.view.planned).toBe(false);
    host.replaceActors([actor("box", box)]);
    // Show Outlines off.
    host.keepSelectionTargets(null);
    expect(host.view.planned).toBe(false);
    expect(host.outlinableMeshes().size).toBe(0);
  });
  it("draws only the strict occluders that can cover an outlined actor or its stroke", () => {
    const { scene, host } = setup();
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    camera.setTarget(Vector3.Zero());
    const box = (name: string, x: number, z: number) => {
      const mesh = MeshBuilder.CreateBox(name, {}, scene);
      mesh.position.set(x, 0, z);
      return mesh;
    };
    const outlined = box("outlined", 0, 0);
    const front = box("in front", 0, -5);
    const behind = box("behind", 0, 10);
    const beside = box("beside on screen", 5, 0);
    const behindCamera = box("behind camera", 0, -20);
    // Spans the camera plane, so its screen bounds are unknown and it stays.
    const floor = MeshBuilder.CreateGround("floor", { width: 40, height: 40 }, scene);
    floor.position.y = -0.5;
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    host.replaceActors([
      { id: "outlined", meshes: [outlined], bindings: authored("outlined") },
      ...[front, behind, beside, behindCamera, floor].map((mesh) => ({ id: mesh.name, meshes: [mesh], bindings: [] })),
    ]);
    expect(host.view.meshesForGroup("strict")).toHaveLength(6);
    expect(host.view.strictOccludersFor(camera, 512, 256)).toEqual([outlined, front, floor]);
    // Moving the camera to look at the other box changes what can cover the outline.
    camera.position.set(5, 0, -10);
    camera.setTarget(new Vector3(5, 0, 0));
    expect(host.view.strictOccludersFor(camera, 512, 256)).toEqual([outlined, floor]);
  });
  it("lists, for a mask seeded from the scene's depth, the outlined actor and only the occluders that depth lacks", () => {
    const { scene, host } = setup();
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    camera.setTarget(Vector3.Zero());
    const box = (name: string, z: number) => {
      const mesh = MeshBuilder.CreateBox(name, {}, scene);
      mesh.position.set(0, 0, z);
      return mesh;
    };
    const outlined = box("outlined", 0);
    const wall = box("wall in front", -5);
    const pane = box("glass pane in front", -3);
    const farPane = box("glass pane behind", 10);
    const glass = new StandardMaterial("glass", scene);
    glass.alpha = 0.5;
    pane.material = farPane.material = glass;
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    host.replaceActors([
      { id: "outlined", meshes: [outlined], bindings: authored("outlined") },
      ...[wall, pane, farPane].map((mesh) => ({ id: mesh.name, meshes: [mesh], bindings: [] })),
    ]);
    // What the pass probes: the wall's depth comes with the scene's, the panes' does not.
    expect(host.view.meshesForGroup("strict", true)).toEqual([outlined, pane, farPane]);
    expect(host.view.meshesForGroup("strict")).toEqual([outlined, wall, pane, farPane]);
    // What a frame draws: of those, what can cover the outline.
    expect(host.view.strictOccludersFor(camera, 512, 256, true)).toEqual([outlined, pane]);
    // A wall that turns to glass joins the frame's occluders at once.
    wall.material = glass;
    expect(host.view.strictOccludersFor(camera, 512, 256, true)).toEqual([outlined, wall, pane]);
  });
  it("keeps the selection outline of a solid mesh the Wireframe viewport mode draws as wires", () => {
    const { scene, host } = setup();
    const mode = new ViewportShadingOverlay(scene);
    const solid = MeshBuilder.CreateBox("solid", {}, scene);
    solid.material = new StandardMaterial("solid", scene);
    const wire = MeshBuilder.CreateBox("wire", {}, scene);
    wire.material = new StandardMaterial("wire", scene);
    wire.material.wireframe = true;
    mode.setMode("wireframe");
    host.replaceActors([{ id: "actor", meshes: [solid, wire], bindings: [] }]);
    host.setSelection(["actor"]);
    expect(host.selection.selected()).toEqual([solid]);
    mode.setMode("pbr");
    expect(host.selection.selected()).toEqual([solid]);
  });
  it("selects triangle visuals without admitting line or wireframe topology", () => {
    const { scene, host } = setup();
    const solid = MeshBuilder.CreateBox("solid", {}, scene);
    const lines = MeshBuilder.CreateLines("lines", { points: [Vector3.Zero(), Vector3.Up()] }, scene);
    const wire = MeshBuilder.CreateBox("wire", {}, scene);
    wire.material = new StandardMaterial("wire", scene);
    wire.material.fillMode = Material.WireFrameFillMode;
    host.replaceActors([{ id: "actor", meshes: [solid, lines, wire], bindings: [] }]);
    host.setSelection(["actor"]);
    expect(host.selection.selected()).toEqual([solid]);
    expect(host.view.contributions.get("selection")?.targets.flatMap(target => target.meshes)).toEqual([solid]);
    host.selection.clear();
    expect(host.view.contributions.has("selection")).toBe(false);
    expect(solid.renderOutline).toBeFalsy();
  });
  it("recognizes only outline edits for the graph-preserving authoring route", () => {
    const previous = createDefaultScene();
    const actor = createActor("a", "A", { components: [createMeshComponent("mesh")] });
    previous.actors = [actor];
    const next = structuredClone(previous);
    next.actors[0]!.components.push({ id: "ink", classId: "OutlineComponent", properties: { width: 3 } });
    next.settings.celShading = { outlinesEnabled: false, outlineWidth: 4,
      outlineDistanceFadeEnabled: true, outlineFadeStart: 20, outlineFadeEnd: 60 };
    expect(isOutlineOnlySceneEdit(previous, next)).toBe(true);
    next.actors[0]!.transform.position[0] = 3;
    expect(isOutlineOnlySceneEdit(previous, next)).toBe(false);
  });

  it("compares replaced actors and scene fields when an edit keeps untouched actors by identity", () => {
    const previous = createDefaultScene();
    const first = createActor("a", "A", { components: [createMeshComponent("mesh-a")] });
    const second = createActor("b", "B", { components: [createMeshComponent("mesh-b")] });
    previous.actors = [first, second];
    const withOutline = { ...second, components: [...second.components, { id: "ink", classId: "OutlineComponent", properties: { width: 3 } }] };
    const outlineEdit = { ...previous, actors: [first, withOutline] };
    expect(isOutlineOnlySceneEdit(previous, previous)).toBe(true);
    expect(isOutlineOnlySceneEdit(previous, outlineEdit)).toBe(true);
    expect(isOutlineOnlySceneEdit(outlineEdit, previous)).toBe(true);
    expect(isOutlineOnlySceneEdit(previous, { ...outlineEdit, name: "Renamed" })).toBe(false);
    expect(isOutlineOnlySceneEdit(previous, { ...previous, actors: [first, { ...second, name: "Renamed" }] })).toBe(false);
    expect(isOutlineOnlySceneEdit(previous, { ...previous, actors: [first] })).toBe(false);
    expect(isOutlineOnlySceneEdit(previous, { ...previous, actors: [first, second, withOutline] })).toBe(false);
    expect(isOutlineOnlySceneEdit(previous, { ...previous, actors: [second, first] })).toBe(false);
  });

  it("keeps regular instance model parts while excluding a separately authored child actor", () => {
    const { scene } = setup();
    const sync = new EditorSceneSync(scene);
    const document = createDefaultScene();
    document.actors = [createActor("parent", "Parent", { components: [createMeshComponent("parent-mesh")] }),
      createActor("child", "Child", { parentId: "parent", components: [createMeshComponent("child-mesh")] })];
    sync.apply(document);
    const parent = sync.meshForActor("parent")!, child = sync.meshForActor("child")!;
    const source = MeshBuilder.CreateBox("model-source", {}, scene);
    const part = source.createInstance("model-instance"); part.parent = parent;
    expect(sync.visualMeshesForActor("parent")).toContain(part);
    expect(sync.visualMeshesForActor("parent")).not.toContain(child);
    expect(parent.isWorldMatrixFrozen).toBe(true);
    expect(scene._activeMeshesFrozen).toBe(false);
    sync.dispose();
  });
  it("keeps grouped instance identities and survivors when selection or a component is removed", () => {
    const { scene, host } = setup();
    setSceneRenderSettings(scene, { mode: "cel" });
    const source = MeshBuilder.CreateBox("asset", {}, scene);
    const first = source.createInstance("first"), second = source.createInstance("second");
    const part = MeshBuilder.CreateBox("model-part", {}, scene);
    host.replaceActors([{ id: "a", meshes: [first, part], bindings: authored("a") },
      { id: "b", meshes: [second], bindings: [] }]);
    host.setSelection(["b"]);
    expect(host.view.owner.identityFor(first)).toBe(host.view.owner.identityFor(part));
    expect(host.view.owner.identityFor(second)).not.toBe(host.view.owner.identityFor(first));
    const identity = host.view.owner.identityFor(second);
    host.setActor("a", [first, part], []);
    expect(host.view.contributions.has("component:a:ink")).toBe(false);
    expect(host.view.contributions.get("global")?.targets.map((target) => target.key)).toEqual(["a", "b"]);
    expect(host.selection.selected()).toEqual([second]);
    host.selection.clear();
    expect(host.view.contributions.has("selection")).toBe(false);
    expect(host.view.owner.identityFor(second)).toBe(identity);
    expect(part.renderOutline).toBeFalsy();
  });

  it("publishes staged editor model outlines without freezing the FrameGraph active queue", async () => {
    const { scene, host } = setup();
    new UniversalCamera("camera", new Vector3(0, 0, -3), scene);
    const sync = new EditorSceneSync(scene, undefined, {
      onAfterApply: () => host.setActor("model", sync.visualMeshesForActor("model"), authored("model")),
    });
    try {
      sync.setMeshAssets({ modelBytes: new Map([
        ["model-a", encodeTriangleGlb()], ["model-b", encodeTriangleGlb()],
      ]) });
      let document = createDefaultScene();
      document.actors = [createActor("model", "Model", { components: [createMeshComponent("mesh")] })];
      sync.apply(document);
      host.setSelection(["model"]);
      for (const assetGuid of ["model-a", "model-b"]) {
        const previous = sync.meshForActor("model")!;
        document = structuredClone(document);
        document.actors[0]!.components[0]!.properties.assetGuid = assetGuid;
        sync.apply(document);
        await sync.whenEditorModelsReady();
        expect(previous.isDisposed()).toBe(true);
        expect(scene._activeMeshesFrozen).toBe(false);
        expect(host.selection.selected().map((mesh) => mesh.getTotalVertices())).toEqual([3]);
        expect(host.view.contributions.get("component:model:ink")).toMatchObject({ color: [1, 0, 0], width: 2 });
      }
    } finally { sync.dispose(); }
  });

  it("updates a late replacement without touching another actor and leaves repeated snapshots unchanged", () => {
    const { scene, host } = setup();
    const a = MeshBuilder.CreateBox("a", {}, scene), b = MeshBuilder.CreateBox("b", {}, scene);
    const bindings = authored("a");
    host.replaceActors([{ id: "a", meshes: [a], bindings }, { id: "b", meshes: [b], bindings: authored("b") }]);
    host.setSelection(["a"]);
    const revision = host.view.revision;
    host.replaceActors([{ id: "a", meshes: [a], bindings }, { id: "b", meshes: [b], bindings: authored("b") }]);
    expect(host.view.revision).toBe(revision);
    a.dispose();
    const loaded = MeshBuilder.CreateBox("loaded-part", {}, scene);
    host.setActor("a", [loaded], bindings);
    expect(host.selection.selected()).toEqual([loaded]);
    expect(host.view.contributions.get("component:a:ink")?.targets[0]?.meshes).toEqual([loaded]);
    expect(host.view.meshesForGroup("strict")).toEqual([loaded, b]);
    expect(host.view.contributions.get("component:b:ink")?.targets[0]?.meshes).toEqual([b]);
    host.removeActor("a");
    expect(host.selection.selected()).toEqual([]);
    expect(host.view.contributions.get("component:b:ink")?.targets[0]?.meshes).toEqual([b]);
  });

  it("preserves the complete host snapshot when replacement identities are rejected", () => {
    const { scene, host } = setup();
    const a = MeshBuilder.CreateBox("a", {}, scene), b = MeshBuilder.CreateBox("b", {}, scene);
    host.replaceActors([{ id: "a", meshes: [a], bindings: authored("a") }]);
    host.setSelection(["a"]);
    const revision = host.view.revision, identity = host.view.owner.identityFor(a);
    expect(() => host.replaceActors([{ id: "b", meshes: [b], bindings: authored("b") },
      { id: "conflict", meshes: [b], bindings: authored("conflict") }])).toThrow(/same actor key/);
    expect(host.view.revision).toBe(revision);
    expect(host.view.owner.identityFor(a)).toBe(identity);
    expect(host.view.contributions.get("component:a:ink")?.targets[0]?.meshes).toEqual([a]);
    host.setSelection([]); host.setSelection(["a"]);
    expect(host.selection.selected()).toEqual([a]);
    expect(host.view.contributions.has("component:b:ink")).toBe(false);
  });

  it("records spawns without republishing while nothing is outlined, then outlines every recorded actor", () => {
    let invalidations = 0;
    const { scene, host } = setup(() => invalidations++);
    const [a, b, c, d] = ["a", "b", "c", "d"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    host.setActor("a", [a!], []);
    const before = invalidations;
    host.setActor("b", [b!], []);
    host.setActor("c", [c!], []);
    host.removeActor("b");
    host.setActor("renamed", [c!], [], "c");
    expect(invalidations).toBe(before);
    expect(host.view.active).toBe(false);
    host.setActor("d", [d!], authored("d"));
    expect(invalidations).toBeGreaterThan(before);
    expect(host.view.meshesForGroup("strict")).toEqual([a, c, d]);
    setSceneRenderSettings(scene, { mode: "cel" });
    host.refreshSettings();
    expect(host.view.contributions.get("global")?.targets.map((target) => target.key)).toEqual(["a", "d", "renamed"]);
  });

  it("publishes a batch once, identifying its actors in call order as one publish per call would", () => {
    let invalidations = 0;
    const { scene, host } = setup(() => invalidations++);
    const [a, b, transient] = ["a", "b", "t"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    const revision = host.view.revision;
    host.batch(() => {
      host.setActor("b", [b!], authored("b"));
      host.setActor("t", [transient!], authored("t"));
      host.removeActor("t");
      host.setActor("a", [a!], authored("a"));
      expect(host.view.revision).toBe(revision);
    });
    expect(host.view.revision).toBe(revision + 1);
    expect(invalidations).toBe(1);
    // Separate publishes identify b, t and a in turn, where one publish would identify a and b sorted. The lower
    // identity wins an outline tie, so the order is visible.
    expect(["b", "t", "a"].map((key) => host.view.owner.identityForKey(key))).toEqual([1, 2, 3]);
    expect([...host.view.contributions.keys()]).toEqual(["component:b:ink", "component:a:ink"]);
    expect(host.view.meshesForGroup("strict")).toEqual([b, a]);
  });

  it("refuses a batched call over identity capacity where its own publish would, keeping the calls before it", () => {
    const { scene, host } = setup();
    const [a, b, c] = ["a", "b", "c"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    const owner = host.view.owner;
    owner.identify(Array.from({ length: owner.identityRoom - 2 }, (_, index) => `earlier-${index}`));
    let continued = false;
    expect(() => host.batch(() => {
      host.setActor("a", [a!], authored("a"));
      host.setActor("b", [b!], authored("b"));
      host.setActor("c", [c!], authored("c"));
      continued = true;
    })).toThrow(/capacity/);
    expect(continued).toBe(false);
    expect([...host.view.contributions.keys()]).toEqual(["component:a:ink", "component:b:ink"]);
    expect(owner.identityForKey("c")).toBe(0);
  });

  it("falls back to one publish per call when a batch is refused, keeping every call but the refused one", () => {
    const { scene, host } = setup();
    const [shared, b] = ["shared", "b"].map((name) => MeshBuilder.CreateBox(name, {}, scene));
    expect(() => host.batch(() => {
      host.setActor("a", [shared!], authored("a"));
      host.setActor("conflict", [shared!], authored("conflict"));
      host.setActor("b", [b!], authored("b"));
    })).toThrow(/same actor key/);
    expect([...host.view.contributions.keys()]).toEqual(["component:a:ink", "component:b:ink"]);
    expect(["a", "conflict", "b"].map((key) => host.view.owner.identityForKey(key))).toEqual([1, 0, 2]);
  });

  it("gives water no CEL outline, only what stands in it, but keeps the one an Outline component or the selection asks for", () => {
    const { scene, host } = setup();
    const box = MeshBuilder.CreateBox("box", {}, scene), lake = MeshBuilder.CreateGround("lake", {}, scene), sea = MeshBuilder.CreateGround("sea", {}, scene);
    markWaterSurfaceMesh(lake); markWaterSurfaceMesh(sea);
    setSceneRenderSettings(scene, { mode: "cel" });
    host.replaceActors([{ id: "box", meshes: [box], bindings: [] }, { id: "lake", meshes: [lake], bindings: [] }, { id: "sea", meshes: [sea], bindings: authored("sea") }]);
    host.setSelection(["lake"]);
    host.refreshSettings();
    const keys = (contribution: string) => host.view.contributions.get(contribution)?.targets.map((target) => target.key);
    expect(keys("global")).toEqual(["box"]);
    expect(keys("component:sea:ink")).toEqual(["sea"]);
    expect(keys("selection")).toEqual(["lake"]);
    // It still hides the outlines behind it.
    expect(host.view.meshesForGroup("strict")).toEqual(expect.arrayContaining([box, lake, sea]));
    // Nothing but water: no CEL outline at all.
    host.setSelection([]);
    host.replaceActors([{ id: "lake", meshes: [lake], bindings: [] }]);
    expect(host.view.contributions.has("global")).toBe(false);
  });
  it("keeps editor guides out of gameplay masks and removes only global CEL on a mode change", () => {
    const { scene, host } = setup();
    const mesh = MeshBuilder.CreateBox("receiver", {}, scene);
    const guide = MeshBuilder.CreateBox(GRID_MESH_NAME, {}, scene);
    setSceneRenderSettings(scene, { mode: "cel" });
    host.replaceActors([{ id: "a", meshes: [mesh, guide], bindings: authored("a") }]);
    host.refreshSettings();
    expect(host.view.meshesForGroup("strict")).toEqual([mesh]);
    setSceneRenderSettings(scene, { mode: "pbr" });
    host.refreshSettings();
    expect(host.view.contributions.has("global")).toBe(false);
    expect(host.view.contributions.has("component:a:ink")).toBe(true);
    host.removeActor("a");
    expect(host.view.active).toBe(false);
  });
  it("outlines every actor with Pixel Art's own style in either Render Mode while a world view draws it, in place of CEL's", () => {
    const { scene, host } = setup();
    // A world view's Scene, which alone draws Pixel Art.
    allowSceneScreenShadows(scene, () => false);
    const mesh = MeshBuilder.CreateBox("actor", {}, scene);
    host.replaceActors([{ id: "actor", meshes: [mesh], bindings: [] }]);
    const global = () => { host.refreshSettings(); return host.view.contributions.get("global"); };
    const art = (settings: Partial<PixelArtSettings>) => normalizePixelArtSettings({ enabled: true, ...settings });
    setSceneRenderSettings(scene, { mode: "cel", pixelArt: art({ outlinesEnabled: true, outlineColor: [1, 0, 0], outlineWidth: 2, outlineSurfaceTint: 0.5 }) });
    expect(global()).toMatchObject({ kind: "global", color: [1, 0, 0], width: 2, surfaceTint: 0.5 });
    expect(global()?.distanceFade).toBeUndefined();
    // Pixel Art without its outlines draws none, although CEL's are on: there are never two.
    setSceneRenderSettings(scene, { mode: "cel", pixelArt: art({ outlinesEnabled: false }) });
    expect(global()).toBeUndefined();
    // In PBR too, with its fade.
    setSceneRenderSettings(scene, { mode: "pbr", pixelArt: art({ outlinesEnabled: true, outlineDistanceFadeEnabled: true, outlineFadeStart: 200, outlineFadeEnd: 900 }) });
    expect(global()).toMatchObject({ width: 1, surfaceTint: 0, distanceFade: { start: 200, end: 900 } });
    // Without Pixel Art, CEL's own again.
    setSceneRenderSettings(scene, { mode: "cel" });
    expect(global()).toMatchObject({ width: 1.5 });
    expect(global()?.surfaceTint).toBeUndefined();
    setSceneRenderSettings(scene, { mode: "pbr" });
    expect(global()).toBeUndefined();
  });
  it("leaves a preview's Scene, which never draws Pixel Art, CEL's outlines", () => {
    const { scene, host } = setup();
    host.replaceActors([{ id: "actor", meshes: [MeshBuilder.CreateBox("actor", {}, scene)], bindings: [] }]);
    setSceneRenderSettings(scene, { mode: "cel", pixelArt: normalizePixelArtSettings({ enabled: true, outlinesEnabled: false }) });
    host.refreshSettings();
    expect(host.view.contributions.get("global")).toMatchObject({ width: 1.5 });
  });
});

/**
 * Strict culls of successive frames: the outlined box at the origin seen from -10 on Z, `front` between them, `behind`
 * past it, `beside` next to it on screen and a floor spanning the camera plane.
 */
describe("strict outline cull between frames", () => {
  afterEach(() => verifySharedOutlineCulls(false));
  function frame() {
    const { scene, host } = setup();
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    camera.setTarget(Vector3.Zero());
    const box = (name: string, x: number, z: number) => {
      const mesh = MeshBuilder.CreateBox(name, {}, scene);
      mesh.position.set(x, 0, z);
      return mesh;
    };
    const outlined = box("outlined", 0, 0), front = box("front", 0, -5), behind = box("behind", 0, 10), beside = box("beside", 5, 0);
    const floor = MeshBuilder.CreateGround("floor", { width: 40, height: 40 }, scene);
    floor.position.y = -0.5;
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    const move = (mesh: typeof outlined, x: number) => { mesh.position.x = x; mesh.computeWorldMatrix(true); };
    const actors = [outlined, front, behind, beside, floor];
    const publish = (inked: readonly string[]) => host.replaceActors(actors.map((mesh) =>
      ({ id: mesh.name, meshes: [mesh], bindings: inked.includes(mesh.name) ? authored(mesh.name) : [] })));
    publish(["outlined"]);
    const cull = () => host.view.strictOccludersFor(camera, 512, 256).map((mesh) => mesh.name);
    return { scene, host, outlined, front, behind, beside, move, publish, cull };
  }

  it("follows members outlined and no longer outlined", () => {
    const { publish, cull } = frame();
    expect(cull()).toEqual(["outlined", "front", "floor"]);
    // Outlined, the box behind is a member, drawn whatever covers it, ahead of the occluders.
    publish(["outlined", "behind"]);
    expect(cull()).toEqual(["outlined", "behind", "front", "floor"]);
    publish(["outlined"]);
    expect(cull()).toEqual(["outlined", "front", "floor"]);
  });

  it("follows occluders that move into and out of view, hide or turn off", () => {
    const { front, beside, move, cull } = frame();
    move(beside, 0.5); move(front, 30);
    expect(cull()).toEqual(["outlined", "beside", "floor"]);
    move(front, 0);
    expect(cull()).toEqual(["outlined", "front", "beside", "floor"]);
    front.isVisible = false;
    beside.setEnabled(false);
    expect(cull()).toEqual(["outlined", "floor"]);
  });

  it("walks no occluder, and says no stroke shows, in a frame where no outlined member can show", () => {
    const { host, outlined, move, cull } = frame();
    move(outlined, 40);
    expect(cull()).toEqual([]);
    expect(host.view.strictStrokesShow).toBe(false);
    move(outlined, 0);
    expect(cull()).toEqual(["outlined", "front", "floor"]);
    expect(host.view.strictStrokesShow).toBe(true);
  });

  it("strokes every actor with CEL outlines on", () => {
    const { scene, host, cull } = frame();
    setSceneRenderSettings(scene, { mode: "cel" });
    host.refreshSettings();
    expect(cull()).toEqual(["outlined", "front", "behind", "beside", "floor"]);
    expect(host.view.strictStrokesShow).toBe(true);
  });

  it("keeps an unstroked instance of an outlined instance's source as a member, and walks occluders only for the stroke", () => {
    const { scene, host } = setup();
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    camera.setTarget(Vector3.Zero());
    const source = MeshBuilder.CreateBox("source", {}, scene);
    source.position.y = 100;
    // An instance starts at its source's position.
    const inked = source.createInstance("inked"), plain = source.createInstance("plain");
    inked.position.set(40, 0, 0); plain.position.set(0, 0, 0);
    const front = MeshBuilder.CreateBox("front", {}, scene);
    front.position.z = -5;
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    host.replaceActors([
      { id: "inked", meshes: [inked], bindings: authored("inked") },
      { id: "plain", meshes: [plain], bindings: [] }, { id: "front", meshes: [front], bindings: [] },
    ]);
    const cull = () => host.view.strictOccludersFor(camera, 512, 256).map((mesh) => mesh.name);
    // The plain instance carries its source's identity stream, so it is a member; it strokes nothing.
    expect(cull()).toEqual(["plain"]);
    expect(host.view.strictStrokesShow).toBe(false);
    inked.position.x = 1; inked.computeWorldMatrix(true);
    expect(cull()).toEqual(["inked", "plain", "front"]);
    expect(host.view.strictStrokesShow).toBe(true);
  });

  it("heals a membership changed behind its back at the next periodic check, which the verifier counts until then", () => {
    const { host, behind, cull } = frame();
    verifySharedOutlineCulls(true);
    expect(cull()).toEqual(["outlined", "front", "floor"]);
    // An identity stream no publish or registration announced makes `behind` a member; the kept split says otherwise.
    const streams = behind.instancedBuffers;
    behind.instancedBuffers = { [SHARED_OUTLINE_ATTRIBUTE]: 0 };
    try {
      expect(cull()).toEqual(["outlined", "front", "floor"]);
      expect(host.view.cullDiagnostics()).toEqual({ splitChecks: 0, healedSplits: 0, checks: 2, mismatches: 1 });
      // The kept split is checked on the interval's cull after the one that made it, and replaced.
      for (let index = 1; index < STRICT_SPLIT_CHECK_INTERVAL; index++) cull();
      expect(host.view.cullDiagnostics()).toEqual({ splitChecks: 1, healedSplits: 1, checks: STRICT_SPLIT_CHECK_INTERVAL + 1,
        mismatches: STRICT_SPLIT_CHECK_INTERVAL - 1 });
      expect(cull()).toEqual(["outlined", "behind", "front", "floor"]);
      expect(host.view.cullDiagnostics().mismatches).toBe(STRICT_SPLIT_CHECK_INTERVAL - 1);
    } finally {
      // A plain mesh has no instance storage for Babylon's disposal to release.
      behind.instancedBuffers = streams;
    }
  });
});
