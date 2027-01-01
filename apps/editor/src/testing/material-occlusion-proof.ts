/**
 * Test-build-only proof of a Material's Ambient Occlusion on the GPU: a pane that faces the camera, and a box on a floor,
 * under one kind of light at a time, drawn by the production scene view.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { HemisphericLight } from "@babylonjs/core/Lights/hemisphericLight";
import { PointLight } from "@babylonjs/core/Lights/pointLight";
import { RawCubeTexture } from "@babylonjs/core/Materials/Textures/rawCubeTexture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { CubeMapToSphericalPolynomialTools } from "@babylonjs/core/Misc/HighDynamicRange/cubemapToSphericalPolynomial";
import { normalizeCelShadingSettings, normalizeEnvironmentLightingSettings, normalizeRenderEffectsSettings, normalizeRenderingQuality, type RenderMode } from "@haptic/core";
import { applyAuthoredLightProperties, compileMaterialPlan, configureEditorRenderingGroups, setSceneRenderSettings } from "@haptic/render";
import "@haptic/render/babylon-registrations";
import { retainFilteredEnvironment } from "@haptic/render/editor-proofs";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";

const SIZE = 96;

export interface MaterialOcclusionCase {
  /** What lights the scene, alone; nothing with `none`. */
  light: "sun" | "point" | "fill" | "environment" | "none";
  mode?: RenderMode;
  /** Times the fill light's brightness, so that a color above 1 stays below white. */
  dim?: number;
  /** Typed inputs of Material Output. */
  inputs: Record<string, number[]>;
  /** A box on a floor in place of the pane, where the project's own Ambient Occlusion finds a crease when it is on. */
  crease?: "screen" | "plain";
}

/** Each case's picture, in linear light, bottom row first: the middle pixel of a pane, or every pixel of a crease. */
export async function runMaterialOcclusionProof(cases: readonly MaterialOcclusionCase[]): Promise<number[][]> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  try {
    const found: number[][] = [];
    for (const { light, mode = "pbr", inputs, crease, dim = 1 } of cases) {
      const scene = new Scene(engine), view = new SceneRenderCoordinator(scene), releases: (() => void)[] = [];
      try {
        configureEditorRenderingGroups(scene);
        scene.clearColor = new Color4(0, 0, 0, 1);
        const camera = new FreeCamera("camera", crease ? new Vector3(150, 130, -220) : new Vector3(0, 0, -300), scene);
        camera.setTarget(crease ? new Vector3(0, 20, 0) : Vector3.Zero());
        camera.minZ = 5;
        camera.maxZ = 2000;
        if (!crease) {
          // Parallel rays: the view is head-on at every pixel.
          camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
          camera.orthoLeft = camera.orthoBottom = -50;
          camera.orthoRight = camera.orthoTop = 50;
        }
        scene.activeCamera = camera;
        setSceneRenderSettings(scene, {
          mode, cel: normalizeCelShadingSettings({ outlinesEnabled: false }),
          effects: normalizeRenderEffectsSettings(crease === "screen" ? { ambientOcclusion: { enabled: true, radius: 60, strength: 2 } } : {}),
          quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }),
          environmentLighting: normalizeEnvironmentLightingSettings({ celStrength: 1 }),
        });
        if (light === "environment") {
          const grey = new Uint8Array(16 * 16 * 4).fill(160);
          const source = new RawCubeTexture(scene, Array.from({ length: 6 }, () => grey), 16, Constants.TEXTUREFORMAT_RGBA, Constants.TEXTURETYPE_UNSIGNED_BYTE, false, true);
          const filtered = retainFilteredEnvironment(engine, source);
          if (!filtered) throw new Error("This device cannot prefilter an environment cube.");
          releases.push(() => filtered.release());
          await filtered.ready;
          filtered.cube.sphericalPolynomial = await CubeMapToSphericalPolynomialTools.ConvertCubeMapTextureToSphericalPolynomial(source);
          scene.environmentTexture = filtered.cube;
          scene.iblIntensity = 1;
        } else if (light !== "none") {
          const made = light === "sun" ? new DirectionalLight("sun", new Vector3(-0.3, -0.5, 1).normalize(), scene)
            : light === "point" ? new PointLight("lamp", new Vector3(40, 60, -120), scene) : new HemisphericLight("fill", Vector3.Up(), scene);
          applyAuthoredLightProperties(made, { color: [1, 1, 1], intensity: light === "fill" ? 0.8 * dim : light === "sun" ? 2 : 3, castShadows: false, range: 2000, groundColor: [0.5, 0.5, 0.5] });
        }
        const doc = createDefaultMaterialDocument("surface"), output = doc.nodes.find((node) => node.id === "output")!.properties;
        doc.edges = [];
        for (const [pin, value] of Object.entries(inputs)) output[materialPinDefaultPropertyKey(pin)] = value;
        const lowered = lowerMaterialDocument(doc);
        if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
        const compiled = compileMaterialPlan(lowered.plan, { scene, name: "surface" });
        if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
        await compiled.ready;
        if (crease) {
          MeshBuilder.CreateGround("floor", { width: 800, height: 800 }, scene).material = compiled.material;
          const box = MeshBuilder.CreateBox("box", { size: 80 }, scene);
          box.position.y = 40;
          box.material = compiled.material;
        } else MeshBuilder.CreatePlane("pane", { size: 400 }, scene).material = compiled.material;
        const deadline = performance.now() + 60_000;
        for (let presented = 0; presented < 4;) {
          engine.beginFrame();
          try {
            const drawn = view.render();
            presented = drawn.rendered && drawn.readyForPresentation ? presented + 1 : 0;
          } finally { engine.endFrame(); }
          if (performance.now() > deadline) throw new Error(`The view never presented under ${light}.`);
          await new Promise<void>((resolve) => setTimeout(resolve, 8));
        }
        const read = await engine.readPixels(0, 0, SIZE, SIZE), shown = new Uint8Array(read.buffer, read.byteOffset, read.byteLength);
        const linear = (value: number) => { const display = value / 255; return !engine.useExactSrgbConversions ? display ** 2.2 : display <= 0.04045 ? display / 12.92 : ((display + 0.055) / 1.055) ** 2.4; };
        const middle = (SIZE / 2 * SIZE + SIZE / 2) * 4;
        found.push(Array.from(crease ? shown : shown.subarray(middle, middle + 4)).flatMap((value, index) => index % 4 === 3 ? [] : [linear(value)]));
      } finally {
        view.dispose();
        for (const release of releases) release();
        scene.dispose();
      }
    }
    return found;
  } finally {
    engine.dispose();
    canvas.remove();
  }
}
