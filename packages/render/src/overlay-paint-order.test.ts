import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { overlayPaintOrder } from "@haptic/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ForwardSceneFrameGraph } from "./framegraph-forward-scene";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { setSceneDrawBatching } from "./overlay-draw-batcher";
import { configureOverlayPaintOrder, overlayHardCutouts, OverlayPaintOrder, overlayPaintKeysByName, setOverlayHardCutouts } from "./overlay-paint-order";
import { applyOverlayUnlitMaterial } from "./overlay-texture-quad";
import { applyOverlayVisualStyle } from "./overlay-visual-style";
import { createJoystick2DMesh } from "./joystick2d-mesh";
import { openRenderChangeReader, RenderChange } from "./render-change-journal";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { editorComponentMeshName, editorMeshName } from "./scene-loader";
import { applySortingToMesh, RENDERING_GROUP, resolveSortingLayer } from "./sorting";
import { setUnlitMaterial } from "./unlit-material";

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

function nullEngine(): NullEngine {
  const engine = adaptNullEngineFrameGraph(new NullEngine({
    renderWidth: 1280, renderHeight: 720, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 1,
  }));
  disposers.push(() => engine.dispose());
  return engine;
}

/** The kinds of 2D visual, by the list Babylon would draw each in without a paint order. */
const KINDS = ["opaque", "cutout", "blended"] as const;
type Kind = (typeof KINDS)[number];

/** A unit quad of the unlit Material, as a 2D component draws one: opaque, cut out from a filtered image, or translucent. */
function visual(scene: Scene, name: string, kind: Kind, parent: Mesh, group: number): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
  if (kind === "cutout") {
    const image = RawTexture.CreateRGBATexture(new Uint8Array(4 * 4 * 4).fill(255), 4, 4, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    setUnlitMaterial(mesh, { textured: true, backFaceCulling: false, fog: false, role: "world" },
      { texture: image, color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true });
  } else {
    applyOverlayUnlitMaterial(mesh);
    applyOverlayVisualStyle(mesh, { tint: [0.2, 0.3, 0.5, kind === "blended" ? 0.8 : 1] });
  }
  mesh.parent = parent;
  mesh.renderingGroupId = group;
  return mesh;
}

/** The names of the meshes `Mesh.render` drew while `draw` ran that `keep` keeps, in draw order. */
function drawOrder(draw: () => void, keep: (name: string) => boolean): string[] {
  const drawn: string[] = [];
  const render = Mesh.prototype.render;
  const spy = vi.spyOn(Mesh.prototype, "render").mockImplementation(function (this: Mesh, ...args) {
    if (keep(this.name)) drawn.push(this.name);
    return render.apply(this, args);
  });
  try {
    draw();
  } finally {
    spy.mockRestore();
  }
  return drawn;
}

/**
 * Play: a compositor with one Scene Layer whose batching is off, so each visual draws itself. Actor roots are named
 * `actor-<slot>` and component visuals `actor-<slot>|<component>`, as Play's are.
 */
async function playLayer() {
  const engine = nullEngine();
  const compositor = new SceneLayerCompositor({ engine });
  disposers.push(() => void compositor.dispose());
  const { scene } = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
  setSceneDrawBatching(scene, false);
  const roots = new Map<number, Mesh>();
  const root = (slot: number, parent?: number) => {
    let mesh = roots.get(slot);
    if (!mesh) {
      mesh = new Mesh(`actor-${slot}`, scene);
      mesh.isVisible = false;
      roots.set(slot, mesh);
    }
    if (parent !== undefined) mesh.parent = roots.get(parent)!;
    return mesh;
  };
  const component = (slot: number, id: string, kind: Kind, z = 0) => {
    const mesh = visual(scene, `actor-${slot}|${id}`, kind, root(slot), RENDERING_GROUP.background);
    mesh.position.z = z;
    return mesh;
  };
  const prepare = () => compositor.prepare("hud", () => {});
  const frame = () => {
    engine.beginFrame();
    try { compositor.render(); } finally { engine.endFrame(); }
  };
  /** The component visuals the next frame draws, in order (the frame before it lets every list settle). */
  const order = () => {
    frame();
    return drawOrder(frame, (name) => name.includes("|")).map((name) => name.slice(name.indexOf("|") + 1));
  };
  return { scene, compositor, root, component, prepare, frame, order };
}

