/**
 * Test-build-only proof of the scene's depth in Surface Materials (Depth Fade, Scene Depth, Pixel Depth): a level plane
 * at 0 cm cuts through a 1 m box over a bed 2 m down, drawn through the Forward FrameGraph at a device's own quality
 * level, with a sphere floating between the plane and the camera and, where asked, built-in water beside the plane. The
 * plane shows its fade over 40 cm as a grey, unlit, or a constant white the fade cannot change, lit, so a spec can hold
 * the second against the same plane without the node.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultWaterDefinition, normalizeRenderEffectsSettings, normalizeShadowSettings, normalizeWaterBody, RENDER_QUALITY_PROFILES, type QualityLevel,
} from "@haptic/core";
import {
  applyAuthoredLightProperties, builtInWaterMaterial, compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh, setSceneRenderSettings, setSceneWaterTime, updateSceneWater,
} from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { allowSceneScreenShadows } from "@haptic/render/render-settings";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialBlendMode } from "@haptic/shader-graph";

export type DepthFadeSurface = {
  blendMode: MaterialBlendMode;
  /**
   * `fade` shows Depth Fade, `subtract` the same from Scene Depth less Pixel Depth, `sceneDepth` Scene Depth's Depth.
   * `lit` is lit white that reads Depth Fade and does not show it, `plain` the same without the node.
   */
  shows: "fade" | "subtract" | "sceneDepth" | "lit" | "plain";
};
export type DepthFadeOptions = DepthFadeSurface & {
  quality: QualityLevel;
  water?: boolean;
  /** The surface is one instance of a mesh that does not show itself, as an instance pool draws it. */
  pooled?: boolean;
  /** Ambient occlusion, reflections and fog as the quality level allows them. */
  effects?: boolean;
};

const WIDTH = 480;
const HEIGHT = 300;
/** The surface's fade distance, in centimetres. */
const FADE = 40;

