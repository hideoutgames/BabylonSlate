/**
 * Test-build-only proof of the world normal the unlit Material (Sprites, Tilemaps, 3D Text) writes in a geometry pass,
 * beside a lit Material's on the same quad, and of what each reader of it draws: a quad that stands in front of a wall,
 * drawn by the production scene view. `flipped` turns the unlit normal round, so a reader whose picture stays the same
 * does not go by its direction.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import type { NodeMaterialBuildState } from "@babylonjs/core/Materials/Node/nodeMaterialBuildState";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { createDefaultRenderTargetCaptureProperties, normalizeRenderEffectsSettings, normalizeRenderingQuality, normalizeShadowSettings } from "@haptic/core";
import { compileMaterialPlan, MaterialLibrary, RenderTargetCaptures, setSceneRenderSettings } from "@haptic/render";
import { setUnlitMaterial, UnlitSurfaceBlock } from "@haptic/render/editor-proofs";
import { allowSceneScreenShadows } from "@haptic/render/render-settings";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialDocument } from "@haptic/shader-graph";

const WIDTH = 240, HEIGHT = 160;
/**
 * `normal` shows Scene Normal as colour, `edges` draws orange where it changes from one pixel to the next (as the
 * Feature Test's Post-Process Material does), `occlusion` and `reflections` are the project effects.
 */
export type UnlitNormalReader = "normal" | "edges" | "occlusion" | "reflections";

