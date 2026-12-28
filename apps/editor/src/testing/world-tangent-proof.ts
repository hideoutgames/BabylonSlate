/**
 * Test-build-only proof of World Tangent on meshes without tangents: each shape drawn front-on through the production
 * scene view with World Tangent as its colour, once without tangents and once with the ones its positions and UVs give.
 */
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { compileMaterialPlan } from "@haptic/render";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const SIZE = 64;
/** Pixels read, right and up from the middle: all on every shape. */
const SPOTS = [[0, 0], [12, 0], [-12, 5], [5, 13], [-6, -12]] as const;

type Uvs = (u: number, v: number) => [number, number];
interface Shape { name: string; kind: "plane" | "sphere"; uvs?: Uvs; scale?: [number, number, number]; behind?: boolean }
const SHAPES: readonly Shape[] = [
  { name: "front face", kind: "plane" },
  { name: "back face", kind: "plane", behind: true },
  { name: "mirrored U", kind: "plane", uvs: (u, v) => [1 - u, v] },
  { name: "mirrored U, back face", kind: "plane", uvs: (u, v) => [1 - u, v], behind: true },
  { name: "scale -1", kind: "plane", scale: [-1, 1, 1] },
  { name: "scale -1, back face", kind: "plane", scale: [-1, 1, 1], behind: true },
  { name: "slanted UVs", kind: "plane", uvs: (u, v) => [u + 0.6 * v, v] },
  { name: "uneven scale", kind: "plane", scale: [1.6, 1, 1] },
  { name: "sphere", kind: "sphere" },
  { name: "sphere at scale -1", kind: "sphere", scale: [-1, 1, 1] },
];

/** Each vertex's tangent: the change of position by U over its triangles, square to its normal. */
function tangentsOf(mesh: Mesh): number[] {
  const [positions, normals, uvs] = [VertexBuffer.PositionKind, VertexBuffer.NormalKind, VertexBuffer.UVKind].map((kind) => mesh.getVerticesData(kind)!) as [number[], number[], number[]];
  const sums = Array.from({ length: positions.length / 3 }, () => Vector3.Zero());
  const indices = mesh.getIndices()!;
  for (let at = 0; at < indices.length; at += 3) {
    const [a, b, c] = [indices[at]!, indices[at + 1]!, indices[at + 2]!];
    const [p, q, r] = [a, b, c].map((index) => Vector3.FromArray(positions, index * 3)) as [Vector3, Vector3, Vector3];
    const uv = (index: number, axis: number) => uvs[index * 2 + axis]! - uvs[a * 2 + axis]!;
    const area = uv(b, 0) * uv(c, 1) - uv(c, 0) * uv(b, 1);
    if (Math.abs(area) < 1e-12) continue;
    const along = q.subtract(p).scale(uv(c, 1)).subtract(r.subtract(p).scale(uv(b, 1))).scale(1 / area);
    for (const index of [a, b, c]) sums[index]!.addInPlace(along);
  }
  return sums.flatMap((sum, index) => {
    const normal = Vector3.FromArray(normals, index * 3);
    const tangent = sum.subtract(normal.scale(Vector3.Dot(normal, sum))).normalize();
    return [tangent.x, tangent.y, tangent.z, 1];
  });
}

export async function runWorldTangentProof() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  const view = new SceneRenderCoordinator(scene);
  try {
    const doc = createDefaultMaterialDocument("Tangent");
    doc.shadingModel = "unlit";
    doc.twoSided = true;
    doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
    const node = (id: string, type: string, b?: number) =>
      doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties: b === undefined ? {} : { [materialPinDefaultPropertyKey("b")]: [b] } });
    const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
      doc.edges.push({ id: `${sourceNodeId}-${targetNodeId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
    node("tangent", "input.worldTangent");
    node("half", "math.multiply", 0.5);
    node("shown", "math.add", 0.5);
    wire("tangent", "tangent", "half", "a");
    wire("half", "out", "shown", "a");
    wire("shown", "out", "output", "baseColor");
    const lowered = lowerMaterialDocument(doc);
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "tangent" });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    await compiled.ready;
    const camera = new FreeCamera("camera", Vector3.Zero(), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -50;
    camera.orthoRight = camera.orthoTop = 50;
    scene.activeCamera = camera;

    const draw = async (shape: Shape, supplied: boolean) => {
      const mesh = shape.kind === "plane"
        ? MeshBuilder.CreatePlane("plane", { size: 90, updatable: true }, scene)
        : MeshBuilder.CreateSphere("sphere", { diameter: 90, segments: 32, updatable: true }, scene);
      const uvs = mesh.getVerticesData(VertexBuffer.UVKind)!;
      if (shape.uvs) mesh.setVerticesData(VertexBuffer.UVKind, Array.from({ length: uvs.length / 2 }, (_, index) => shape.uvs!(uvs[index * 2]!, uvs[index * 2 + 1]!)).flat());
      const tangents = tangentsOf(mesh);
      if (supplied) mesh.setVerticesData(VertexBuffer.TangentKind, tangents);
      if (shape.scale) mesh.scaling.fromArray(shape.scale);
      // Turned, so no axis of the mesh is one of the world's.
      mesh.rotation.set(0.35, shape.behind ? Math.PI + 0.3 : 0.3, 0.5);
      mesh.material = compiled.material;
      mesh.computeWorldMatrix(true);
      camera.position.set(0, 0, -300);
      camera.setTarget(Vector3.Zero());
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 2;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`${shape.name} did not draw`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
      const pixels = await engine.readPixels(0, 0, SIZE, SIZE);
      const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      const shown = SPOTS.map(([right, up]) => {
        const at = ((SIZE / 2 + up) * SIZE + SIZE / 2 + right) * 4;
        return Array.from(bytes.subarray(at, at + 3), (byte) => {
          const encoded = byte / 255;
          return ((encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4) - 0.5) * 2;
        });
      });
      const towardU = Vector3.TransformNormal(Vector3.FromArray(tangents), mesh.getWorldMatrix()).normalize().asArray();
      mesh.dispose();
      return { shown, towardU };
    };
    const results = [];
    for (const shape of SHAPES) {
      const derived = await draw(shape, false), supplied = await draw(shape, true);
      results.push({ name: shape.name, flat: shape.kind === "plane", towardU: derived.towardU, derived: derived.shown, supplied: supplied.shown });
    }
    compiled.dispose();
    return results;
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}
