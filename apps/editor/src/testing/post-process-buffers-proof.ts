/**
 * Test-build-only proof of the buffers a Post-Process Material reads from the scene's shared geometry pass: Scene Depth
 * or Scene Normal, shown as colour over a level ground that runs away from the camera under an empty sky. And of the
 * picture of its Texture Parameter, given at run time as an image, as colors the shader decodes, and back.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { packRawRgbaTexture } from "@haptic/assets";
import { acquireMaterialTexture, compileMaterialPlan, MaterialLibrary, materialTextureSampling, resourceCacheForEngine } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey, type MaterialDocument } from "@haptic/shader-graph";

const SIZE = 128;
/** The camera's height over the ground, half its field of view and its far plane, in centimetres and radians. */
export const POST_PROCESS_BUFFERS_VIEW = { size: SIZE, height: 100, halfFov: 0.4, far: 2000 } as const;

/**
 * What the pass shows: Scene Depth's Distance over the far plane, its Depth, or half of Scene Normal plus a half, in the
 * world or as the camera, then rolled by 30 degrees, sees it (Vector Transform).
 */
export type PostProcessBuffersShown = "distance" | "depth" | "normal" | "viewNormal";

function passMaterial(shows: PostProcessBuffersShown): MaterialDocument {
  const doc = createDefaultMaterialDocument("Buffers", "postProcess");
  const output = doc.nodes.find((node) => node.type === "output.postProcess")!;
  const node = (id: string, type: string, properties: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, properties });
  const [scale, bias] = shows === "distance" ? [1 / POST_PROCESS_BUFFERS_VIEW.far, 0] : shows === "depth" ? [1, 0] : [0.5, 0.5];
  doc.nodes = [
    output,
    node("buffer", shows === "normal" || shows === "viewNormal" ? "input.sceneNormal" : "input.sceneDepth"),
    ...(shows === "viewNormal" ? [node("seen", "space.transformVector", { source: "world", destination: "view" })] : []),
    node("scaled", "math.multiply", { [materialPinDefaultPropertyKey("b")]: [scale] }),
    node("shown", "math.add", { [materialPinDefaultPropertyKey("b")]: [bias] }),
  ];
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    ({ id: `${sourceNodeId}-${targetNodeId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  doc.edges = [...(shows === "viewNormal" ? [wire("buffer", "normal", "seen", "value"), wire("seen", "out", "scaled", "a")] : [wire("buffer", shows, "scaled", "a")]), wire("scaled", "out", "shown", "a"), wire("shown", "out", output.id, "color")];
  return doc;
}

export async function runPostProcessBuffersProof(shows: PostProcessBuffersShown) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 1);
  const view = new SceneRenderCoordinator(scene);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, POST_PROCESS_BUFFERS_VIEW.height, 0), scene);
    camera.setTarget(new Vector3(0, POST_PROCESS_BUFFERS_VIEW.height, 100));
    if (shows === "viewNormal") camera.rotation.z = Math.PI / 6;
    camera.fov = POST_PROCESS_BUFFERS_VIEW.halfFov * 2;
    camera.minZ = 1;
    camera.maxZ = POST_PROCESS_BUFFERS_VIEW.far;
    scene.activeCamera = camera;
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument("ground"));
    if (!lowered.ok) throw new Error(lowered.diagnostics.map((entry) => entry.message).join("; "));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "ground" });
    if (!compiled.ok) throw new Error(compiled.diagnostics.map((entry) => entry.message).join("; "));
    await compiled.ready;
    const ground = MeshBuilder.CreateGround("ground", { width: 4000, height: 3000 }, scene);
    ground.material = compiled.material;

    const problems: string[] = [];
    const pass = passMaterial(shows);
    view.attachPostProcess({
      scene,
      camera,
      library: new MaterialLibrary({ resolveTexture: () => null }),
      stack: [{ id: "buffers", materialGuid: "buffers", enabled: true, order: 0, parameters: {} }],
      documentFor: () => pass,
      onDiagnostic: (diagnostic) => { problems.push(JSON.stringify(diagnostic)); },
    });
    const deadline = performance.now() + 60_000;
    for (let presented = 0; presented < 3;) {
      engine.beginFrame();
      try {
        const drawn = view.render();
        presented = drawn.rendered && drawn.readyForPresentation && view.postProcessPassCount() > 0 ? presented + 1 : 0;
      } finally { engine.endFrame(); }
      if (performance.now() > deadline) throw new Error(`The pass never presented. ${problems.join(" ")}`);
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
    }
    const read = await engine.readPixels(0, 0, SIZE, SIZE);
    /** Bottom row first. */
    return { problems, pixels: Array.from(new Uint8Array(read.buffer, read.byteOffset, read.byteLength)), glError: (engine._gl as WebGL2RenderingContext).getError() };
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * The red byte a pass shows of one grey, 128, set on its Texture Parameter in turn as an image (an sRGB upload) and as
 * a plain texture of colors, which answers as a Render Target Texture does: the shader decodes it. The view shows the
 * pass's light as it is, unencoded.
 */
export async function runPostProcessPictureProof() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  const view = new SceneRenderCoordinator(scene);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -100), scene);
    scene.activeCamera = camera;
    const texels = new Uint8Array(4 * 4 * 4).fill(128);
    const colors = RawTexture.CreateRGBATexture(texels, 4, 4, scene, false, false);
    const library = new MaterialLibrary({
      acquireTexture: (guid, _scene, read) => guid === "colors" ? { resource: colors, key: guid, release() {} }
        : acquireMaterialTexture(resourceCacheForEngine(engine), guid, engine, packRawRgbaTexture(4, 4, texels), materialTextureSampling(read)),
      textureIdentity: (guid) => guid,
    });
    const pass = createDefaultMaterialDocument("Picture", "postProcess");
    const output = pass.nodes.find((node) => node.type === "output.postProcess")!;
    pass.nodes = [
      output,
      { id: "picture", type: "param.texture", position: { x: 0, y: 0 }, properties: { name: "Picture" } },
      { id: "sample", type: "texture.sample", position: { x: 0, y: 0 }, properties: {} },
      { id: "uv", type: "input.screenUv", position: { x: 0, y: 0 }, properties: {} },
    ];
    pass.edges = [["picture", "out", "sample", "texture"], ["uv", "uv", "sample", "uv"], ["sample", "rgb", output.id, "color"]].map(([source, from, target, to]) =>
      ({ id: `${source}-${target}`, sourceNodeId: source!, sourcePinId: from!, targetNodeId: target!, targetPinId: to! }));
    const problems: string[] = [];
    const attached = view.attachPostProcess({
      scene, camera, library,
      stack: [{ id: "picture", materialGuid: "picture", enabled: true, order: 0, parameters: {} }],
      documentFor: () => pass,
      onDiagnostic: (diagnostic) => { problems.push(JSON.stringify(diagnostic)); },
    });
    const shown: number[] = [];
    for (const textureAssetGuid of ["image", "colors", "image"]) {
      attached.setParameter("picture", "Picture", { kind: "texture", textureAssetGuid });
      const deadline = performance.now() + 60_000;
      for (let presented = 0; presented < 3;) {
        engine.beginFrame();
        try {
          const drawn = view.render();
          presented = drawn.rendered && drawn.readyForPresentation && view.postProcessPassCount() > 0 ? presented + 1 : 0;
        } finally { engine.endFrame(); }
        if (performance.now() > deadline) throw new Error(`The pass never presented. ${problems.join(" ")}`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const read = await engine.readPixels(SIZE / 2, SIZE / 2, 1, 1);
      shown.push(new Uint8Array(read.buffer, read.byteOffset, read.byteLength)[0]!);
    }
    return { problems, shown };
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
