/**
 * Test-build-only oracle for colors past what a half-float scene color holds: a slab whose Material gives one is drawn
 * through the production view in Scene Linear with Bloom and the Neutral tone curve on, and three pixels are read back:
 * the slab's middle, one in its glow and one past the glow's reach.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Engine } from "@babylonjs/core/Engines/engine";
import { EffectRenderer, EffectWrapper } from "@babylonjs/core/Materials/effectRenderer";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import { compileMaterialPlan, setSceneRenderSettings } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialBlendMode } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const WIDTH = 160;
const HEIGHT = 80;

export interface MaterialOverflowCase {
  /** A node, the literals of its pins, and the output pin its result goes to. */
  node: readonly [type: string, pins: Readonly<Record<string, readonly number[]>>];
  to: "baseColor" | "emissive";
  lit?: boolean;
  blendMode?: MaterialBlendMode;
  /** How many slabs stand one behind the other. Default 1. */
  slabs?: number;
  /** The brightness of the background. Default 0. */
  around?: number;
  /** The brightness of an opaque slab of the same size right behind. Default none. */
  behind?: number;
}

/**
 * The red, green and blue bytes of the slab's middle, 6 pixels beside it, and 40 pixels beside it. `fogged` draws with the
 * highlight extract that fogs its source, which a view with volumetric lighting uses.
 */
export async function runMaterialOverflowProof(cases: readonly MaterialOverflowCase[], fogged = false): Promise<Array<Record<"slab" | "glow" | "beyond", number[]>>> {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true, useLargeWorldRendering: true });
  engine.setSize(WIDTH, HEIGHT);
  const scene = new Scene(engine), view = new SceneRenderCoordinator(scene);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -200), scene);
    camera.setTarget(Vector3.Zero());
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, {
      mode: "pbr",
      effects: normalizeRenderEffectsSettings({ colorPipeline: { mode: "sceneLinear" }, toneMapping: "neutral", bloom: { enabled: true, threshold: 1, weight: 1, kernel: 32, scale: 0.5 },
        // Without fog of its own the march idles.
        ...(fogged ? { volumetricLighting: { enabled: true, density: 0 } } : {}) }),
      quality: normalizeRenderingQuality({ postprocessing: { volumetricLighting: true } }),
      shadows: normalizeShadowSettings({ enabled: false }),
    });
    const surface = async ({ node: [type, pins], to, lit, blendMode = "opaque" }: Pick<MaterialOverflowCase, "node" | "to" | "lit" | "blendMode">) => {
      const doc = createDefaultMaterialDocument("Overflow");
      if (!lit) doc.shadingModel = "unlit";
      doc.blendMode = blendMode;
      doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
      doc.nodes.push({ id: "node", type, position: { x: 0, y: 0 }, properties: Object.fromEntries(Object.entries(pins).map(([pin, value]) => [materialPinDefaultPropertyKey(pin), [...value]])) });
      doc.edges.push({ id: "node-output", sourceNodeId: "node", sourcePinId: "out", targetNodeId: "output", targetPinId: to });
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
      const compiled = compileMaterialPlan(lowered.plan, { scene, name: "overflow" });
      if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
      const problems = await compiled.ready;
      if (problems.length) throw new Error(JSON.stringify(problems));
      return compiled;
    };
    const pixel = 2 * 200 * Math.tan(camera.fov / 2) / HEIGHT, results = [];
    for (const { slabs = 1, around = 0, behind, ...drawn } of cases) {
      scene.clearColor = new Color4(around, around, around, 1);
      const materials = [await surface(drawn), ...(behind === undefined ? [] : [await surface({ node: ["math.multiply", { a: [behind], b: [1] }], to: "baseColor" })])];
      const planes = Array.from({ length: slabs + materials.length - 1 }, (_, index) => {
        const plane = MeshBuilder.CreatePlane(`slab${index}`, { width: 30 * pixel, height: 40 * pixel }, scene);
        plane.position.z = index * 0.1;
        plane.material = materials[index < slabs ? 0 : 1]!.material;
        return plane;
      });
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 2;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`${drawn.node[0]} did not draw: ${result.reason}`);
        if (settled < 2) await new Promise<void>((resolve) => setTimeout(resolve, 4));
      }
      const pixels = await engine.readPixels(0, HEIGHT / 2, WIDTH, 1), row = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      const at = (x: number) => Array.from(row.subarray((WIDTH / 2 + x) * 4, (WIDTH / 2 + x) * 4 + 3));
      results.push({ slab: at(0), glow: at(15 + 6), beyond: at(15 + 40) });
      for (const plane of planes) plane.dispose();
      for (const material of materials) material.dispose();
    }
    return results;
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * What Bloom's highlight extract takes from each color, at a Threshold of 1, read as 32-bit floats: the one alone, then the
 * one that fogs its source, under fog that lets all of it through.
 */
export async function runBloomExtractProof(colors: ReadonlyArray<readonly [number, number, number]>): Promise<number[][][]> {
  const engine = new Engine(document.createElement("canvas"), false);
  const scene = new Scene(engine), renderer = new EffectRenderer(engine);
  const row = (texels: ReadonlyArray<readonly number[]>) => RawTexture.CreateRGBATexture(new Float32Array(texels.flat()), texels.length, 1, scene, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE, Constants.TEXTURETYPE_FLOAT);
  try {
    const source = row(colors.map((color) => [...color, 1])), fog = row([[0, 0, 0, 1]]), results = [];
    for (const fragmentShader of ["extractHighlights", "hapticFoggedHighlights"]) {
      const target = new RenderTargetTexture("extract", { width: colors.length, height: 1 }, scene, { type: Constants.TEXTURETYPE_FLOAT, generateDepthBuffer: false, samplingMode: Constants.TEXTURE_NEAREST_SAMPLINGMODE });
      const extract = new EffectWrapper({ engine, name: "extract", useShaderStore: true, fragmentShader, uniforms: ["threshold", "exposure", "fogActive"], samplers: ["textureSampler", "fogSampler"] });
      extract.onApplyObservable.add(() => {
        extract.effect.setTexture("textureSampler", source);
        extract.effect.setTexture("fogSampler", fog);
        for (const name of ["threshold", "exposure", "fogActive"]) extract.effect.setFloat(name, 1);
      });
      await extract.effect.whenCompiledAsync();
      renderer.render(extract, target);
      const read = Array.from(await target.readPixels() as Float32Array);
      results.push(colors.map((_, index) => read.slice(index * 4, index * 4 + 3)));
    }
    return results;
  } finally {
    renderer.dispose();
    scene.dispose();
    engine.dispose();
  }
}
