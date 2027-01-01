/**
 * Test-build-only oracle for Bloom's threshold: a slab of one constant linear emissive level in a black view with a
 * Bloom Threshold of `threshold`. Bloom adds light to the black beside the slab only where the slab passes the threshold. Each
 * level is drawn with both highlight extracts: Babylon's, and Haptic's that fogs its source (`fogged`), which a view
 * with volumetric lighting uses.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings, type ColorPipelineMode } from "@haptic/core";
import { MaterialLibrary, setSceneRenderSettings } from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createDefaultMaterialDocument } from "@haptic/shader-graph";

const WIDTH = 160;
const HEIGHT = 120;

/** The red byte of the slab's middle, the brightest one of the black beside it, 4 to 12 pixels from its edge, and the highlight extract the view drew with. */
export async function runBloomThresholdProof(level: number, fogged: boolean, threshold = 1, mode: ColorPipelineMode = "sceneLinear"): Promise<{ slab: number; beside: number; extract: "plain" | "fogged" }> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine);
  const graph = new ForwardSceneFrameGraph(scene, {});
  try {
    scene.clearColor = new Color4(0, 0, 0, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -200), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, {
      mode: "pbr",
      effects: normalizeRenderEffectsSettings({
        colorPipeline: { mode },
        bloom: { enabled: true, threshold, weight: 1, kernel: 32, scale: 0.5 },
        // Without fog of its own the march idles, so the slab keeps its exact level.
        ...(fogged ? { volumetricLighting: { enabled: true, density: 0 } } : {}),
      }),
      quality: normalizeRenderingQuality({ postprocessing: { volumetricLighting: true } }),
      shadows: normalizeShadowSettings({ enabled: false }),
    });
    const surface = createDefaultMaterialDocument("slab");
    surface.nodes.find((node) => node.id === "baseColor")!.properties.value = [0, 0, 0];
    // A Vector3 is the number it says, where a color set on the pin is decoded from sRGB.
    surface.nodes.push({ id: "level", type: "const.vec3", position: { x: 0, y: 0 }, properties: { value: [level, level, level] } });
    surface.edges.push({ id: "level-emissive", sourceNodeId: "level", sourcePinId: "out", targetNodeId: "output", targetPinId: "emissive" });
    const acquired = new MaterialLibrary().acquire(scene, "slab", surface);
    if (acquired.ok === false) throw new Error(`The slab's Material did not compile: ${JSON.stringify(acquired.diagnostics)}`);
    await acquired.ready;
    // 40 pixels wide in the middle of the view.
    const slab = MeshBuilder.CreatePlane("slab", { size: 1 }, scene);
    const height = 2 * 200 * Math.tan(camera.fov / 2);
    slab.scaling.set(height / HEIGHT * 40, height / HEIGHT * 60, 1);
    slab.material = acquired.material;
    for (let frame = 0, presented = 0; presented < 6; frame++) {
      if (frame > 600) throw new Error("The view did not present");
      await graph.prepare(camera);
      engine.beginFrame();
      let rendered: boolean;
      try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
      if (rendered) presented++;
      if (presented < 6) await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    const read = await engine.readPixels(0, HEIGHT / 2, WIDTH, 1);
    const row = new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
    const effects = Object.keys((engine as unknown as { _compiledEffects: Record<string, unknown> })._compiledEffects);
    const red = (x: number) => row[x * 4]!;
    return { slab: red(WIDTH / 2), beside: Math.max(...Array.from({ length: 9 }, (_, index) => red(WIDTH / 2 + 24 + index))),
      extract: effects.some((name) => name.includes("hapticFoggedHighlights")) ? "fogged" : "plain" };
  } finally {
    graph.dispose();
    await graph.whenReleased();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
