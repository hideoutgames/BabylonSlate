import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import "@babylonjs/core/Meshes/instancedMesh";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan } from "@haptic/render";
import "@haptic/render/babylon-registrations";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";

const SIZE = 128;

/** A view of one plane, whose Material's programs an Engine of its own compiles. */
async function openPlane() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 1);
  const view = new SceneRenderCoordinator(scene);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = camera.orthoBottom = -64;
  camera.orthoRight = camera.orthoTop = 64;
  scene.activeCamera = camera;
  const doc = createDefaultMaterialDocument("surface");
  doc.shadingModel = "unlit";
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error("lower");
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "surface" });
  if (!compiled.ok) throw new Error("compile");
  await compiled.ready;
  const plane = MeshBuilder.CreatePlane("plane", { width: 60, height: 16 }, scene);
  plane.rotation.z = 0.5;
  plane.material = compiled.material;
  /** The copies of the last draw: 0 is a plain one, any other an instanced one. */
  let copies = 0;
  const original = engine.drawElementsType.bind(engine);
  engine.drawElementsType = (fill, start, count, instances) => {
    copies = instances ?? 0;
    original(fill, start, count, instances);
  };
  const frame = async () => {
    engine.beginFrame();
    const { rendered } = view.render();
    engine.endFrame();
    await new Promise<void>((resolve) => setTimeout(resolve, 8));
    return rendered;
  };
  const picture = async () => {
    const pixels = new Uint8Array((await engine.readPixels(0, 0, SIZE, SIZE)).buffer);
    return Array.from({ length: SIZE * SIZE }, (_, at) => pixels[at * 4 + 1]! > 20);
  };
  const settle = async () => {
    const deadline = performance.now() + 60_000;
    for (let ready = 0; ready < 3;) {
      ready = await frame() && view.isReady() ? ready + 1 : 0;
      if (performance.now() > deadline) throw new Error("The view did not settle");
    }
    return picture();
  };
  return {
    plane, frame, picture, settle,
    copies: () => copies,
    programs: () => Object.keys((engine as unknown as { _compiledEffects: object })._compiledEffects).length,
    dispose() {
      view.dispose();
      scene.dispose();
      engine.dispose();
      canvas.remove();
    },
  };
}

/**
 * What a plane that has an instance shows once the instance is disposed, hidden or disabled: how many pixels differ from
 * a plane that never had one, in each of the frames that follow, how many copies its last draw made (0 is a plain draw)
 * and how many programs compiled since. The plane shows beside its instance, or is hidden until the instance goes. It
 * drew before it had an instance where `plainFirst`, so that its plain program exists.
 */
export async function runDisposedInstanceProof(ending: "dispose" | "hide" | "disable", shown: boolean, plainFirst: boolean) {
  const alone = await openPlane();
  let reference: boolean[];
  try { reference = await alone.settle(); } finally { alone.dispose(); }
  const { plane, frame, picture, settle, copies, programs, dispose } = await openPlane();
  try {
    const apart = (seen: boolean[]) => seen.filter((value, at) => value !== reference[at]).length;
    if (plainFirst) await settle();
    const instance = plane.createInstance("instance");
    // Turned under the plane, so that it stands elsewhere with its parent, and without it too.
    instance.parent = plane;
    instance.position.set(0, 20, 0);
    instance.rotation.set(0, 0, 1);
    plane.isVisible = shown;
    const during = apart(await settle()), compiled = programs();
    if (ending === "dispose") instance.dispose();
    else if (ending === "hide") instance.isVisible = false;
    else instance.setEnabled(false);
    plane.isVisible = true;
    const after: number[] = [];
    for (let count = 0; count < 4; count++) {
      await frame();
      after.push(apart(await picture()));
    }
    after.push(apart(await settle()));
    return { covered: reference.filter(Boolean).length, during, after, copies: copies(), compiled: programs() - compiled };
  } finally { dispose(); }
}
