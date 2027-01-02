import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultWaterDefinition, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeWaterBody, type AntiAliasingMode,
} from "@haptic/core";
import {
  builtInWaterMaterial, compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh,
  setSceneRenderSettings, setSceneWaterTime, updateSceneWater,
} from "@haptic/render";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { managedRenderReservations } from "@haptic/render/managed-render-resources";
import { allowSceneScreenShadows, sceneMultisampleCount } from "@haptic/render/render-settings";
import { antiAliasingSettingsFor, setUnlitMaterial, noteReflectiveMaterial } from "@haptic/render/editor-proofs";

const WIDTH = 96;
const HEIGHT = 64;

/** One configuration's frames: two consecutive captures of a static camera, the scene pass's sample count and the view's tasks. */
export type AntiAliasingCapture = { label: string; samples: number; tasks: string[]; first: number[]; second: number[] };

/**
 * A static camera over white unlit panels with long diagonal edges on black, drawn as a world view at each
 * Anti-Aliasing mode, directly (no post effects) and through a settings chain (a vignette): two consecutive frames each;
 * a sprite's quad whose UVs map a frame of a nearest-sampled atlas, and an alpha-tested tile of one, at Off and 4x.
 */
export async function runAntiAliasingProof() {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const captures: AntiAliasingCapture[] = [];
  // WebGL errors (a refused blit raises INVALID_OPERATION without logging).
  const glErrors: number[] = [];
  const gl = (engine as unknown as { _gl?: WebGL2RenderingContext })._gl;
  try {
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0, 0, 0, 1);
    const camera = new FreeCamera("Anti-Aliasing Camera", new Vector3(0, 0, -6), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    // A world view's Scene: only it follows the tier's Anti-Aliasing.
    allowSceneScreenShadows(scene, () => false);
    const material = new PBRMaterial("Anti-Aliasing White", scene);
    material.unlit = true;
    material.albedoColor = new Color3(1, 1, 1);
    const panel = MeshBuilder.CreatePlane("Anti-Aliasing Panel", { width: 3, height: 3 }, scene);
    panel.rotation.z = 0.35;
    panel.position.x = -1.6;
    panel.material = material;
    const triangle = MeshBuilder.CreateDisc("Anti-Aliasing Triangle", { radius: 1.2, tessellation: 3 }, scene);
    triangle.position.set(1.8, 0.2, 0);
    triangle.material = material;
    // An alpha-tested quad: a 4 × 4 texture opaque in its centre 2 × 2, filtered, cut at 0.5, so every edge it shows
    // is an alpha-test edge inside the quad.
    const alpha = new Uint8Array(4 * 4 * 4).fill(255);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) alpha[(y * 4 + x) * 4 + 3] = x > 0 && x < 3 && y > 0 && y < 3 ? 255 : 0;
    const cutout = RawTexture.CreateRGBATexture(alpha, 4, 4, scene, false, false, Texture.BILINEAR_SAMPLINGMODE);
    cutout.hasAlpha = true;
    const quad = MeshBuilder.CreatePlane("Anti-Aliasing Cutout", { size: 4 }, scene);
    quad.rotation.z = 0.35;
    setUnlitMaterial(quad, { textured: true, backFaceCulling: false, fog: false, role: "world" }, {
      texture: cutout, color: [1, 1, 1], alpha: 1, cutoff: 0.5, blend: false, textureAlpha: true,
    });
    // A sprite's quad: a nearest-sampled 8 × 8 atlas whose white 4 × 4 frame its UVs map, ringed by magenta texels its
    // frame never shows, turned so its edges cross pixels partly.
    const atlasTexels = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const frame = x >= 2 && x < 6 && y >= 2 && y < 6;
      atlasTexels.set(frame ? [255, 255, 255, 255] : [255, 0, 255, 255], (y * 8 + x) * 4);
    }
    const atlas = RawTexture.CreateRGBATexture(atlasTexels, 8, 8, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    const sprite = MeshBuilder.CreatePlane("Anti-Aliasing Sprite", { size: 3, updatable: true }, scene);
    sprite.updateVerticesData(VertexBuffer.UVKind, new Float32Array([0.25, 0.25, 0.75, 0.25, 0.75, 0.75, 0.25, 0.75]));
    sprite.rotation.z = 0.35;
    setUnlitMaterial(sprite, { textured: true, backFaceCulling: false, fog: false, role: "world" }, {
      texture: atlas, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false,
    });
    // A tile's quad: the middle 16 × 16 cell of a nearest-sampled 48 × 48 atlas, framed half a texel in as tiles are and
    // cut at 0.4, about one texel per pixel. A 3-texel magenta ring below the cutoff surrounds its white centre, and
    // every other cell is opaque white, so a pixel's neighbours sample an opaque texel both at the ring's inner edge and
    // past the quad's edge.
    const tileTexels = new Uint8Array(48 * 48 * 4);
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
      const cellX = x - 16, cellY = y - 16;
      const ring = cellX >= 0 && cellX < 16 && cellY >= 0 && cellY < 16 && (Math.min(cellX, cellY) < 3 || Math.max(cellX, cellY) > 12);
      tileTexels.set(ring ? [255, 0, 255, 89] : [255, 255, 255, 255], (y * 48 + x) * 4);
    }
    const tileAtlas = RawTexture.CreateRGBATexture(tileTexels, 48, 48, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    tileAtlas.hasAlpha = true;
    const tile = MeshBuilder.CreatePlane("Anti-Aliasing Tile", { size: 1.2, updatable: true }, scene);
    const low = 16.5 / 48, high = 31.5 / 48;
    tile.updateVerticesData(VertexBuffer.UVKind, new Float32Array([low, low, high, low, high, high, low, high]));
    tile.rotation.z = 0.35;
    setUnlitMaterial(tile, { textured: true, backFaceCulling: false, fog: false, role: "world" }, {
      texture: tileAtlas, color: [1, 1, 1], alpha: 1, cutoff: 0.4, blend: false, textureAlpha: true,
    });
    const show = (subject: "panels" | "cutout" | "sprite" | "tile") => {
      panel.setEnabled(subject === "panels");
      triangle.setEnabled(subject === "panels");
      quad.setEnabled(subject === "cutout");
      sprite.setEnabled(subject === "sprite");
      tile.setEnabled(subject === "tile");
    };
    const graph = new ForwardSceneFrameGraph(scene);
    const apply = async (antiAliasing: AntiAliasingMode, chain: boolean) => {
      const effects = normalizeRenderEffectsSettings(chain ? { vignette: { enabled: true, weight: 0.01 } } : undefined);
      const { method, quality } = antiAliasingSettingsFor(antiAliasing);
      setSceneRenderSettings(scene, { mode: "pbr", effects, antiAliasing: { method }, quality: normalizeRenderingQuality({ postprocessing: { antiAliasingQuality: quality } }) });
      const deadline = performance.now() + 15_000;
      await graph.prepare(camera);
      while (!graph.readiness(camera).ready) {
        if (performance.now() > deadline) throw new Error("Anti-aliasing readiness timed out");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    };
    const frame = async () => {
      const deadline = performance.now() + 15_000;
      for (;;) {
        engine.beginFrame();
        let rendered: boolean;
        try {
          rendered = graph.render(camera, false).rendered !== false;
        } finally {
          engine.endFrame();
        }
        for (let error = gl?.getError(); gl && error !== gl.NO_ERROR; error = gl.getError()) glErrors.push(error!);
        if (rendered) break;
        if (performance.now() > deadline) throw new Error("Anti-aliasing presentation timed out");
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
        await graph.prepare(camera);
      }
      const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    try {
      for (const [label, mode, chain, subject] of [
        ["off", "off", false, "panels"], ["msaa4", "msaa4", false, "panels"], ["msaa2", "msaa2", false, "panels"],
        ["chain off", "off", true, "panels"], ["chain msaa4", "msaa4", true, "panels"],
        ["cutout off", "off", false, "cutout"], ["cutout msaa4", "msaa4", false, "cutout"], ["off again", "off", false, "panels"],
        ["msaa4 last", "msaa4", false, "panels"], ["sprite off", "off", false, "sprite"], ["sprite msaa4", "msaa4", false, "sprite"],
        ["tile off", "off", false, "tile"], ["tile msaa4", "msaa4", false, "tile"], ["cutout see-through", "msaa4", false, "cutout"],
      ] as const) {
        show(subject);
        scene.clearColor.a = label === "cutout see-through" ? 0 : 1;
        await apply(mode, chain);
        await frame();
        const first = await frame();
        const second = await frame();
        captures.push({ label, samples: sceneMultisampleCount(scene), tasks: graph.taskNames(), first, second });
      }
    } finally {
      graph.dispose();
      // The release waits, from a microtask on, for the frame after the disposal.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      engine.beginFrame();
      engine.endFrame();
      await graph.whenReleased();
      scene.dispose();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      engine.beginFrame();
      engine.endFrame();
    }
    return { width: WIDTH, captures, glErrors, reservations: managedRenderReservations(engine) };
  } finally {
    engine.dispose();
    canvas.remove();
  }
}

/** A rough graph Material of one colour, drawn with the light block. */
async function matte(scene: Scene, name: string, color: Color3, roughness = 1) {
  const doc = createDefaultMaterialDocument(name);
  doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [color.r, color.g, color.b];
  doc.nodes.find((node) => node.id === "output")!.properties[materialPinDefaultPropertyKey("roughness")] = [roughness];
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(`${name} did not lower`);
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error(`${name} did not compile`);
  await compiled.ready;
  return compiled.material;
}

/**
 * Silhouettes over effects that read depth: a lit pier and boxes over a smooth floor and still water, with Ambient
 * Occlusion and Real-Time Reflections on, drawn by a world view at MSAA Off and 4x. MSAA changes only edge pixels when
 * every reader's depth matches the resolved colour; a halo shows as changed pixels beside the silhouettes.
 */
export async function runAntiAliasingHaloProof() {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const captures: { label: string; samples: number; pixels: number[] }[] = [];
  try {
    const scene = new Scene(engine);
    scene.clearColor = new Color4(0.55, 0.7, 0.9, 1);
    configureEditorRenderingGroups(scene);
    allowSceneScreenShadows(scene, () => false);
    const camera = new FreeCamera("Halo Camera", new Vector3(0, 300, -700), scene);
    camera.rotationQuaternion = Quaternion.FromEulerAngles(0.42, 0, 0);
    camera.minZ = 10;
    camera.maxZ = 10_000;
    scene.activeCamera = camera;
    new HemisphericLight("Halo Sky", new Vector3(0.3, 1, -0.2), scene);
    const floor = MeshBuilder.CreateBox("Halo Floor", { width: 1000, height: 20, depth: 1000 }, scene);
    floor.material = await matte(scene, "Halo Floor", new Color3(0.9, 0.12, 0.08), 0.2);
    floor.position.y = -120;
    const grey = await matte(scene, "Halo Grey", new Color3(0.8, 0.8, 0.8));
    // Matte, but declared as a surface that may reflect: the frame keeps the reflections' passes over its depth.
    noteReflectiveMaterial(grey);
    const pier = MeshBuilder.CreateBox("Halo Pier", { width: 100, height: 300, depth: 100 }, scene);
    pier.material = grey;
    pier.position.set(150, 0, 100);
    const crate = MeshBuilder.CreateBox("Halo Crate", { size: 80 }, scene);
    crate.material = grey;
    crate.rotation.y = 0.5;
    crate.position.set(-180, -70, -100);
    createWaterMesh(scene, "Halo Lake", normalizeWaterBody({ width: 400, length: 400, resolution: 16 }),
      { ...createDefaultWaterDefinition(), waveHeight: 0, swellHeight: 0, detailWaves: 0, refraction: 0.35 }, builtInWaterMaterial(scene));
    setSceneWaterTime(scene, 0);
    const effects = normalizeRenderEffectsSettings({ ambientOcclusion: { enabled: true }, reflections: { enabled: true } });
    const graph = new ForwardSceneFrameGraph(scene);
    const read = async () => {
      const pixels = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      return Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength));
    };
    try {
      for (const antiAliasing of ["off", "msaa4"] as const) {
        const { method, quality } = antiAliasingSettingsFor(antiAliasing);
        setSceneRenderSettings(scene, { mode: "pbr", effects, antiAliasing: { method }, quality: normalizeRenderingQuality({ postprocessing: { antiAliasingQuality: quality } }) });
        const deadline = performance.now() + 30_000;
        await graph.prepare(camera);
        for (let drawn = 0; drawn < 3;) {
          if (performance.now() > deadline) throw new Error("Halo presentation timed out");
          // The waterline around the pier and the crate is built at once, as in a load: a frame's own update leaves it to a
          // worker, whose result may come after the first capture.
          updateSceneWater(scene, false, true);
          engine.beginFrame();
          try {
            if (graph.render(camera, false).rendered !== false) drawn++;
          } finally {
            engine.endFrame();
          }
          if (drawn < 3) await new Promise<void>((resolve) => setTimeout(resolve, 16));
        }
        captures.push({ label: antiAliasing, samples: sceneMultisampleCount(scene), pixels: await read() });
      }
      return { width: WIDTH, captures, tasks: graph.taskNames() };
    } finally {
      graph.dispose();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      engine.beginFrame();
      engine.endFrame();
      await graph.whenReleased();
      scene.dispose();
    }
  } finally {
    engine.dispose();
    canvas.remove();
  }
}
