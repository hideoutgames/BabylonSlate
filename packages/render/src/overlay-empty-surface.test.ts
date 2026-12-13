import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { createActor, type SerializedComponent } from "@haptic/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { drawsEmptySurface } from "./overlay-empty-surface";
import { createOverlayPanelMesh, type OverlayPanelMeshOptions } from "./overlay-panel-mesh";
import { setSceneDrawBatching } from "./overlay-draw-batcher";
import { overlayVisualStyle } from "./overlay-visual-style";
import { createMeshForComponent } from "./scene-component-mesh";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { createSnapshotSceneBinding } from "./snapshot-binding";
import { createPlayMesh } from "./snapshot-visual-factory";
import { createTestEngine } from "./test-support/test-engine";
import { unlitBinding } from "./unlit-material-blocks";
import { isUnlitMaterial } from "./unlit-material";
import { restoreUserInterfaceFallback } from "./user-interface-material";

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

function testScene(): Scene {
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  return scene;
}

/** A User Interface Material and a surface-domain one, by guid, as the material library resolves them. */
function materials(scene: Scene) {
  const byGuid = new Map(["ui", "surface"].map((domain) =>
    [domain, Object.assign(new StandardMaterial(domain, scene), { metadata: { materialDomain: domain } })]));
  return { byGuid, resolveMaterial: (guid: string) => byGuid.get(guid) ?? null };
}

const panelOptions = (overrides: Partial<OverlayPanelMeshOptions>): OverlayPanelMeshOptions => ({
  source: "texture", textureGuid: null, materialGuid: null,
  marginLeft: 0.1, marginRight: 0.1, marginTop: 0.1, marginBottom: 0.1, hitTest: "ignore", ...overrides,
});

const component = (classId: string, properties: Record<string, unknown> = {}): SerializedComponent => ({ id: "c", classId, properties });

