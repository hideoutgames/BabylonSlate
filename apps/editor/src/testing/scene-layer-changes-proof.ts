/**
 * Test-build-only proof that what a Scene Layer keeps from one frame to the next never hides a change: a HUD made like
 * the Feature Test's goes through one change after another (`CHANGES`), and the very next frames are read. It is played
 * twice, drawn from what its layers keep, as in a game, and with the draw lists and batches off, which works every frame
 * out anew: each frame of the two must be the same picture. A first play compiles every program, so that none is still
 * linking in the frames compared.
 */
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Engine } from "@babylonjs/core/Engines/engine";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { parseLayerComponentProperties } from "@haptic/core";
import { drawLayersFullPath } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
// The engine-wide registrations a shipped Engine loads before it exists (multiple render targets among them).
import "@haptic/render/babylon-registrations";
import {
  applyOverlayUnlitMaterial, applyOverlayVisualStyle, buildSceneLayerHud, createBackgroundBlurMesh, createText2DMesh, OverlayLayoutRenderer, pendingDriverEffects, readEngineDrawCalls, SCENE_LAYER_HUD_CANVAS,
  SceneLayerCompositor, setSceneDrawBatching, text2DRedraw, uiControl2DMesh,
} from "@haptic/render/editor-proofs";
import { loseAndRestoreContext } from "./context-restore-proof";

const WIDTH = 640;
const HEIGHT = 360;

/**
 * A frame after a change: what was changed, the picture's digest, and how many frames after the change it came. `waited`:
 * the change has the world or a layer prepared again first (another output size, a new program, a new layer), and the
 * frames are counted from there. `unsettled`: a program was still linking, or not everything presented.
 */
export interface ChangedFrame { change: string; after: number; digest: string; waited: boolean; unsettled: boolean }

interface Play {
  engine: AbstractEngine;
  compositor: SceneLayerCompositor;
  hud: Scene;
  camera: UniversalCamera;
  /** What the Layer Component in the world stands at. */
  node: Mesh;
  layout: OverlayLayoutRenderer;
  /** The HUD's visuals of this name's end, in order. */
  named: (end: RegExp) => AbstractMesh[];
  control: (classId: string) => NonNullable<ReturnType<typeof uiControl2DMesh>>;
  /** Puts a layer up; it presents once it is ready, as one a game adds does. */
  add: (layerId: string, zOrder: number, canvas: LayerCanvas, build: (scene: Scene) => void) => Scene;
  quality: { glyphs: number };
}
type LayerCanvas = Parameters<SceneLayerCompositor["create"]>[0]["canvas"];

const custom = (width: number, height: number): LayerCanvas => ({
  design: { sizeMode: "custom", customSizePx: { width, height }, rootAnchor: "center", scaling: "fitToScreen" }, rect: { width, height, center: [0, 0] },
});

/** A tinted quad of `width` × `height` layer units. */
function panel(scene: Scene, name: string, width: number, height: number, tint: [number, number, number, number]): Mesh {
  const mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
  applyOverlayUnlitMaterial(mesh);
  mesh.scaling.set(width, height, 1);
  applyOverlayVisualStyle(mesh, { tint });
  return mesh;
}

/** The output's pixels, as a resized window or another resolution scale leaves them. */
function size({ engine, compositor }: Play, width: number, height: number): void {
  engine.setSize(width, height);
  compositor.resize(true);
}

/** A counter's text, as a game rewrites it: in place, or made anew where its glyphs lie on other pages than it has. */
function countTo(scene: Scene, score: number): void {
  const held = scene.getMeshByName("counted") as Mesh | null, properties = { text: `Score ${score}`, size: 60, color: [1, 0.9, 0.3] };
  const redraw = held && text2DRedraw(held, properties);
  if (redraw) { redraw.apply(); return; }
  held?.dispose();
  createText2DMesh(scene, "counted", properties).position.set(0, 300, -0.4);
}

