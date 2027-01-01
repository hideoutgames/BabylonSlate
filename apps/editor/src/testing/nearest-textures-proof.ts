/**
 * Test-build-only oracle for Nearest Texture Filtering: a frozen unlit graph Material samples a 4 x 4 checker Texture
 * magnified over three strips that fill a world view. Drawn with the switch off, on, off again, then with a second
 * Material whose Texture loads while the switch is on. Linear filtering blends the checker's cells into greys;
 * nearest leaves only its two colours. Last, a black and white checker as Color and as Data, magnified, where the filter
 * blends its texels, and far finer than the view's pixels, where mip levels do: half the light every way. Finer than
 * the pixels it is drawn as Pixel Art too, from the levels hard texels are given then, also after a lost context.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { KhronosTextureContainer2 } from "@babylonjs/core/Misc/khronosTextureContainer2";
import { Scene } from "@babylonjs/core/scene";
import { normalizePixelArtSettings, normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import {
  acquireMaterialTexture, configureKtx2DecoderRuntime, configureKtx2Transcoder, MaterialLibrary, materialTextureSampling, resourceCacheForEngine,
  setNearestTextures, setSceneRenderSettings, setTextureSamplers,
} from "@haptic/render";
import { setPixelArtTextures } from "@haptic/render/editor-proofs";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { allowSceneScreenShadows } from "@haptic/render/render-settings";
import { loseAndRestoreContext } from "./context-restore-proof";
import { createDefaultMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";

const WIDTH = 160;
const HEIGHT = 120;

/** A 4 x 4 checker PNG of `dark` and `light` grey levels. */
async function checkerPng(dark: number, light: number): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 4;
  const context = canvas.getContext("2d")!;
  const image = context.createImageData(4, 4);
  for (let index = 0; index < 16; index++) {
    const value = ((index % 4) + Math.floor(index / 4)) % 2 ? light : dark;
    image.data.set([value, value, value, 255], index * 4);
  }
  context.putImageData(image, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("no PNG")), "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}