describe("Scene Layer 2D paint order", () => {
  it("names a Scene's meshes to what hears its changes when its paint order is configured first or otherwise, not alike", () => {
    const scene = new Scene(nullEngine());
    disposers.push(() => scene.dispose());
    new Mesh("a", scene);
    new Mesh("b", scene);
    const reader = openRenderChangeReader(scene, RenderChange.Other);
    const named = (configure: () => void) => {
      const names: string[] = [];
      configure();
      reader.drain((node) => { names.push(node.name); });
      return names;
    };
    const order = new OverlayPaintOrder(), other = new OverlayPaintOrder(), { background, world } = RENDERING_GROUP;
    expect(named(() => configureOverlayPaintOrder(scene, order, background))).toEqual(["a", "b"]);
    expect(named(() => configureOverlayPaintOrder(scene, order, background))).toEqual([]);
    expect(named(() => configureOverlayPaintOrder(scene, other, background))).toEqual(["a", "b"]);
    expect(named(() => configureOverlayPaintOrder(scene, other, world))).toEqual(["a", "b"]);
    // Configuring it turns hard cut-outs off.
    setOverlayHardCutouts(scene, true);
    reader.drain(() => {});
    expect(named(() => configureOverlayPaintOrder(scene, other, world))).toEqual(["a", "b"]);
    expect(overlayHardCutouts(scene)).toBe(false);
  });

  const pairs = KINDS.flatMap((parent) => KINDS.map((child) => [parent, child] as const));

  it.each(pairs)("draws a parent's %s visual beneath its child's %s visual at one Z-Order, in Play", async (parentKind, childKind) => {
    const layer = await playLayer();
    // The child's visual exists first, so neither dispatch order nor the lists Babylon would use put the parent first.
    layer.root(1);
    layer.root(2, 1);
    layer.component(2, "child", childKind);
    layer.component(1, "parent", parentKind);
    layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["parent"] });
    layer.compositor.setPaintOrder({ slotId: 2, rank: 1, components: ["child"] });
    await layer.prepare();
    expect(layer.order()).toEqual(["parent", "child"]);
  });

  it("draws siblings in authored order, follows a reorder, and keeps Z-Order first", async () => {
    const layer = await playLayer();
    layer.root(1);
    layer.root(2, 1);
    layer.root(3, 1);
    layer.component(3, "second", "opaque");
    layer.component(2, "first", "blended");
    layer.component(1, "panel", "blended");
    const ranks = (first: number, second: number) => {
      layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["panel"] });
      layer.compositor.setPaintOrder({ slotId: 2, rank: first, components: ["first"] });
      layer.compositor.setPaintOrder({ slotId: 3, rank: second, components: ["second"] });
    };
    ranks(1, 2);
    await layer.prepare();
    expect(layer.order()).toEqual(["panel", "first", "second"]);
    // Moved above its sibling in the Outliner: the next frame draws it first, with nothing else changed.
    ranks(2, 1);
    expect(layer.order()).toEqual(["panel", "second", "first"]);
    // A child behind its parent (a lower Z-Order) draws beneath it, whatever the hierarchy says.
    layer.scene.getMeshByName("actor-3|second")!.position.z = 0.25;
    expect(layer.order()).toEqual(["second", "panel", "first"]);
  });

  it("draws an actor's components in component order, a control's parts in their order, then its children", async () => {
    const layer = await playLayer();
    layer.root(1);
    layer.root(2, 1);
    layer.component(2, "label", "cutout");
    const control = layer.component(1, "control", "blended");
    // A control's parts order themselves by `alphaIndex`, beneath its own surface's children.
    for (const part of [2, 1]) {
      const mesh = visual(layer.scene, `part${part}`, "opaque", control, RENDERING_GROUP.background);
      mesh.alphaIndex = part;
    }
    layer.component(1, "background", "opaque");
    layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["background", "control"] });
    layer.compositor.setPaintOrder({ slotId: 2, rank: 1, components: ["label"] });
    await layer.prepare();
    expect(layer.order()).toEqual(["background", "control", "label"]);
    expect(drawOrder(layer.frame, () => true)).toEqual(["actor-1|background", "actor-1|control", "part1", "part2", "actor-2|label"]);
  });

  it.each(["2DSliderComponent", "2DRangeSliderComponent", "2DProgressBarComponent", "2DCheckboxComponent", "2DToggleComponent", "2DTextInputComponent", "2DDropdownComponent", "2DJoystickComponent"])(
    "covers every part of a %s with an opaque element that comes after it at its Z-Order, but for an open list", async (classId) => {
      const layer = await playLayer();
      const name = "actor-1|control";
      const control = classId === "2DJoystickComponent" ? createJoystick2DMesh(layer.scene, name, { radius: 8, joystickRadius: 4 })
        : createUIControl2DMesh(layer.scene, name, { classId, properties: { width: 20, height: 4, fontSize: 2, value: 0.5, lowerValue: 0.2, upperValue: 0.8, checked: true, text: "Typed", options: ["One", "Two"], selectedIndex: 0 } }, undefined, "control");
      control.parent = layer.root(1);
      const cover = layer.component(2, "cover", "opaque");
      cover.scaling.setAll(100);
      control.metadata = { ...control.metadata, overlayActorGuid: "control" };
      cover.metadata = { overlayActorGuid: "cover", overlayHitTest: "block" };
      layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["control"] });
      layer.compositor.setPaintOrder({ slotId: 2, rank: 1, components: ["cover"] });
      await layer.prepare();
      const drawn = () => { layer.frame(); const names = drawOrder(layer.frame, () => true); return { before: names.slice(0, names.indexOf(cover.name)), after: names.slice(names.indexOf(cover.name) + 1) }; };
      const closed = drawn();
      expect(closed.before.length).toBeGreaterThan(1);
      expect(closed.before[0]).toBe(name);
      expect(closed.after).toEqual([]);
      expect(layer.compositor.pickHits(640, 360)[0]?.actorGuid).toBe("cover");
      if (classId === "2DDropdownComponent") {
        uiControl2DMesh(control)!.setExpanded(true);
        await layer.prepare();
        const { before, after } = drawn();
        expect(before[0]).toBe(name);
        expect(after).toEqual([":option:0", ":option:1", ":selected-option", ":option-label:0:glyphs:0", ":option-label:1:glyphs:0"].map((part) => name + part));
      }
    });

  it("draws a slider's parts from its track to its thumb over its body", async () => {
    const layer = await playLayer();
    createUIControl2DMesh(layer.scene, "actor-1|control", { classId: "2DSliderComponent", properties: { width: 200, height: 40, value: 0.5 } }).parent = layer.root(1);
    layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["control"] });
    await layer.prepare();
    layer.frame();
    expect(drawOrder(layer.frame, () => true)).toEqual(["", ":track", ":fill", ":thumb"].map((part) => `actor-1|control${part}`));
  });

  it("keeps a visual's place when it is built again, and forgets a despawned slot's", async () => {
    const layer = await playLayer();
    layer.root(1);
    layer.root(2, 1);
    layer.component(2, "icon", "cutout");
    const panel = layer.component(1, "panel", "blended");
    layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["panel"] });
    layer.compositor.setPaintOrder({ slotId: 2, rank: 1, components: ["icon"] });
    await layer.prepare();
    expect(layer.order()).toEqual(["panel", "icon"]);
    // Its asset changed: a new mesh of the same name, made after the child's.
    panel.dispose();
    layer.component(1, "panel", "opaque");
    await layer.prepare();
    expect(layer.order()).toEqual(["panel", "icon"]);
    // A despawned slot's keys go: a new actor in it takes the order it is sent.
    layer.compositor.noteDespawn(1);
    layer.compositor.setPaintOrder({ slotId: 1, rank: 2, components: ["panel"] });
    expect(layer.order()).toEqual(["icon", "panel"]);
  });

  it("keeps a Sprite's Sorting Layer band in Play: Background with the 2D elements by Z-Order and hierarchy, later layers above them", async () => {
    const layer = await playLayer();
    const layers = ["Background", "Default", "Foreground"];
    layer.root(1);
    layer.root(2, 1);
    layer.root(3, 1);
    layer.component(1, "panel", "blended");
    // Sprites as the sorting step leaves them: Background with a high Order in Layer, Default with a low one.
    const sprite = (slot: number, id: string, sortingLayer: string, order: number) =>
      applySortingToMesh(layer.component(slot, id, "cutout"), resolveSortingLayer(layers, sortingLayer, order));
    sprite(2, "back", "Background", 40);
    sprite(3, "front", "Default", -5);
    layer.compositor.setPaintOrder({ slotId: 1, rank: 0, components: ["panel"] });
    layer.compositor.setPaintOrder({ slotId: 2, rank: 2, components: ["back"] });
    layer.compositor.setPaintOrder({ slotId: 3, rank: 1, components: ["front"] });
    await layer.prepare();
    // The Default sprite draws above every 2D element whatever its place; the Background one by its place alone.
    expect(layer.order()).toEqual(["panel", "back", "front"]);
    // Behind the panel by Z-Order: the Background sprite draws beneath it, its Order in Layer notwithstanding.
    layer.scene.getMeshByName("actor-2|back")!.position.z = 0.25;
    expect(layer.order()).toEqual(["back", "panel", "front"]);
  });

  it.each(pairs)("draws a parent's %s visual beneath its child's %s visual in the editor's Scene Layer view", async (parentKind, childKind) => {
    const engine = nullEngine();
    const scene = new Scene(engine);
    const camera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
    camera.setTarget(Vector3.Zero());
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -8; camera.orthoRight = 8; camera.orthoTop = 4.5; camera.orthoBottom = -4.5;
    scene.activeCamera = camera;
    const order = new OverlayPaintOrder();
    configureOverlayPaintOrder(scene, order, RENDERING_GROUP.background);
    const graph = new ForwardSceneFrameGraph(scene, {});
    disposers.push(() => { graph.dispose(); scene.dispose(); });
    const actors = [
      { id: "panel", parentId: null, components: [{ id: "surface" }] },
      { id: "item", parentId: "panel", components: [{ id: "surface" }] },
    ];
    // Roots as the editor names them; the child's visual first.
    const roots = new Map(actors.map((actor) => [actor.id, new Mesh(editorMeshName(actor.id), scene)]));
    roots.get("item")!.parent = roots.get("panel")!;
    visual(scene, editorComponentMeshName("item", "surface"), childKind, roots.get("item")!, RENDERING_GROUP.background);
    visual(scene, editorComponentMeshName("panel", "surface"), parentKind, roots.get("panel")!, RENDERING_GROUP.background);
    order.replace(overlayPaintKeysByName(overlayPaintOrder(actors), editorMeshName, editorComponentMeshName));
    await graph.prepare(camera);
    const frame = () => {
      engine.beginFrame();
      try { graph.render(camera); } finally { engine.endFrame(); }
    };
    frame();
    expect(drawOrder(frame, (name) => name.includes("|"))).toEqual([
      editorComponentMeshName("panel", "surface"), editorComponentMeshName("item", "surface"),
    ]);
  });
});