/** One change after another; each returns what the frames after it do, if they go on changing. */
const CHANGES: Array<[name: string, change: (play: Play) => void | ((frame: number) => void) | Promise<void>]> = [
  ["nothing", () => {}],
  ["the first control takes the focus", ({ control }) => control("2DSliderComponent").setFocused(true)],
  ["the focus moves to the next", ({ control }) => { control("2DSliderComponent").setFocused(false); control("2DCheckboxComponent").setFocused(true); }],
  ["the focus moves to a text input", ({ control }) => { control("2DCheckboxComponent").setFocused(false); control("2DTextInputComponent").setFocused(true); }],
  ["text is selected in it", ({ control }) => control("2DTextInputComponent").setEditing("FeatureTest", 2, 7)],
  ["the focus goes", ({ control }) => { control("2DTextInputComponent").setEditing(null); control("2DTextInputComponent").setFocused(false); }],
  ["a list opens", ({ control }) => control("2DDropdownComponent").setExpanded(true, { count: 3, up: false })],
  ["it scrolls", ({ control }) => control("2DDropdownComponent").scrollList(1)],
  ["it closes", ({ control }) => control("2DDropdownComponent").setExpanded(false)],
  ["a counter and a bar change in every frame", ({ control }) => (frame) => {
    const bar = control("2DProgressBarComponent"), counter = control("2DNumericInputComponent");
    bar.update({ classId: bar.classId, properties: { ...bar.properties, value: 0.1 + frame * 0.11 } });
    counter.update({ classId: counter.classId, properties: { ...counter.properties, value: 90 + frame * 7 } });
  }],
  ["a text is rewritten in every frame", ({ hud }) => (frame) => countTo(hud, frame * 1237)],
  ["widgets move over each other in every frame", ({ named }) => {
    const moved = named(/^actor-\d+$/).filter((_, index) => index % 3 === 0);
    return (frame) => { for (const [index, mesh] of moved.entries()) { mesh.position.x += frame % 2 ? 37.5 : -12.25; mesh.position.y += index % 2 ? 9.5 : -9.5; } };
  }],
  ["widgets turn in every frame", ({ named }) => {
    const turned = named(/^actor-\d+$/).slice(-8);
    return () => { for (const mesh of turned) mesh.rotation.z += 0.13; };
  }],
  ["a widget is hidden", ({ named }) => named(/^actor-\d+$/)[0]!.setEnabled(false)],
  ["it shows again", ({ named }) => named(/^actor-\d+$/)[0]!.setEnabled(true)],
  ["backgrounds are not drawn", ({ named }) => { for (const mesh of named(/\|background$/).slice(0, 4)) mesh.isVisible = false; }],
  ["they are again, half seen through", ({ named }) => { for (const mesh of named(/\|background$/).slice(0, 4)) { mesh.isVisible = true; mesh.visibility = 0.5; } }],
  ["a fade runs", ({ named }) => { const faded = named(/\|background$/).slice(4, 9); return (frame) => { for (const mesh of faded) applyOverlayVisualStyle(mesh, { opacity: 1 - frame * 0.15, tint: [1, 1 - frame * 0.1, 0.3, 1] }); }; }],
  ["a widget joins", ({ hud }) => { panel(hud, "joined", 700, 260, [0.9, 0.2, 0.5, 0.8]).position.set(300, 420, -0.5); }],
  ["it changes its place in depth", ({ hud }) => { hud.getMeshByName("joined")!.position.z = 0.6; }],
  ["it leaves", ({ hud }) => hud.getMeshByName("joined")!.dispose()],
  ["a blur comes over the HUD", ({ hud }) => { const blur = createBackgroundBlurMesh(hud, "blur", { sigma: 6, cornerRadius: 8 }); blur.position.set(-200, 100, -0.6); blur.scaling.set(8, 5, 1); }],
  ["it goes", ({ hud }) => hud.getMeshByName("blur")!.dispose()],
  ["what a box cuts scrolls", ({ layout, named }) => (frame) => {
    const rows = named(/^row-\d+$/);
    for (const mesh of rows) mesh.position.y += 21.5;
    layout.apply({ type: "sceneLayerLayout", layerId: "hud", entries: rows.map((mesh, index) => ({
      slotId: 9000 + index, actorId: mesh.name, rect: { x: 0, y: 0, width: 400, height: 200 }, clip: { x: 0, y: frame * 4, width: 400, height: 200 }, scrollAncestors: [],
    })) });
  }],
  ["the camera pans in every frame", ({ compositor }) => (frame) => compositor.setCamera("hud", { x: frame * 23, y: frame * -11, rotation: 0, zoom: 1 })],
  ["it comes nearer", ({ compositor }) => compositor.setCamera("hud", { x: 137, y: -61, rotation: 0, zoom: 1.15 })],
  ["it turns", ({ compositor }) => compositor.setCamera("hud", { x: -40, y: 25, rotation: 4, zoom: 0.9 })],
  ["the camera is back", ({ compositor }) => compositor.setCamera("hud", { x: 0, y: 0, rotation: 0, zoom: 1 })],
  ["the window gets smaller", (play) => size(play, 480, 300)],
  ["and higher than wide", (play) => size(play, 300, 420)],
  ["and is as it was", (play) => size(play, WIDTH, HEIGHT)],
  ["a layer as large as what it holds comes", ({ add }) => {
    add("desired", 20, { design: { sizeMode: "desired", customSizePx: { width: 1, height: 1 }, rootAnchor: "center", scaling: "fitToScreen" }, rect: { width: 100, height: 100, center: [0, 0] } }, (scene) => {
      panel(scene, "content", 400, 200, [0.2, 0.9, 0.6, 0.7]);
      createText2DMesh(scene, "content|label", { text: "Desired", size: 60 }).position.z = -0.1;
    });
  }],
  ["what it holds grows in every frame", ({ compositor }) => {
    const content = compositor.layers().find(({ layerId }) => layerId === "desired")!.scene.getMeshByName("content")!;
    return (frame) => content.scaling.set(400 + frame * 90, 200 + frame * 35, 1);
  }],
  ["it goes", ({ compositor }) => compositor.remove("desired")],
  ["a layer of another size comes in its place", ({ add }) => { add("toast", 30, custom(800, 800), (scene) => { panel(scene, "toast", 500, 300, [0.9, 0.7, 0.1, 0.9]).position.set(120, -200, 0); createText2DMesh(scene, "toast|label", { text: "Toast", size: 90 }).position.set(120, -200, -0.1); }); }],
  ["it goes under the HUD", ({ compositor }) => compositor.setZOrder("toast", -10)],
  ["it goes", ({ compositor }) => compositor.remove("toast")],
  ["the quality falls: fewer pixels, coarser glyphs", (play) => { play.quality.glyphs = 0.5; play.engine.setHardwareScalingLevel(2); size(play, WIDTH / 2, HEIGHT / 2); }],
  ["the quality is back", (play) => { play.quality.glyphs = 1; play.engine.setHardwareScalingLevel(1); size(play, WIDTH, HEIGHT); }],
  ["the node of a layer in the world moves", ({ node }) => () => { node.position.x += 14; node.rotation.y += 0.08; }],
  ["the world's camera turns", ({ camera }) => () => { camera.rotation.y += 0.02; }],
  ["the layer in the world is drawn larger and opaque", ({ compositor }) => { compositor.setHost("world", worldHost({ drawSize: [700, 300], blendMode: "opaque" })); }],
  ["it is hidden", ({ compositor }) => { compositor.setHost("world", worldHost({ drawSize: [700, 300], blendMode: "opaque", visible: false })); }],
  ["it shows on the screen", ({ compositor }) => { compositor.setHost("world", worldHost({ space: "screen" })); }],
  ["its node moves", ({ node }) => () => { node.position.y += 9; }],
  ["the graphics context is lost and back", async ({ engine, compositor }) => { await loseAndRestoreContext(engine); compositor.invalidate(); }],
];