describe("empty 2D surfaces", () => {
  it("draws a 2D Panel with no image or User Interface Material as nothing, and shows one that has either", () => {
    const scene = testScene();
    const { byGuid, resolveMaterial } = materials(scene);
    const panel = (overrides: Partial<OverlayPanelMeshOptions>) =>
      createOverlayPanelMesh(scene, "panel", panelOptions(overrides), { pixelsPerUnit: 100, resolveMaterial });
    const drawn = (mesh: AbstractMesh) => mesh.visibility > 0;
    expect([
      panel({}), panel({ source: "material" }), panel({ source: "material", materialGuid: "surface" }),
      panel({ destWidth: 0, destHeight: 0 }),
    ].map(drawn)).toEqual([false, false, false, false]);
    expect([panel({ textureGuid: "image" }), panel({ source: "material", materialGuid: "ui" })].map(drawn)).toEqual([true, true]);
    // Its Material follows: a User Interface Material shows it, its fallback coming back empties it again.
    const swapped = panel({ source: "material" });
    swapped.material = byGuid.get("ui")!;
    expect([drawn(swapped), drawsEmptySurface(swapped)]).toEqual([true, false]);
    expect(restoreUserInterfaceFallback(swapped)).toBe(true);
    expect([drawn(swapped), drawsEmptySurface(swapped)]).toEqual([false, true]);
  });

  it.each(["editor", "Play"] as const)("draws a 2D Material without a User Interface Material, and a 2D Button, as nothing in the %s", (mode) => {
    const scene = testScene();
    const { resolveMaterial } = materials(scene);
    const actor = createActor("a", "A", { classId: "SceneLayerActor" });
    const build = (kind: "2dmaterial" | "2dbutton", guid?: string) => mode === "editor"
      ? createMeshForComponent(scene, `editorActor:a|${kind}`, actor,
        component(kind === "2dmaterial" ? "2DMaterialComponent" : "2DButtonComponent", guid ? { materialGuid: guid } : {}), { resolveMaterial })
      : createPlayMesh(scene, 1, kind, guid ?? null, Object.assign(createSnapshotSceneBinding(), { resolveMaterial }), `actor-1|${kind}`);
    expect([build("2dmaterial"), build("2dmaterial", "surface"), build("2dbutton")].map((mesh) => mesh.visibility)).toEqual([0, 0, 0]);
    expect(build("2dmaterial", "ui").visibility).toBe(1);
  });

  it.each(["editor", "Play"] as const)("draws a 2D Button with its User Interface state Material in the %s, and nothing without one", (mode) => {
    const scene = testScene();
    const { byGuid, resolveMaterial } = materials(scene);
    const actor = createActor("a", "A", { classId: "SceneLayerActor" });
    // The editor resolves the Normal Material (Disabled while Is Enabled is off); Play is sent the current state's.
    const build = (properties: Record<string, unknown>, played: string | null) => mode === "editor"
      ? createMeshForComponent(scene, "editorActor:a|b", actor, component("2DButtonComponent", properties), { resolveMaterial })
      : createPlayMesh(scene, 1, "2dbutton", played, Object.assign(createSnapshotSceneBinding(), { resolveMaterial }), "actor-1|b");
    const shown = build({ normalMaterialGuid: "ui" }, "ui");
    expect([shown.visibility, shown.material]).toEqual([1, byGuid.get("ui")]);
    expect(build({ normalMaterialGuid: "surface" }, "surface").visibility).toBe(0);
    expect(build({ hoveredMaterialGuid: "ui" }, null).visibility).toBe(0);
    if (mode === "editor") {
      expect(build({ normalMaterialGuid: "surface", disabledMaterialGuid: "ui", enabled: false }, null).visibility).toBe(1);
      expect(build({ normalMaterialGuid: "ui", disabledMaterialGuid: "surface", enabled: false }, null).visibility).toBe(0);
    }
    // Still a hit area in Play.
    if (mode === "Play") expect(shown.isPickable).toBe(true);
  });

  it("draws a 2D Texture with no texture as a solid 100 × 100 quad in its Tint", () => {
    const scene = testScene();
    const actor = createActor("a", "A", { classId: "SceneLayerActor" });
    const quad = createMeshForComponent(scene, "editorActor:a|t", actor, component("2DTextureComponent", { tint: [1, 0.5, 0.25, 1] }));
    expect(quad.visibility).toBe(1);
    expect(isUnlitMaterial(quad.material)).toBe(true);
    expect(unlitBinding(quad)).toMatchObject({ texture: null, color: [1, 1, 1], alpha: 1 });
    expect(overlayVisualStyle(quad).tint).toEqual([1, 0.5, 0.25, 1]);
    const box = quad.getBoundingInfo().boundingBox;
    expect([box.maximum.x - box.minimum.x, box.maximum.y - box.minimum.y]).toEqual([100, 100]);
  });

  it("draws an empty panel's children and not the panel, in Play", async () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine({
      renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1,
    }));
    const compositor = new SceneLayerCompositor({ engine });
    disposers.push(() => { void compositor.dispose(); engine.dispose(); });
    const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    setSceneDrawBatching(scene, false);
    const root = new Mesh("actor-1", scene);
    root.isVisible = false;
    const panel = createOverlayPanelMesh(scene, "actor-1|panel", panelOptions({ destWidth: 4, destHeight: 2 }), { pixelsPerUnit: 100 });
    panel.parent = root;
    const child = createOverlayPanelMesh(scene, "actor-2|panel", panelOptions({ textureGuid: "image" }), { pixelsPerUnit: 100 });
    child.parent = root;
    await compositor.prepare("hud", () => {});
    const drawn: string[] = [];
    const render = Mesh.prototype.render;
    vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) {
      drawn.push(this.name);
      return render.apply(this, args);
    });
    engine.beginFrame();
    try { compositor.render(); } finally { engine.endFrame(); }
    expect(drawn).toEqual(["actor-2|panel"]);
    // Still there to lay out, hit and clip: enabled, visible to picks, with its rectangle.
    expect([panel.isEnabled(), panel.isVisible, panel.getTotalVertices() > 0]).toEqual([true, true, true]);
  });
});
