/**
 * Test-build-only proof of Scene Color in a Surface Material: panes stand between the camera and a small scene (a red box
 * and a blue sphere on a bed, under open sky), drawn through the Forward FrameGraph at a device's own quality level. A
 * clear pane shows what it reads and nothing else, so the picture with it is held to the picture without. `through` has a
 * Render Target Capture or a Portal draw that view instead, from inside the frame of a camera that sees none of it.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import {
  createDefaultRenderTargetCaptureProperties, createDefaultWaterDefinition, normalizeRenderEffectsSettings, normalizeWaterBody, parsePortalProperties, RENDER_QUALITY_PROFILES,
  type QualityLevel, type RenderTargetCaptureQuality,
} from "@haptic/core";
import {
  builtInWaterMaterial, compileMaterialPlan, configureEditorRenderingGroups, createWaterMesh, portalDiagnostics, RenderTargetCaptures, setSceneRenderSettings, setSceneWaterTime, updateSceneWater,
} from "@haptic/render";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { createPortalSurfaceMesh } from "@haptic/render/editor-proofs";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, type MaterialBlendMode } from "@haptic/shader-graph";

export interface SceneColorOptions {
  quality: QualityLevel;
  /** The pane that covers the picture: `clear` shows Scene Color as it is, `shifted` what is a tenth of the screen to the right, `plain` is a black one that does not read it. */
  pane?: "clear" | "shifted" | "plain";
  /** The pane's Blend Mode, Translucent by itself. */
  blendMode?: MaterialBlendMode;
  /** What draws the view in the camera's place. */
  through?: RenderTargetCaptureQuality | "portal";
  /** The pane covers the left alone. */
  narrow?: boolean;
  linear?: boolean;
  fog?: boolean;
  /** A sheet stands behind the pane: half see-through and green, or one that reads the scene itself, a tenth of the screen to the right. */
  sheet?: "green" | "reads";
  water?: boolean;
  /** Draws so many frames more, for the time a copy takes. */
  timed?: number;
  size?: readonly [width: number, height: number];
}

