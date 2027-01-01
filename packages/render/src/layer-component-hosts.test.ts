import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseLayerComponentProperties, type CameraView, type LayerComponentHost } from "@haptic/core";
import { isTargetedLayerScene } from "./layer-composite";
import { layerHostScreenView } from "./layer-component-hosts";
import { overlayHardCutouts, overlaySortKey } from "./overlay-paint-order";
import { bitmapGlyphRasterScale } from "./text2d-bitmap";
import { unlitBinding } from "./unlit-material-blocks";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { setSceneTwoD } from "./ortho-depth-fit";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";


const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
/** Perspective at the origin looking along +Z, 90° vertical field of view, square. */
const VIEW: CameraView = {
  position: { x: 0, y: 0, z: 0 }, rotation: IDENTITY, projection: "perspective",
  scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, near: 0.1, far: 1000,
};

function host(overrides: Partial<LayerComponentHost> = {}): LayerComponentHost {
  const { layerActorClassId: _c, layerAssetGuid: _a, ...display } = parseLayerComponentProperties({ drawSize: [200, 100] });
  void _c; void _a;
  return { ...display, componentId: "layer", ownerActorGuid: "sign", ownerSlotId: 3, visible: true, ...overrides };
}

/** The hosted canvas of 200 × 100 design pixels at 100 pixels per unit, Root Center. */
const CANVAS = { width: 2, height: 1, center: [0, 0] as const };

describe("layerHostScreenView", () => {
  // The output is 400 × 400 pixels, which the view spans as 4 × 4 layer units (100 pixels per unit).
  const base = { width: 4, height: 4, center: [0, 0] as const };
  const output = { width: 400, height: 400 };

  it("moves the view so the canvas's pivot shows at the node's projection, on whole pixels", () => {
    // (1, 0.5, 5) projects 0.2 right and 0.1 up of the centre: pixel (240, 180).
    const placed = layerHostScreenView(base, CANVAS, host(), { x: 1, y: 0.5, z: 5 }, VIEW, output)!;
    // Centre pivot: the canvas (200 × 100 px) has its top left at (140, 130), so layer (-1, 0.5) shows there.
    const leftEdge = placed.view.center[0] + (140 / 400 - 0.5) * base.width;
    const topEdge = placed.view.center[1] + (0.5 - 130 / 400) * base.height;
    expect(leftEdge).toBeCloseTo(-1);
    expect(topEdge).toBeCloseTo(0.5);
    expect(placed.distance).toBeCloseTo(Math.hypot(1, 0.5, 5));
  });

  it("puts a bottom-centre pivot on the projection and rounds a fractional placement", () => {
    const placed = layerHostScreenView(base, CANVAS, host({ pivot: [0.5, 1] }), { x: 0.0123, y: 0, z: 5 }, VIEW, output)!;
    // The projection is x 200.49: the canvas's left edge rounds to 100, its bottom sits on y 200.
    expect(placed.view.center[0] + (100 / 400 - 0.5) * base.width).toBeCloseTo(-1);
    expect(placed.view.center[1] + (0.5 - 100 / 400) * base.height).toBeCloseTo(0.5);
  });

  it("keeps the canvas on a grid of whole output pixels per world pixel (Native Resolution Scene Layers)", () => {
    // Pixel (240, 180) puts the top left at (140, 130); on a 3-pixel grid that is (141, 129).
    const placed = layerHostScreenView(base, CANVAS, host(), { x: 1, y: 0.5, z: 5 }, VIEW, output, 3)!;
    expect(placed.view.center[0] + (141 / 400 - 0.5) * base.width).toBeCloseTo(-1);
    expect(placed.view.center[1] + (0.5 - 129 / 400) * base.height).toBeCloseTo(0.5);
    // A grid of 1 (the setting off) rounds to whole output pixels, as without one.
    expect(layerHostScreenView(base, CANVAS, host(), { x: 1, y: 0.5, z: 5 }, VIEW, output, 1))
      .toEqual(layerHostScreenView(base, CANVAS, host(), { x: 1, y: 0.5, z: 5 }, VIEW, output));
  });

  it("shows nothing behind the camera, past Max Draw Distance or wholly off the output", () => {
    expect(layerHostScreenView(base, CANVAS, host(), { x: 0, y: 0, z: -5 }, VIEW, output)).toBeNull();
    expect(layerHostScreenView(base, CANVAS, host({ maxDrawDistance: 4 }), { x: 0, y: 0, z: 5 }, VIEW, output)).toBeNull();
    expect(layerHostScreenView(base, CANVAS, host(), { x: 50, y: 0, z: 5 }, VIEW, output)).toBeNull();
  });
});