/** `ktx2` is the same black and white checker, encoded. */
export async function runNearestTexturesProof(ktx2: number[]) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  configureKtx2Transcoder(KhronosTextureContainer2);
  configureKtx2DecoderRuntime(KhronosTextureContainer2, { caps: engine.getCaps(), renderer: engine.getGlInfo().renderer });
  const scene = new Scene(engine);
  const graph = new ForwardSceneFrameGraph(scene, {});
  try {
    scene.clearColor = new Color4(0, 0, 0, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -2), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, { quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ enabled: false }) });
    const textures = new Map([["checker", await checkerPng(30, 220)], ["late", await checkerPng(30, 220)]]);
    const cache = resourceCacheForEngine(engine);
    const library = new MaterialLibrary({
      acquireTexture: (guid, _scene, filter) => acquireMaterialTexture(cache, guid, engine, textures.get(guid)!, materialTextureSampling(filter)),
    });
    const material = async (guid: string, colorSpace = "color", tiling = 1, filter = "linear") => {
      const doc = createDefaultMaterialDocument(guid);
      doc.nodes.push({ id: "sample", type: "texture.sample", properties: { textureGuid: guid, colorSpace, filter }, position: { x: 0, y: 0 } });
      doc.nodes.push({ id: "tiled", type: "texture.transformUv", properties: { [materialPinDefaultPropertyKey("tiling")]: [tiling, tiling] }, position: { x: 0, y: 0 } });
      doc.edges.push({ id: "uv", sourceNodeId: "tiled", sourcePinId: "out", targetNodeId: "sample", targetPinId: "uv" });
      doc.edges = doc.edges.filter((edge) => !(edge.targetNodeId === "output" && edge.targetPinId === "baseColor"));
      doc.edges.push({ id: "base", sourceNodeId: "sample", sourcePinId: "rgb", targetNodeId: "output", targetPinId: "baseColor" });
      doc.nodes.find((node) => node.id === "output")!.properties[materialPinDefaultPropertyKey("metallic")] = [0];
      // Unlit: the view shows the texels, no shading gradient over them.
      const acquired = library.acquire(scene, guid, doc, { unlit: true });
      if (acquired.ok === false) throw new Error(`the ${guid} Material did not compile: ${JSON.stringify(acquired.diagnostics)}`);
      await acquired.ready;
      // As the editor freezes the Materials it is not editing: a frozen Material keeps its bindings between draws.
      acquired.material.freeze();
      return acquired.material;
    };
    // Three strips share the Material: a frozen Material binds only the first of a run of draws.
    const checker = await material("checker");
    const strips = [-1, 0, 1].map((column) => {
      const strip = MeshBuilder.CreatePlane(`strip-${column}`, { width: 0.8, height: 2.2 }, scene);
      strip.position.x = column * 0.8;
      strip.material = checker;
      return strip;
    });
    /** Draws until the view presents a few frames, then counts the pixels between the checker's two levels. */
    const capture = async () => {
      for (let frame = 0, presented = 0; presented < 6; frame++) {
        if (frame > 600) throw new Error("The view did not present");
        await graph.prepare(camera);
        engine.beginFrame();
        let rendered: boolean;
        try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
        if (rendered) presented++;
        if (presented < 6) await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const read = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      const pixels = Array.from(new Uint8Array(read.buffer, read.byteOffset, read.byteLength));
      let low = 255, high = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        low = Math.min(low, pixels[offset]!);
        high = Math.max(high, pixels[offset]!);
      }
      let between = 0, light = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const level = (pixels[offset]! - low) / Math.max(1, high - low);
        if (level > 0.2 && level < 0.8) between++;
        const stored = pixels[offset]! / 255;
        light += stored <= 0.04045 ? stored / 12.92 : ((stored + 0.055) / 1.055) ** 2.4;
      }
      /** The mean light of the view, 0 to 1. */
      return { low, high, between, light: light / (pixels.length / 4) };
    };
    const off = await capture();
    setNearestTextures(engine, true);
    const on = await capture();
    setNearestTextures(engine, false);
    const restored = await capture();
    setNearestTextures(engine, true);
    const late = await material("late");
    for (const strip of strips) strip.material = late;
    const loadedWhileOn = await capture();
    setNearestTextures(engine, false);
    const light: Record<string, number> = {};
    for (const [name, colorSpace, tiling, bytes] of [
      ["fine color", "color", 400, null], ["fine data", "data", 400, null],
      ["large color", "color", 1, null], ["large data", "data", 1, null], ["large encoded color", "color", 1, new Uint8Array(ktx2)],
    ] as const) {
      textures.set(name, bytes ?? await checkerPng(0, 255));
      const blended = await material(name, colorSpace, tiling);
      for (const strip of strips) strip.material = blended;
      light[name] = (await capture()).light;
    }
    // A world view that draws Pixel Art gives hard texels levels: the plain upload's, and an sRGB one's (Mipmaps off).
    const spread: Record<string, number> = {};
    setTextureSamplers(engine, new Map([["fine hard sRGB", { mipmaps: "off" }]]));
    allowSceneScreenShadows(scene, () => false);
    setPixelArtTextures(engine, scene, true);
    setSceneRenderSettings(scene, {
      pixelArt: normalizePixelArtSettings({ enabled: true, height: HEIGHT / 2 }), quality: normalizeRenderingQuality({}), shadows: normalizeShadowSettings({ enabled: false }),
    });
    for (const [name, colorSpace, filter] of [["fine hard color", "color", "nearest"], ["fine hard data", "data", "nearest"], ["fine hard sRGB", "color", "linear"]] as const) {
      setNearestTextures(engine, filter === "linear");
      textures.set(name, await checkerPng(0, 255));
      const hard = await material(name, colorSpace, 400, filter);
      for (const strip of strips) strip.material = hard;
      const drawn = await capture();
      light[name] = drawn.light;
      spread[name] = drawn.high - drawn.low;
      if (filter === "linear" || colorSpace === "data") continue;
      // The same after the browser took the graphics context and gave it back.
      const lease = acquireMaterialTexture(cache, name, engine, textures.get(name)!, materialTextureSampling("nearestColor"))!;
      const internal = lease.resource.getInternalTexture()!;
      // As a view's owner does: the graph's targets went with the context.
      engine.onContextLostObservable.addOnce(() => graph.rebuildGraph());
      engine.onContextRestoredObservable.addOnce(() => graph.rebuildGraph());
      await loseAndRestoreContext(engine);
      for (const deadline = performance.now() + 30_000; !internal.isReady;) {
        if (performance.now() > deadline) throw new Error("The image did not load again");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      lease.release();
      const restored = await capture();
      light[`${name}, restored`] = restored.light;
      spread[`${name}, restored`] = restored.high - restored.low;
    }
    setPixelArtTextures(engine, scene, false);
    return { off, on, restored, loadedWhileOn, light, spread };
  } finally {
    setNearestTextures(engine, false);
    graph.dispose();
    await graph.whenReleased();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
