/**
 * Test-build-only proof of the buffers a Post-Process Material reads from the scene's shared geometry pass: Scene Depth
 * or Scene Normal, shown as colour over a level ground that runs away from the camera under an empty sky.
 */
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan, MaterialLibrary } from "@haptic/render";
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