describe("SceneLayerCompositor Layer Component hosts", () => {
  const engines: NullEngine[] = [];
  afterEach(() => {
    while (engines.length) engines.pop()?.dispose();
    vi.restoreAllMocks();
  });

  function compositorWithWorld(nodePosition = new Vector3(0, 0, 500), worldPixelGrid?: number, layerGlyphRasterScale?: () => number,
    enlargedPixels?: (worldHost: boolean) => boolean) {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    // The frame graph's own draw is not under test: a layer render that draws.
    vi.spyOn(SceneRenderCoordinator.prototype, "render").mockReturnValue({ path: "frameGraph", rendered: true, readyForPresentation: true });
    // A null engine has no context to build mip chains in.
    const mips = vi.spyOn(engine as unknown as { generateMipmaps: (texture: unknown) => void }, "generateMipmaps").mockImplementation(() => {});
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(400);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(400);
    const worldScene = new Scene(engine);
    const camera = new UniversalCamera("world", Vector3.Zero(), worldScene);
    camera.fov = Math.PI / 2;
    camera.setTarget(new Vector3(0, 0, 1));
    worldScene.activeCamera = camera;
    const node = new Mesh("actor-3", worldScene);
    node.position.copyFrom(nodePosition);
    node.computeWorldMatrix(true);
    const nodes = new Map<number, Mesh>([[3, node]]);
    const compositor = new SceneLayerCompositor({
      engine, worldScene, worldCamera: () => camera, hostNode: (slotId, componentId) => componentId === "layer" ? nodes.get(slotId) ?? null : null,
      screen: () => ({ width: 4, height: 4 }),
      ...(worldPixelGrid ? { worldPixelGrid: () => worldPixelGrid } : {}),
      ...(layerGlyphRasterScale ? { layerGlyphRasterScale } : {}),
      ...(enlargedPixels ? { enlargedPixels } : {}),
    });
    const create = (layerId: string, props: LayerComponentHost) => compositor.create({
      type: "sceneLayerCreate", layerId, assetGuid: "", zOrder: 0, ownerSceneGuid: null,
      canvas: { design: { sizeMode: "custom", customSizePx: { width: props.drawSize[0], height: props.drawSize[1] }, rootAnchor: "center", scaling: "truePixelSize" },
        rect: { width: props.drawSize[0] / 100, height: props.drawSize[1] / 100, center: [0, 0] } },
      host: props,
    });
    return { engine, worldScene, camera, node, nodes, compositor, create, mips };
  }

  it("keeps bitmap text's edges hard where a layer's pixels show enlarged, and in a Masked World host", () => {
    // Native Resolution Scene Layers off: a layer's pixels are enlarged with the world's.
    let pixelated = false, native = false;
    const { compositor, create } = compositorWithWorld(undefined, undefined, undefined, (worldHost) => pixelated && (worldHost || !native));
    const layers = {
      hud: compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
        canvas: { design: { sizeMode: "custom", customSizePx: { width: 400, height: 400 }, rootAnchor: "center", scaling: "truePixelSize" },
          rect: { width: 4, height: 4, center: [0, 0] } } }),
      screen: create("screen", host({ space: "screen", blendMode: "masked" })),
      sign: create("sign", host()),
      masked: create("masked", host({ blendMode: "masked" })),
    };
    const hard = () => {
      compositor.beforeWorld();
      return Object.entries(layers).filter(([, layer]) => overlayHardCutouts(layer.scene)).map(([name]) => name);
    };
    // A mask shows whole pixels or none; only a World host's quad draws through its Blend Mode.
    expect(hard()).toEqual(["masked"]);
    pixelated = true;
    expect(hard()).toEqual(["hud", "screen", "sign", "masked"]);
    // The layers draw at device pixels now, but the world a World host shows in does not.
    native = true;
    expect(hard()).toEqual(["sign", "masked"]);
    pixelated = false;
    compositor.setHost("masked", host({ blendMode: "translucent" }));
    expect(hard()).toEqual([]);
  });

  it("draws a World host with Manual Redraw once more when its text's edges turn hard or smooth", () => {
    let pixelated = false;
    const { compositor, create } = compositorWithWorld(undefined, undefined, undefined, () => pixelated);
    create("sign", host({ manualRedraw: true }));
    const draws = () => { compositor.beforeWorld(); return compositor.worldHostDrawCount; };
    expect([draws(), draws()]).toEqual([1, 0]);
    pixelated = true;
    expect([draws(), draws()]).toEqual([1, 0]);
    pixelated = false;
    expect([draws(), draws()]).toEqual([1, 0]);
  });

  it("rasterises bitmap text in a HUD layer or Screen host at the layer scale, and in a World host at the device scale", () => {
    const original = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
    (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = 2;
    try {
      let locked = 6;
      const { compositor, create } = compositorWithWorld(undefined, undefined, () => locked);
      const hud = compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
        canvas: { design: { sizeMode: "custom", customSizePx: { width: 400, height: 400 }, rootAnchor: "center", scaling: "truePixelSize" },
          rect: { width: 4, height: 4, center: [0, 0] } } });
      const screenHost = create("screen", host({ space: "screen" }));
      const worldHost = create("sign", host());
      expect(bitmapGlyphRasterScale(hud.scene)).toBe(6);
      expect(bitmapGlyphRasterScale(screenHost.scene)).toBe(6);
      expect(bitmapGlyphRasterScale(worldHost.scene)).toBe(2);
      // A host that moves to World keeps the device scale from its next text build.
      compositor.setHost("screen", host({ space: "world" }));
      expect(bitmapGlyphRasterScale(screenHost.scene)).toBe(2);
      // Native Resolution Scene Layers off: the locked scale is 1, so every layer keeps the device scale.
      locked = 1;
      expect(bitmapGlyphRasterScale(hud.scene)).toBe(2);
      // Without the option, as in the editor's previews, layers keep the device scale.
      const plain = compositorWithWorld().compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
        canvas: { design: { sizeMode: "custom", customSizePx: { width: 400, height: 400 }, rootAnchor: "center", scaling: "truePixelSize" },
          rect: { width: 4, height: 4, center: [0, 0] } } });
      expect(bitmapGlyphRasterScale(plain.scene)).toBe(2);
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, "devicePixelRatio");
      else (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = original;
    }
  });

  it("draws a World host into its own target, never in the layer pass, and shows its quad in the world once drawn", () => {
    const { compositor, create, worldScene, mips } = compositorWithWorld();
    const layer = create("sign", host());
    expect(layer.camera.outputRenderTarget).not.toBeNull();
    expect(layer.camera.outputRenderTarget!.getSize()).toEqual({ width: 200, height: 100 });
    expect(isTargetedLayerScene(layer.scene)).toBe(true);
    // Its view is its canvas: the target shows exactly the Draw Size.
    expect(layer.viewBounds).toEqual({ width: 2, height: 1, center: [0, 0] });
    expect(compositor.sortedLayers()).toEqual([]);
    const quad = () => worldScene.getMeshByName("layerComponentQuad:sign")!;
    compositor.beforeWorld(new Set(), () => {});
    expect(quad().isEnabled()).toBe(false);
    compositor.beforeWorld();
    expect(compositor.worldHostDrawCount).toBe(1);
    expect(mips).toHaveBeenCalledTimes(1);
    expect(quad().isEnabled()).toBe(true);
    // Draw Size over Pixels per Unit (1), at the node.
    expect(quad().scaling.x).toBeCloseTo(200);
    expect(quad().scaling.y).toBeCloseTo(100);
    expect(quad().position.z).toBeCloseTo(500);
    expect(compositor.sortedLayers().map((entry) => entry.layerId)).toEqual(["sign"]);
  });

  it("clears a World host's target to its Background Color by its opacity, and wholly for an Opaque one", () => {
    const { compositor, create } = compositorWithWorld();
    const layer = create("sign", host());
    const cleared = (overrides: Partial<LayerComponentHost>) => {
      compositor.setHost("sign", host(overrides));
      compositor.beforeWorld();
      const { r, g, b, a } = layer.scene.clearColor;
      return [r, g, b, a];
    };
    // Premultiplied, as the target holds colour.
    expect(cleared({ backgroundColor: [0, 0.5, 1, 0.5] })).toEqual([0, 0.25, 0.5, 0.5]);
    expect(cleared({ backgroundColor: [0, 0.5, 1, 0], blendMode: "masked" })).toEqual([0, 0, 0, 0]);
    expect(cleared({ backgroundColor: [0, 0.5, 1, 0], blendMode: "opaque" })).toEqual([0, 0.5, 1, 1]);
  });

  it("draws a World host's target at the texels per design pixel Scene Layers draw on screen", () => {
    const ratio = (globalThis as { devicePixelRatio?: unknown }).devicePixelRatio;
    (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = 2;
    try {
      const { create } = compositorWithWorld();
      // Draw Size 200 × 100 on a 2x display: its glyphs rasterize at 2 texels per pixel, and so does its target.
      expect(create("sign", host()).camera.outputRenderTarget!.getSize()).toEqual({ width: 400, height: 200 });
    } finally {
      if (ratio === undefined) Reflect.deleteProperty(globalThis, "devicePixelRatio");
      else (globalThis as { devicePixelRatio: unknown }).devicePixelRatio = ratio;
    }
  });

  it("redraws at its Update Rate only while seen, and with Manual Redraw only on request", () => {
    const { compositor, create, camera } = compositorWithWorld();
    create("sign", host({ updateRate: "every2ndFrame" }));
    compositor.beforeWorld();
    const draws = () => { compositor.beforeWorld(); return compositor.worldHostDrawCount; };
    expect([draws(), draws(), draws()]).toEqual([0, 1, 0]);
    // Turned away (as a frame's render would have updated its matrices): the quad is out of view.
    camera.setTarget(new Vector3(0, 0, -1));
    expect([draws(), draws(), draws()]).toEqual([0, 0, 0]);
    camera.setTarget(new Vector3(0, 0, 1));
    compositor.setHost("sign", host({ manualRedraw: true }));
    expect(draws()).toBe(1);
    expect([draws(), draws()]).toEqual([0, 0]);
    compositor.requestRedraw("sign");
    expect(draws()).toBe(1);
  });

  it("asks each frame whether a World host is seen without making the view's planes again", () => {
    const { compositor, create } = compositorWithWorld();
    create("sign", host({ manualRedraw: true }));
    for (let frame = 0; frame < 4; frame += 1) compositor.beforeWorld();
    const bytes = allocatedBytesPerCall(() => compositor.beforeWorld(), 500);
    expect(compositor.worldHostDrawCount).toBe(0);
    expect(bytes).toBeLessThan(3_000);
  });

  it("hides a World host's quad past its Max Draw Distance, and draws its target no more there", () => {
    const { compositor, create, worldScene, node } = compositorWithWorld();
    create("sign", host({ maxDrawDistance: 400 }));
    compositor.beforeWorld();
    const at = (z: number) => {
      node.position.z = z;
      node.computeWorldMatrix(true);
      compositor.beforeWorld();
      return [worldScene.getMeshByName("layerComponentQuad:sign")!.isEnabled(), compositor.worldHostDrawCount];
    };
    expect([at(500), at(300), at(401)]).toEqual([[false, 0], [true, 1], [false, 0]]);
  });

  it("counts Max Draw Distance along the plane in a 2D view, however far the camera stands from it", () => {
    const { compositor, create, camera, worldScene, node } = compositorWithWorld(new Vector3(0, 0, 0));
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -1000;
    camera.orthoRight = camera.orthoTop = 1000;
    camera.position.z = -50_000;
    setSceneTwoD(worldScene, true);
    create("sign", host({ maxDrawDistance: 400 }));
    create("tag", host({ space: "screen", maxDrawDistance: 400 }));
    compositor.beforeWorld();
    const shown = (x: number) => {
      node.position.x = x;
      node.computeWorldMatrix(true);
      compositor.beforeWorld();
      compositor.render();
      // 400 pixels show 2000 units: the panel's centre under the pointer.
      return [worldScene.getMeshByName("layerComponentQuad:sign")!.isEnabled(), compositor.pointerReaches("sign", 200 + x / 5, 200),
        compositor.sortedLayers().some((layer) => layer.layerId === "tag")];
    };
    expect(shown(0)).toEqual([true, true, true]);
    expect(shown(399)).toEqual([true, true, true]);
    expect(shown(401)).toEqual([false, false, false]);
  });

  it("hits a World host's button through its quad, unless nearer world geometry hides it", () => {
    const { compositor, create, worldScene } = compositorWithWorld();
    const layer = create("sign", host());
    compositor.beforeWorld();
    const button = MeshBuilder.CreatePlane("actor-7", { width: 0.5, height: 0.5 }, layer.scene);
    button.isPickable = true;
    button.metadata = { overlayActorGuid: "button", overlayHitTest: "block", overlayHasButton: true };
    button.computeWorldMatrix(true);
    // The quad is 200 × 100 units at depth 500 in a 90° view of 400 pixels: its centre is the output's centre.
    expect(compositor.pickHits(200, 200)).toEqual([{ layerId: "sign", actorGuid: "button", hitTest: "block", hasButton: true }]);
    // The quad's right half: nothing there.
    expect(compositor.pickHits(250, 200)).toEqual([]);
    const wall = MeshBuilder.CreateBox("wall", { size: 100 }, worldScene);
    // As Play's world meshes are: drawn, but not pickable.
    wall.isPickable = false;
    wall.position.z = 200;
    wall.computeWorldMatrix(true);
    expect(compositor.pickHits(200, 200)).toEqual([]);
    // Wheel scrolling asks the same: the wall hides the panel from the pointer.
    expect(compositor.pointerReaches("sign", 200, 200)).toBe(false);
    wall.setEnabled(false);
    expect(compositor.pointerReaches("sign", 200, 200)).toBe(true);
    wall.setEnabled(true);
    // Off the quad entirely, a drag still maps onto its plane.
    expect(layer.canvasToLayer!(400, 200, 400, 400)!.x).toBeCloseTo(5);
  });

  it("gives a tap to the nearest World panel only, never to one behind it", () => {
    const { compositor, create, worldScene, nodes } = compositorWithWorld();
    const far = new Mesh("actor-4", worldScene);
    far.position.z = 800;
    far.computeWorldMatrix(true);
    nodes.set(4, far);
    const near = create("near", host());
    const behind = create("behind", host({ ownerSlotId: 4 }));
    compositor.beforeWorld();
    for (const layer of [near, behind]) {
      const button = MeshBuilder.CreatePlane(`button-${layer.layerId}`, { width: 2, height: 1 }, layer.scene);
      button.isPickable = true;
      button.metadata = { overlayActorGuid: layer.layerId, overlayHitTest: "block", overlayHasButton: true };
      button.computeWorldMatrix(true);
    }
    expect(compositor.pickHits(200, 200).map((hit) => hit.layerId)).toEqual(["near"]);
    expect(compositor.pointerReaches("behind", 200, 200)).toBe(false);
    // Without Receive Input the near panel lets the tap through to the one behind.
    compositor.setHost("near", host({ receiveInput: false }));
    compositor.beforeWorld();
    expect(compositor.pickHits(200, 200).map((hit) => hit.layerId)).toEqual(["behind"]);
  });

  it("places a Screen host below the HUD layers, far to near, and moves between Spaces", () => {
    const { compositor, create, node } = compositorWithWorld(new Vector3(0, 0, 500));
    const near = create("near", host());
    compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: -5, ownerSceneGuid: null,
      canvas: { design: { sizeMode: "fullscreen", customSizePx: { width: 1, height: 1 }, rootAnchor: "center", scaling: "fitToScreen" }, rect: { width: 4, height: 4, center: [0, 0] } } });
    compositor.setHost("near", host({ space: "screen" }));
    expect(near.camera.outputRenderTarget).toBeNull();
    compositor.render();
    expect(compositor.sortedLayers().map((entry) => entry.layerId)).toEqual(["near", "hud"]);
    // Its pivot (centre) shows at the output's centre: the canvas centre is the view's.
    expect(near.viewBounds.center[0]).toBeCloseTo(0);
    expect(near.viewBounds.center[1]).toBeCloseTo(0);
    node.position.z = -500;
    node.computeWorldMatrix(true);
    compositor.render();
    expect(compositor.sortedLayers().map((entry) => entry.layerId)).toEqual(["hud"]);
    // Loading while behind the camera: it still draws, looking away from its canvas, so its loading frame presents.
    const drawn: string[] = [];
    compositor.render(new Set(["near"]), (layerId, render) => { drawn.push(layerId); render(); });
    expect(drawn).toEqual(["near", "hud"]);
    expect(Math.abs(near.viewBounds.center[0])).toBeGreaterThanOrEqual(near.viewBounds.width * 2);
    expect(compositor.pickHits(200, 200)).toEqual([]);
    compositor.setHost("near", host({ space: "world" }));
    expect(near.camera.outputRenderTarget).not.toBeNull();
  });

  it("fills a Screen host's canvas with its Background Color beneath all its content, where it shows whatever its Layer Camera does", () => {
    const { compositor, create } = compositorWithWorld();
    const blue = host({ space: "screen", backgroundColor: [0, 0, 1, 0.5] });
    const plain = create("plain", host({ space: "screen", backgroundColor: [0, 0, 1, 0] }));
    const layer = create("tag", blue);
    // Content of the lowest Z-Order, at the canvas's centre.
    const button = MeshBuilder.CreatePlane("actor-7", { width: 0.5, height: 0.5 }, layer.scene);
    button.metadata = { overlayActorGuid: "button", overlayHitTest: "block", overlayHasButton: true };
    button.renderingGroupId = 0;
    button.position.z = 9000;
    compositor.setPaintOrder({ slotId: 7, rank: 0, components: [] });
    const fills = (scene: Scene) => scene.meshes.filter((mesh) => mesh.name.startsWith("layerComponentBackground"));
    const fill = () => fills(layer.scene)[0]!;
    /** The fill's corners on the 400 × 400 pixel output, as [left, top, right, bottom]. */
    const shown = () => {
      compositor.render();
      const transform = layer.camera.getViewMatrix(true).multiply(layer.camera.getProjectionMatrix(true));
      const at = (x: number, y: number) => Vector3.Project(new Vector3(x, y, 0), fill().computeWorldMatrix(true), transform, new Viewport(0, 0, 400, 400));
      const topLeft = at(-0.5, 0.5), bottomRight = at(0.5, -0.5);
      return [topLeft.x, topLeft.y, bottomRight.x, bottomRight.y].map(Math.round);
    };
    // 200 × 100 design pixels, centred.
    expect(shown()).toEqual([100, 150, 300, 250]);
    expect(unlitBinding(fill())).toMatchObject({ color: [0, 0, 1], alpha: 0.5 });
    // Drawn first: farther than any content, and at one depth still below the lowest paint key.
    expect(fill().position.z).toBeGreaterThan(9000);
    expect(fill().position.z).toBeLessThan(layer.camera.maxZ + layer.camera.position.z);
    expect(overlaySortKey(fill())).toBeLessThan(overlaySortKey(button));
    compositor.setCamera("tag", { x: 0.3, y: -0.2, rotation: 90, zoom: 2 });
    expect(shown()).toEqual([100, 150, 300, 250]);
    compositor.setCamera("tag", { x: 0, y: 0, rotation: 0, zoom: 1 });
    expect(compositor.pickHits(200, 200).map((hit) => hit.actorGuid)).toEqual(["button"]);
    expect(compositor.pickHits(120, 200)).toEqual([]);
    // Opacity 0 (the default) adds nothing to draw, and neither does a World panel, whose target clears to it.
    expect(fills(plain.scene)).toEqual([]);
    compositor.setHost("tag", { ...blue, space: "world" });
    expect(fills(layer.scene)).toEqual([]);
    compositor.setHost("tag", blue);
    expect(fills(layer.scene)).toHaveLength(1);
    compositor.setHost("tag", { ...blue, backgroundColor: [0, 0, 1, 0] });
    expect(fills(layer.scene)).toEqual([]);
  });

  it("shows a Screen host in a 2D view wherever the camera stands, a higher Z-Order over a lower one, and not behind a 3D orthographic camera", () => {
    const { compositor, create, camera, worldScene, node, nodes } = compositorWithWorld(new Vector3(0, 0, -1000));
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -200;
    camera.orthoRight = camera.orthoTop = 200;
    const level = new Mesh("actor-4", worldScene);
    level.computeWorldMatrix(true);
    nodes.set(4, level);
    create("raised", host({ space: "screen" }));
    create("level", host({ space: "screen", ownerSlotId: 4 }));
    const shown = () => { compositor.render(); return compositor.sortedLayers().map((entry) => entry.layerId); };
    expect(shown()).toEqual([]);
    setSceneTwoD(worldScene, true);
    expect(shown()).toEqual(["level", "raised"]);
    node.position.z = 1000;
    node.computeWorldMatrix(true);
    expect(shown()).toEqual(["raised", "level"]);
  });

  it.each([
    // The node projects to x 200.49: the canvas's left edge rounds to output pixel 100, or to 99 on a 3-pixel grid.
    [undefined, 0],
    [3, 0.01],
  ])("places a Screen host on the world's pixel grid (%s output pixels per world pixel)", (grid, centerX) => {
    const { compositor, create } = compositorWithWorld(new Vector3(1.23, 0, 500), grid);
    const near = create("near", host({ space: "screen" }));
    compositor.render();
    expect(near.viewBounds.center[0]).toBeCloseTo(centerX);
    expect(near.viewBounds.center[1]).toBeCloseTo(0);
  });

  it("keeps hosted layers through Clear Scene Layers", () => {
    const { compositor, create } = compositorWithWorld();
    create("sign", host());
    compositor.create({ type: "sceneLayerCreate", layerId: "hud", assetGuid: "hud", zOrder: 0, ownerSceneGuid: null,
      canvas: { design: { sizeMode: "fullscreen", customSizePx: { width: 1, height: 1 }, rootAnchor: "center", scaling: "fitToScreen" }, rect: { width: 4, height: 4, center: [0, 0] } } });
    compositor.clear(true);
    expect(compositor.layers().map((entry) => entry.layerId)).toEqual(["sign"]);
    expect(compositor.isHosted("sign")).toBe(true);
  });
});