const worldHost = (properties: Record<string, unknown>) => {
  const { layerActorClassId: _class, layerAssetGuid: _asset, ...display } = parseLayerComponentProperties({ drawSize: [480, 270], space: "world", updateRate: "everyFrame", ...properties });
  void _class; void _asset;
  return { ...display, componentId: "layer", ownerActorGuid: "sign", ownerSlotId: 3, visible: properties.visible !== false } as never;
};

/** How many frames after a change are read. */
const FRAMES = 4;

/** Plays every change, drawn from what the layers keep or (`anew`) with each frame worked out from nothing. */
async function play(engine: AbstractEngine, anew: boolean): Promise<ChangedFrame[]> {
  drawLayersFullPath(anew);
  engine.setHardwareScalingLevel(1);
  engine.setSize(WIDTH, HEIGHT);
  const world = new Scene(engine), camera = new UniversalCamera("world", new Vector3(0, 0, -900), world), node = MeshBuilder.CreateBox("sign", { size: 60 }, world);
  world.clearColor = new Color4(0.05, 0.07, 0.11, 1);
  camera.maxZ = 5_000;
  new HemisphericLight("light", new Vector3(0.2, 1, -0.3), world);
  node.position.set(-260, 60, 0);
  world.activeCamera = camera;
  const view = new SceneRenderCoordinator(world, { leanPreparation: true }), quality = { glyphs: 1 };
  const compositor = new SceneLayerCompositor({ engine, worldScene: world, worldCamera: () => camera, hostNode: () => node, layerGlyphRasterScale: () => quality.glyphs });
  /** Layers that have not presented yet: they validate each frame until they do, as Play's loading does. */
  const presenting = new Set<string>();
  const image = (scene: Scene, seed: number) => {
    const pixels = new Uint8Array(16 * 16 * 4).map((_, index) => (index % 4 === 3 ? 255 : (index * 7 + seed * 60) & 255));
    return RawTexture.CreateRGBATexture(pixels, 16, 16, scene);
  };
  const add = (layerId: string, zOrder: number, canvas: LayerCanvas, build: (scene: Scene) => void, host?: ReturnType<typeof worldHost>) => {
    const { scene } = compositor.create({ type: "sceneLayerCreate", layerId, assetGuid: layerId, zOrder, ownerSceneGuid: null, canvas, ...(host ? { host } : {}) });
    build(scene);
    if (anew) setSceneDrawBatching(scene, false);
    presenting.add(layerId);
    return scene;
  };
  try {
    const hud = add("hud", 10, custom(SCENE_LAYER_HUD_CANVAS.width, SCENE_LAYER_HUD_CANVAS.height), (scene) => {
      const textures = new Map<string, RawTexture>();
      buildSceneLayerHud(scene, { texture: (guid) => { const held = textures.get(guid) ?? image(scene, textures.size); textures.set(guid, held); return held; } });
      countTo(scene, 0);
      for (let row = 0; row < 6; row += 1) panel(scene, `row-${row}`, 380, 50, [0.3 + row * 0.1, 0.5, 0.9 - row * 0.1, 0.9]).position.set(0, -60 + row * 60, -0.45);
    });
    add("world", 0, custom(480, 270), (scene) => {
      panel(scene, "sign", 400, 200, [0.1, 0.4, 0.9, 0.85]);
      createText2DMesh(scene, "sign|label", { text: "World", size: 70 }).position.z = -0.1;
    }, worldHost({}));
    const layout = new OverlayLayoutRenderer((layerId) => compositor.layers().find((layer) => layer.layerId === layerId)?.scene);
    const named = (end: RegExp) => hud.meshes.filter((mesh) => end.test(mesh.name));
    const control = (classId: string) => hud.meshes.map((mesh) => uiControl2DMesh(mesh)).find((visual) => visual?.classId === classId)!;
    const linking = () => pendingDriverEffects(engine).length > 0;
    const frame = () => {
      engine.beginFrame();
      let presented = true;
      try {
        const draw = (layerId: string, render: () => boolean) => {
          const draws = readEngineDrawCalls(engine);
          if (render()) presenting.delete(layerId);
          // A layer whose new renderer still prepares shows nothing, which says nothing of what the layers keep.
          if (readEngineDrawCalls(engine) === draws) presented = false;
        };
        compositor.beforeWorld(presenting, draw);
        if (!view.render(false).rendered) presented = false;
        compositor.render(presenting, draw);
      } finally { engine.endFrame(); }
      return presented && presenting.size === 0;
    };
    const settle = async () => {
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 6;) {
        await view.prepare();
        for (const { layerId } of compositor.layers()) await compositor.prepare(layerId, () => {});
        const before = linking();
        settled = frame() && !before && !linking() ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error("The layers did not settle");
        if (!settled) await new Promise<void>((resolve) => setTimeout(resolve, 8));
      }
    };
    const digest = async () => {
      const pixels = await engine.readPixels(0, 0, engine.getRenderWidth(), engine.getRenderHeight());
      const sum = await crypto.subtle.digest("SHA-256", new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength) as Uint8Array<ArrayBuffer>);
      return `${engine.getRenderWidth()}x${engine.getRenderHeight()} ${[...new Uint8Array(sum)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    };
    await settle();
    const frames: ChangedFrame[] = [];
    for (const [change, apply] of CHANGES) {
      const goesOn = await apply({ engine, compositor, hud, camera, node, layout, named, control, add, quality });
      let waited = presenting.size > 0 || linking();
      if (waited) await settle();
      for (let after = 1; after <= (goesOn ? FRAMES * 2 : FRAMES); after += 1) {
        goesOn?.(after);
        let before = linking(), presented = frame();
        // The change has the world prepare anew, which a game waits for too.
        if (after === 1 && !goesOn && (before || linking() || !presented)) {
          waited = true;
          await settle();
          before = linking();
          presented = frame();
        }
        frames.push({ change, after, digest: await digest(), waited, unsettled: before || linking() || !presented });
      }
    }
    return frames;
  } finally {
    drawLayersFullPath(false);
    await compositor.dispose();
    await view.dispose();
    world.dispose();
  }
}

export async function runSceneLayerChangesProof(): Promise<{ kept: ChangedFrame[]; anew: ChangedFrame[] }> {
  const canvas = document.createElement("canvas");
  document.getElementById("root")!.append(canvas);
  const engine: AbstractEngine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  try {
    await play(engine, false);
    await play(engine, true);
    return { kept: await play(engine, false), anew: await play(engine, true) };
  } finally {
    engine.dispose();
    canvas.remove();
  }
}