function passMaterial(reader: "normal" | "edges"): MaterialDocument {
  const doc = createDefaultMaterialDocument("Reader", "postProcess");
  const output = doc.nodes.find((node) => node.type === "output.postProcess")!;
  const node = (id: string, type: string, defaults: Record<string, readonly number[]> = {}) =>
    ({ id, type, position: { x: 0, y: 0 }, properties: Object.fromEntries(Object.entries(defaults).map(([pin, value]) => [materialPinDefaultPropertyKey(pin), [...value]])) });
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    ({ id: `${sourceNodeId}-${targetNodeId}-${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  if (reader === "normal") {
    doc.nodes = [output, node("here", "input.sceneNormal"), node("half", "math.multiply", { b: [0.5] }), node("shown", "math.add", { b: [0.5] })];
    doc.edges = [wire("here", "normal", "half", "a"), wire("half", "out", "shown", "a"), wire("shown", "out", output.id, "color")];
    return doc;
  }
  doc.nodes = [
    output, node("color", "input.sceneColor"), node("uv", "input.screenUv"),
    { ...node("offset", "math.add"), properties: { [materialPinDefaultPropertyKey("b")]: [2 / WIDTH, 0], "pinType:b": "vec2" } },
    node("here", "input.sceneNormal"), node("beside", "input.sceneNormal"), node("step", "vector.distance"),
    node("edge", "math.smoothstep", { edgeA: [0.3], edgeB: [0.8] }), { ...node("orange", "const.vec3"), properties: { value: [1, 0.55, 0.12] } }, node("edged", "math.mix"),
  ];
  doc.edges = [
    wire("uv", "uv", "offset", "a"), wire("offset", "out", "beside", "uv"), wire("here", "normal", "step", "a"), wire("beside", "normal", "step", "b"),
    wire("step", "out", "edge", "value"), wire("color", "rgb", "edged", "a"), wire("orange", "out", "edged", "b"), wire("edge", "out", "edged", "alpha"),
    wire("edged", "out", output.id, "color"),
  ];
  return doc;
}

async function litMaterial(scene: Scene, name: string, color: readonly number[], mirror = false) {
  const doc = createDefaultMaterialDocument(name);
  doc.twoSided = true;
  doc.nodes.find((node) => node.id === "baseColor")!.properties.value = [...color];
  const output = doc.nodes.find((node) => node.id === "output")!.properties;
  output[materialPinDefaultPropertyKey("metallic")] = [mirror ? 1 : 0];
  output[materialPinDefaultPropertyKey("roughness")] = [mirror ? 0.05 : 0.9];
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  await compiled.ready;
  return compiled.material;
}
const unlit = (mesh: Mesh) => setUnlitMaterial(mesh, { textured: false, backFaceCulling: false, fog: false, role: "world" },
  { texture: null, color: [0.8, 0.8, 0.8], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: true });

/** Runs `body` on an Engine of its own, whose unlit programs write their normal turned round where `flipped`. */
async function withEngine<T>(width: number, height: number, flipped: boolean, body: (engine: Engine, scene: Scene, canvas: HTMLCanvasElement) => Promise<T>): Promise<T> {
  const block = UnlitSurfaceBlock.prototype as unknown as { _buildBlock(state: NodeMaterialBuildState): unknown };
  const build = block._buildBlock;
  if (flipped) block._buildBlock = function (state) {
    const result = build.call(this, state), before = state.compilationString;
    state.compilationString = before.replace("= normalize(cross(dFdy(", "= -normalize(cross(dFdy(");
    if (state.compilationString === before) throw new Error("The unlit surface no longer writes a derivative normal.");
    return result;
  };
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(width, height);
  const scene = new Scene(engine);
  try {
    return await body(engine, scene, canvas);
  } finally {
    block._buildBlock = build;
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/** The picture `reader` makes of an unlit or a lit quad, parallel to the wall behind it, over a floor. Bottom row first. */
export function runUnlitNormalReaderProof(reader: UnlitNormalReader, quadIs: "unlit" | "lit", flipped = false, behind = false) {
  return withEngine(WIDTH, HEIGHT, flipped, async (engine, scene, canvas) => {
    scene.clearColor = new Color4(0.3, 0.4, 0.5, 1);
    const view = new SceneRenderCoordinator(scene);
    try {
      const camera = new FreeCamera("camera", new Vector3(60, 90, -260), scene);
      camera.setTarget(new Vector3(0, 40, 0));
      camera.minZ = 5;
      camera.maxZ = 2000;
      scene.activeCamera = camera;
      allowSceneScreenShadows(scene, () => true);
      setSceneRenderSettings(scene, {
        effects: normalizeRenderEffectsSettings(reader === "occlusion" ? { ambientOcclusion: { enabled: true, radius: 40, strength: 2 } }
          : reader === "reflections" ? { reflections: { enabled: true, maxSteps: 64, thickness: 30 } } : {}),
        quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }),
        // With Screen-Space Shadows, occlusion reads the geometry pass's normals instead of the scene's own depth alone.
        shadows: normalizeShadowSettings({ cascades: 1, mapSize: 512, distance: 1000, screenShadows: reader === "occlusion" ? "high" : "off" }),
      });
      const sun = new DirectionalLight("sun", new Vector3(-0.3, -0.6, 1).normalize(), scene);
      sun.intensity = 2;
      const wall = MeshBuilder.CreatePlane("wall", { width: 400, height: 260 }, scene);
      wall.position.set(0, 60, 30);
      wall.material = await litMaterial(scene, "wall", [0.6, 0.6, 0.6]);
      const floor = MeshBuilder.CreateGround("floor", { width: 400, height: 400 }, scene);
      floor.material = await litMaterial(scene, "floor", [0.7, 0.7, 0.7], reader === "reflections");
      const quad = MeshBuilder.CreatePlane("quad", { size: 70 }, scene);
      quad.position.set(0, 36, 15);
      if (behind) quad.rotation.y = Math.PI;
      if (quadIs === "unlit") unlit(quad);
      else quad.material = await litMaterial(scene, "quad", [0.8, 0.8, 0.8]);
      const problems: string[] = [];
      const pass = reader === "normal" || reader === "edges" ? passMaterial(reader) : null;
      if (pass) view.attachPostProcess({
        scene, camera, library: new MaterialLibrary({ resolveTexture: () => null }),
        stack: [{ id: "reader", materialGuid: "reader", enabled: true, order: 0, parameters: {} }],
        documentFor: () => pass,
        onDiagnostic: (diagnostic) => { problems.push(JSON.stringify(diagnostic)); },
      });
      const deadline = performance.now() + 60_000;
      for (let presented = 0; presented < 6;) {
        engine.beginFrame();
        try {
          const drawn = view.render();
          presented = drawn.rendered && drawn.readyForPresentation && (!pass || view.postProcessPassCount() > 0) ? presented + 1 : 0;
        } finally { engine.endFrame(); }
        if (performance.now() > deadline) throw new Error(`${reader} never presented. ${problems.join(" ")}`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const read = await engine.readPixels(0, 0, WIDTH, HEIGHT);
      const at = (point: Vector3) => {
        const projected = Vector3.Project(point, wall.getWorldMatrix().clone().setTranslationFromFloats(0, 0, 0), scene.getTransformMatrix(), camera.viewport.toGlobal(WIDTH, HEIGHT));
        return (HEIGHT - 1 - Math.floor(projected.y)) * WIDTH + Math.floor(projected.x);
      };
      return {
        problems, width: WIDTH, height: HEIGHT, picture: canvas.toDataURL("image/png"),
        pixels: Array.from(new Uint8Array(read.buffer, read.byteOffset, read.byteLength)),
        /** Pixels in the middle of the quad and on the wall beside it. */
        onQuad: at(quad.position), onWall: at(new Vector3(-120, 60, 30)),
      };
    } finally { view.dispose(); }
  });
}

/** The middle pixel of a World Normal capture of a quad, by its Material and side: the normal, from -1 to 1. */
export function runUnlitNormalCaptureProof() {
  return withEngine(32, 32, false, async (engine, scene) => {
    const captures = new RenderTargetCaptures(scene);
    const main = new FreeCamera("main", new Vector3(5, 0, -5), scene);
    main.setTarget(Vector3.Zero());
    scene.activeCamera = main;
    const root = MeshBuilder.CreateBox("root", { size: 0.01 }, scene);
    root.isVisible = false;
    root.position.z = -4;
    const quad = MeshBuilder.CreatePlane("quad", { size: 4 }, scene);
    captures.registerActor("quad", () => quad);
    const lit = await litMaterial(scene, "quad", [0.8, 0.8, 0.8]);
    const results: { name: string; normal: number[] }[] = [];
    for (const kind of ["unlit", "lit"] as const) for (const behind of [false, true]) {
      quad.rotation.y = behind ? Math.PI + 0.3 : 0.3;
      if (kind === "unlit") unlit(quad);
      else quad.material = lit;
      const guid = `${kind}-${behind}`;
      captures.setAssets(new Map([[guid, { mode: "WorldNormal", width: 32, height: 32 }]]), new Map([["texture", { renderTargetGuid: guid }]]));
      captures.configure("capture", { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: guid, captureEveryFrame: false, nearClip: 1, farClip: 11 }, () => root);
      const texture = captures.acquireTexture("texture")!.resource;
      const deadline = performance.now() + 20_000;
      const drawn = () => captures.diagnostics().find((entry) => entry.renderTargetGuid === guid)?.draws ?? 0;
      while (drawn() < 2) {
        if (performance.now() > deadline) throw new Error(`${guid}: the capture did not draw`);
        captures.request("capture");
        engine.beginFrame();
        captures.render();
        engine.endFrame();
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const pixel = await texture.readPixels(0, 0, null, true, false, 16, 16, 1, 1) as Uint8Array | Float32Array;
      const scale = pixel instanceof Uint8Array ? 1 / 255 : 1;
      results.push({ name: `${kind}, ${behind ? "back" : "front"}`, normal: [0, 1, 2].map((channel) => pixel[channel]! * scale * 2 - 1) });
    }
    captures.dispose();
    return results;
  });
}