export async function runSceneColorProof(options: SceneColorOptions) {
  const [width, height] = options.size ?? [480, 300];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(width, height);
  const scene = new Scene(engine);
  try {
    configureEditorRenderingGroups(scene);
    scene.clearColor = new Color4(0.1, 0.3, 0.6, 1);
    const camera = new FreeCamera("camera", new Vector3(0, 250, -600), scene);
    camera.setTarget(new Vector3(0, 60, 0));
    camera.minZ = 10;
    camera.maxZ = 10_000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, {
      mode: "pbr", quality: RENDER_QUALITY_PROFILES[options.quality],
      effects: normalizeRenderEffectsSettings(options.linear ? { colorPipeline: { mode: "sceneLinear" }, toneMapping: "neutral", contrast: 1.2 } : {}),
    });
    if (options.fog) {
      scene.fogMode = Scene.FOGMODE_LINEAR;
      scene.fogStart = 100;
      scene.fogEnd = 1500;
      scene.fogColor = new Color3(0.8, 0.7, 0.5);
    }
    new DirectionalLight("sun", new Vector3(0.5, -0.7, 0.3).normalize(), scene).intensity = 3;
    const compile = async (name: string, color: number[], blendMode: MaterialBlendMode = "opaque", reads?: SceneColorOptions["pane"]) => {
      const doc = createDefaultMaterialDocument(name);
      doc.blendMode = blendMode;
      doc.nodes.find((node) => node.id === "baseColor")!.properties.value = color;
      const node = (id: string, type: string, properties: Record<string, unknown> = {}) => doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
      const wire = (from: string, pin: string, to: string, target: string) => doc.edges.push({ id: `${from}-${to}-${target}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: target });
      if (blendMode !== "opaque") doc.nodes.find((entry) => entry.id === "output")!.properties["default:opacity"] = [reads ? 1 : 0.5];
      if (reads) {
        doc.shadingModel = "unlit";
        doc.edges = [];
        doc.nodes.find((entry) => entry.id === "output")!.properties["default:baseColor"] = [0, 0, 0];
        if (reads !== "plain") {
          node("scene", "input.sceneColor");
          wire("scene", "rgb", "output", "emissive");
        }
        if (reads === "shifted") {
          node("uv", "input.screenUv");
          node("at", "math.add");
          node("by", "const.vec2", { value: [0.1, 0] });
          wire("uv", "uv", "at", "a");
          wire("by", "out", "at", "b");
          wire("at", "out", "scene", "uv");
        }
      }
      const lowered = lowerMaterialDocument(doc);
      if (!lowered.ok) throw new Error(`${name} did not lower: ${lowered.diagnostics.map((entry) => entry.message).join("; ")}`);
      const compiled = compileMaterialPlan(lowered.plan, { scene, name });
      if (!compiled.ok) throw new Error(`${name} did not compile: ${compiled.diagnostics.map((entry) => entry.message).join("; ")}`);
      const problems = await compiled.ready;
      if (problems.length) throw new Error(JSON.stringify(problems));
      return compiled.material;
    };
    const put = (mesh: Mesh, material: Mesh["material"], x: number, y: number, z: number) => { mesh.position.set(x, y, z); mesh.material = material; return mesh; };
    put(MeshBuilder.CreateGround("bed", { width: 1400, height: 900 }, scene), await compile("bed", [0.5, 0.45, 0.35]), 0, 0, 200);
    put(MeshBuilder.CreateBox("box", { size: 100 }, scene), await compile("box", [0.8, 0.1, 0.1]), -80, 50, 0);
    put(MeshBuilder.CreateSphere("sphere", { diameter: 90 }, scene), await compile("sphere", [0.1, 0.1, 0.9]), 90, 60, -60);
    if (options.sheet) put(MeshBuilder.CreatePlane("sheet", { size: 200 }, scene), await compile("sheet", [0, 1, 0], "translucent", options.sheet === "reads" ? "shifted" : undefined), 0, 100, -150);
    if (options.water) {
      const lake = createWaterMesh(scene, "lake", normalizeWaterBody({ width: 500, length: 500, depth: 100 }, "lake"), createDefaultWaterDefinition(), await builtInWaterMaterial(scene));
      lake.position.set(350, 30, 100);
      setSceneWaterTime(scene, 3);
    }
    if (options.pane) {
      const pane = put(MeshBuilder.CreatePlane("pane", { width: options.narrow ? 400 : 900, height: 700 }, scene), await compile("pane", [0, 0, 0], options.blendMode ?? "translucent", options.pane), options.narrow ? -350 : 0, 170, -350);
      pane.rotation.x = 0.3;
    }
    if (options.through) return await drawnThrough(scene, camera, options.through, [width, height]);

    const graph = new ForwardSceneFrameGraph(scene, {});
    const deadline = performance.now() + 120_000;
    const frames = async (wanted: number) => {
      for (let presented = 0; presented < wanted;) {
        scene.incrementRenderId();
        updateSceneWater(scene);
        await graph.prepare(camera);
        if (graph.readiness(camera).ready) {
          engine.beginFrame();
          try { if (graph.render(camera, false).rendered !== false) presented += 1; } finally { engine.endFrame(); }
        }
        if (performance.now() > deadline) throw new Error("The view never presented.");
        if (presented < wanted) await new Promise<void>((resolve) => setTimeout(resolve, 8));
      }
    };
    await frames(5);
    const gl = engine._gl as WebGL2RenderingContext;
    const read = await engine.readPixels(0, 0, width, height);
    const from = new Uint8Array(read.buffer, read.byteOffset, read.byteLength), pixels = new Uint8ClampedArray(width * height * 4);
    // Top row first.
    for (let row = 0; row < height; row += 1) pixels.set(from.subarray((height - 1 - row) * width * 4, (height - row) * width * 4), row * width * 4);
    let msPerFrame = 0;
    if (options.timed) {
      // Each frame ends with a read of one pixel, so the GPU has drawn it.
      const pixel = new Uint8Array(4), times: number[] = [];
      for (let round = 0; round < 9; round += 1) {
        const start = performance.now();
        for (let frame = 0; frame < options.timed; frame += 1) {
          scene.incrementRenderId();
          engine.beginFrame();
          graph.render(camera, false);
          engine.endFrame();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        }
        times.push((performance.now() - start) / options.timed);
      }
      msPerFrame = Math.min(...times);
    }
    const result = { width, height, pixels: options.timed ? [] : Array.from(pixels), glError: gl.getError(), copy: graph.waterSceneCopyDiagnostics(), msPerFrame, renderer: engine.getGlInfo().renderer };
    graph.dispose();
    await graph.whenReleased();
    return result;
  } finally {
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/** The picture of `camera` as a Render Target Capture or a Portal draws it, while the camera itself looks elsewhere. */
async function drawnThrough(scene: Scene, camera: FreeCamera, through: NonNullable<SceneColorOptions["through"]>, [width, height]: readonly [number, number]) {
  const engine = scene.getEngine() as Engine, view = new SceneRenderCoordinator(scene), captures = new RenderTargetCaptures(scene);
  try {
    if (through === "portal") {
      // Half a turn apart: the camera stands as far before the one as the picture's eye behind the other.
      const portal = (key: string, link: string | null, x: number, z: number) => {
        const surface = createPortalSurfaceMesh(scene, key, { key, link, properties: parsePortalProperties({ width: 900, height: 700 }) });
        surface.position.set(x, 170, z);
        return surface;
      };
      portal("near", "far", 20_000, 0);
      portal("far", null, 0, -450).rotationQuaternion = Quaternion.RotationAxis(Vector3.UpReadOnly, Math.PI);
      camera.position.set(20_000, 170, -150);
      camera.rotation.setAll(0);
    } else {
      const lens = new Mesh("lens", scene);
      lens.position.copyFrom(camera.position);
      lens.rotationQuaternion = Quaternion.FromEulerVector(camera.rotation);
      camera.rotation.y += Math.PI;
      captures.setAssets(new Map([["target", { mode: "SceneColor", width, height }]]), new Map([["texture", { renderTargetGuid: "target" }]]));
      captures.configure("lens", { ...createDefaultRenderTargetCaptureProperties(), renderTargetGuid: "target", quality: through, nearClip: camera.minZ, farClip: camera.maxZ }, () => lens);
    }
    const texture = through === "portal" ? null : captures.acquireTexture("texture")!.resource;
    const drawn = () => through === "portal" ? (portalDiagnostics(scene)?.draws ?? 0) >= 3 : captures.diagnostics().every((entry) => entry.published);
    const frame = () => {
      engine.beginFrame();
      try { return view.render(); } finally { engine.endFrame(); }
    };
    const deadline = performance.now() + 120_000;
    for (;;) {
      const result = frame();
      if (result.rendered && result.readyForPresentation && drawn()) break;
      if (performance.now() > deadline) throw new Error(`The ${through} view never drew: ${JSON.stringify(captures.diagnostics())}`);
      await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }
    // The pictures of a settled scene.
    frame();
    frame();
    const pixels = await (texture ? texture.readPixels(0, 0, null, true, false, 0, 0, width, height)! : engine.readPixels(0, 0, width, height));
    return {
      width, height, pixels: Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, width * height * 4)), glError: engine._gl.getError(), copy: null, msPerFrame: 0,
      renderer: engine.getGlInfo().renderer,
    };
  } finally {
    captures.dispose();
    view.dispose();
    const released = Promise.all([view.whenReleased(), captures.whenReleased()]);
    let settled = false;
    void released.finally(() => { settled = true; });
    while (!settled) {
      engine.beginFrame();
      engine.endFrame();
      await new Promise<void>((resolve) => setTimeout(resolve, 8));
    }
    await released;
  }
}
