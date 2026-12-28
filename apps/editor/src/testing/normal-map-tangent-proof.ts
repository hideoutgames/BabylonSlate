/**
 * Test-build-only proof of the frame Normal Map bends in: a flat-coloured map on quads seen front-on through the
 * production scene view, with the node's Normal as the colour. Each quad's stored tangents are given on purpose, unlike
 * the ones its positions and UVs give, plain and through a mirrored scale, a hardware instance, a bone and a morph target.
 */
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTarget } from "@babylonjs/core/Morph/morphTarget";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const SIZE = 64;
/** The map's one colour: a bend toward +U and, less, toward the image's top. */
const PACKED = [0.8, 0.65, 0.85] as const;

type Tangent = readonly [number, number, number, number];
interface Shape {
  name: string;
  tangent: Tangent | null;
  scale?: [number, number, number];
  through?: "instance" | "bone" | "morph";
  /** The map's own UV, wired into the node: twice the mesh's. */
  tiled?: true;
  behind?: true;
}
const along = (degrees: number, handedness: number): Tangent => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180), 0, handedness];
/** Babylon's quad faces its -Z with U along X and V, which grows away from the image's top, along Y. */
const OWN: Tangent = [1, 0, 0, 1];
const SHAPES: readonly Shape[] = [
  { name: "no tangents", tangent: null },
  { name: "tangents as the UVs give", tangent: OWN },
  { name: "turned in the surface", tangent: along(40, 1) },
  { name: "other handedness", tangent: along(40, -1) },
  { name: "turned, back face", tangent: along(40, 1), behind: true },
  { name: "no tangents, back face", tangent: null, behind: true },
  { name: "tangents as the UVs give, back face", tangent: OWN, behind: true },
  { name: "turned, scale -1", tangent: along(40, 1), scale: [-1, 1, 1] },
  { name: "no tangents, scale -1", tangent: null, scale: [-1, 1, 1] },
  { name: "tangents as the UVs give, scale -1", tangent: OWN, scale: [-1, 1, 1] },
  { name: "turned, instance", tangent: along(40, 1), through: "instance" },
  { name: "turned, bone", tangent: along(40, 1), through: "bone" },
  { name: "turned, morph target", tangent: OWN, through: "morph" },
  { name: "turned, a map with its own UV", tangent: along(40, 1), tiled: true },
];
/** The turn a bone and a morph target add, about the quad's facing. */
const POSE = 25 * Math.PI / 180;

function material(scene: Scene, tiled: boolean) {
  const doc = createDefaultMaterialDocument("Normal");
  doc.shadingModel = "unlit";
  doc.twoSided = true;
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  const node = (id: string, type: string, defaults: Record<string, readonly number[]> = {}) =>
    doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties: Object.fromEntries(Object.entries(defaults).map(([pin, value]) => [materialPinDefaultPropertyKey(pin), [...value]])) });
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    doc.edges.push({ id: `${sourceNodeId}-${targetNodeId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  node("bump", "shading.normalMap", { packed: PACKED });
  node("half", "math.multiply", { b: [0.5] });
  node("shown", "math.add", { b: [0.5] });
  wire("bump", "normal", "half", "a");
  wire("half", "out", "shown", "a");
  wire("shown", "out", "output", "baseColor");
  if (tiled) {
    node("uv", "input.uv");
    node("tile", "math.multiply", { b: [2] });
    wire("uv", "uv", "tile", "a");
    wire("tile", "out", "bump", "uv");
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: tiled ? "tiled" : "normal" });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled;
}

export async function runNormalMapTangentProof() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  const view = new SceneRenderCoordinator(scene);
  try {
    const plain = material(scene, false), tiled = material(scene, true);
    await Promise.all([plain.ready, tiled.ready]);
    const camera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -50;
    camera.orthoRight = camera.orthoTop = 50;
    scene.activeCamera = camera;
    const results: { name: string; shown: number[]; stored: number[] | null; derived: number[] }[] = [];
    for (const shape of SHAPES) {
      const mesh: Mesh = MeshBuilder.CreatePlane("plane", { size: 90, updatable: true }, scene);
      const count = mesh.getTotalVertices();
      const every = <T>(value: readonly T[]) => Array.from({ length: count }, () => value).flat();
      const setTangents = (tangent: Tangent) => mesh.setVerticesData(VertexBuffer.TangentKind, every(tangent));
      if (shape.tangent) setTangents(shape.tangent);
      if (shape.scale) mesh.scaling.fromArray(shape.scale);
      // Turned, so no axis of the mesh is one of the world's.
      mesh.rotation.set(0.35, shape.behind ? Math.PI + 0.3 : 0.3, 0.5);
      mesh.material = (shape.tiled ? tiled : plain).material;
      let drawn: AbstractMesh = mesh;
      let pose = Matrix.Identity();
      let tangent = shape.tangent;
      let skeleton: Skeleton | undefined;
      if (shape.through === "instance") {
        drawn = mesh.createInstance("instance");
        drawn.rotation.set(-0.2, 0.4, 1.1);
        mesh.isVisible = false;
      } else if (shape.through === "bone") {
        skeleton = new Skeleton("skeleton", "skeleton", scene);
        pose = Matrix.RotationZ(POSE);
        new Bone("bone", skeleton, null, Matrix.Identity()).setRotationMatrix(pose);
        mesh.skeleton = skeleton;
        mesh.numBoneInfluencers = 1;
        mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, every([0, 0, 0, 0]));
        mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, every([1, 0, 0, 0]));
      } else if (shape.through === "morph") {
        const target = new MorphTarget("turned", 1, scene);
        target.setPositions(mesh.getVerticesData(VertexBuffer.PositionKind));
        target.setNormals(mesh.getVerticesData(VertexBuffer.NormalKind));
        target.setTangents(every(along(40, 1).slice(0, 3)));
        mesh.morphTargetManager = new MorphTargetManager(scene);
        mesh.morphTargetManager.addTarget(target);
        tangent = along(40, 1);
      }
      const world = pose.multiply(drawn.computeWorldMatrix(true));
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 2;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`${shape.name} did not draw`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const pixel = new Uint8Array((await engine.readPixels(SIZE / 2, SIZE / 2, 1, 1)).buffer);
      const shown = Array.from(pixel.slice(0, 3), (byte) => {
        const encoded = byte / 255;
        return ((encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4) - 0.5) * 2;
      });
      /** The map's normal along `[x, y, z, handedness]`, in the mesh, then carried to the world as a surface is. */
      const bent = ([x, y, z, handedness]: Tangent) => {
        const normal = new Vector3(0, 0, -1), t = new Vector3(x, y, z), b = Vector3.Cross(normal, t).scale(handedness);
        const [r, g, up] = PACKED.map((value) => value * 2 - 1) as [number, number, number];
        // The matrices here only turn and mirror, so a normal goes along with them.
        return Vector3.TransformNormal(t.scale(r).add(b.scale(g)).add(normal.scale(up)), world).normalize().asArray();
      };
      results.push({ name: shape.name, shown, stored: tangent && bent(tangent), derived: bent(OWN) });
      drawn.dispose();
      mesh.dispose();
      skeleton?.dispose();
    }
    plain.dispose();
    tiled.dispose();
    return results;
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