export async function runDepthFadeProof(options: DepthFadeOptions) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine);
  try {
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(0.1, 0.1, 0.2, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 350, -500), scene);
    camera.setTarget(Vector3.Zero());
    camera.minZ = 10;
    camera.maxZ = 10_000;
    scene.activeCamera = camera;
    // A world view's own depth is multisampled at Medium and above, and takes Screen-Space Shadows.
    allowSceneScreenShadows(scene, () => options.effects === true);
    setSceneRenderSettings(scene, {
      mode: "pbr",
      quality: RENDER_QUALITY_PROFILES[options.quality],
      effects: normalizeRenderEffectsSettings({
        ambientOcclusion: { enabled: options.effects === true }, reflections: { enabled: options.effects === true },
      }),
      shadows: normalizeShadowSettings({ cascades: 1, mapSize: 1024, distance: 3000, screenShadows: options.effects ? "high" : "off" }),
    });
    const sun = new DirectionalLight("sun", new Vector3(0.5, -0.7, 0.3).normalize(), scene);
    applyAuthoredLightProperties(sun, { color: [1, 1, 1], intensity: 3, castShadows: true, range: 4000, outerAngle: 70, innerAngle: 40 });

    const compile = async (name: string, color: number[], surface?: DepthFadeSurface) => {
      const doc = createDefaultMaterialDocument(name);
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
      const output = doc.nodes.find((node) => node.id === "output")!.properties;
      output[materialPinDefaultPropertyKey("roughness")] = [0.9];
      if (surface) {
        doc.blendMode = surface.blendMode;
        const node = (id: string, type: string, properties: Record<string, unknown> = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
        const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
          doc.edges.push({ id: `${sourceNodeId}-${targetNodeId}-${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
        let shown: [string, string] | undefined;
        if (surface.shows === "fade" || surface.shows === "lit") {
          node("fade", "input.depthFade", { [materialPinDefaultPropertyKey("distance")]: [FADE] });
          shown = ["fade", "fade"];
        } else if (surface.shows !== "plain") {
          node("scene", "input.sceneDepth");
          shown = ["scene", "depth"];
        }
        if (surface.shows === "subtract") {
          node("own", "input.pixelDepth");
          node("behind", "math.subtract");
          node("over", "math.divide", { [materialPinDefaultPropertyKey("b")]: [FADE] });
          wire("scene", "distance", "behind", "a");
          wire("own", "distance", "behind", "b");
          wire("behind", "out", "over", "a");
          shown = ["over", "out"];
        }
        if (surface.shows === "lit") {
          // At least 1 whatever the fade.
          node("white", "math.max", { [materialPinDefaultPropertyKey("b")]: [1] });
          wire("fade", "fade", "white", "a");
          doc.edges = doc.edges.filter((edge) => edge.targetPinId !== "baseColor");
          wire("white", "out", "output", "baseColor");
        } else if (shown) {
          doc.shadingModel = "unlit";
          doc.edges = doc.edges.filter((edge) => edge.targetPinId !== "baseColor");
          output[materialPinDefaultPropertyKey("baseColor")] = [0, 0, 0];
          wire(shown[0], shown[1], "output", "emissive");
          // A Masked surface is cut where the fade is under a half.
          if (surface.blendMode === "masked") wire(shown[0], shown[1], "output", "opacity");
        }
      }
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(`${name} did not lower: ${lowered.diagnostics.map((entry) => entry.message).join("; ")}`);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name });
      if (!compiled.ok) throw new Error(`${name} did not compile: ${compiled.diagnostics.map((entry) => entry.message).join("; ")}`);
      await compiled.ready;
      return compiled.material;
    };
    const put = (mesh: Mesh, material: Mesh["material"], x: number, y: number, z: number) => {
      mesh.position.set(x, y, z);
      mesh.material = material;
      mesh.receiveShadows = true;
    };
    put(MeshBuilder.CreateGround("bed", { width: 2400, height: 2400 }, scene), await compile("bed", [0.5, 0.45, 0.35]), 0, -200, 0);
    put(MeshBuilder.CreateBox("box", { size: 100 }, scene), await compile("box", [0.8, 0.1, 0.1]), 0, 0, 0);
    put(MeshBuilder.CreateSphere("sphere", { diameter: 60 }, scene), await compile("sphere", [0, 0, 1]), 130, 90, -120);
    const surface = MeshBuilder.CreateGround("surface", { width: 700, height: 500 }, scene);
    put(surface, await compile("surface", [1, 1, 1], options), 0, 0, 0);
    if (options.pooled) {
      surface.isVisible = false;
      surface.createInstance("pooled");
    }
    if (options.water) {
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 500, length: 900, depth: 200 }, "lake"), createDefaultWaterDefinition(), await builtInWaterMaterial(scene));
      lake.position.set(700, -20, 100);
      setSceneWaterTime(scene, 3);
    }

    const graph = new ForwardSceneFrameGraph(scene, { seedsFromSceneDepth: true });
    const deadline = performance.now() + 120_000;
    for (let presented = 0; presented < 5;) {
      scene.incrementRenderId();
      updateSceneWater(scene);
      await graph.prepare(camera);
      if (graph.readiness(camera).ready) {
        engine.beginFrame();
        try { if (graph.render(camera, false).rendered !== false) presented += 1; } finally { engine.endFrame(); }
      }
      if (performance.now() > deadline) throw new Error("The view never presented.");
      if (presented < 5) await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    const gl = engine._gl as WebGL2RenderingContext;
    const error = gl.getError();
    const read = await engine.readPixels(0, 0, WIDTH, HEIGHT);
    // Top row first.
    const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4), from = new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
    for (let row = 0; row < HEIGHT; row += 1) pixels.set(from.subarray((HEIGHT - 1 - row) * WIDTH * 4, (HEIGHT - row) * WIDTH * 4), row * WIDTH * 4);
    const picture = document.createElement("canvas");
    picture.width = WIDTH;
    picture.height = HEIGHT;
    picture.getContext("2d")!.putImageData(new ImageData(pixels, WIDTH, HEIGHT), 0, 0);
    const result = {
      width: WIDTH, height: HEIGHT, pixels: Array.from(pixels), png: picture.toDataURL("image/png"), glError: error,
      late: graph.lateSurfacesDiagnostics(), water: graph.waterSceneCopyDiagnostics(), tasks: graph.taskNames(), renderer: engine.getGlInfo().renderer,
    };
    graph.dispose();
    await graph.whenReleased();
    return result;
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
