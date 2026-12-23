import { cookComplexCollisionMesh, cookGeneratedCollisionFromGltf, installAssetBytes, normalizeModelPayload } from "@haptic/assets";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { encodeTranslatedTetrahedronGlb } from "./glb-test-fixtures";
import { applyAssignMesh, createSnapshotSceneBinding, disposeSnapshotBinding } from "./snapshot-apply";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });

const IMPORT_SCALE = 100;
type Point = [number, number, number];

/** The distinct points in a stable order, rounded to whole world units. */
function pointSet(points: Point[]): string[] {
  return [...new Set(points.map((point) => point.map((value) => Math.round(value) + 0).join(",")))].sort();
}

function pointsOf(positions: ArrayLike<number>): Point[] {
  return Array.from({ length: positions.length / 3 }, (_, i) => [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!]);
}

/** Every vertex a Model draws in Play, in world space, through the glTF loader Play uses. */
async function drawnPoints(glb: Uint8Array): Promise<Point[]> {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const binding = createSnapshotSceneBinding();
  cleanups.push(() => { disposeSnapshotBinding(binding); scene.dispose(); engine.dispose(); });
  binding.modelSources = new Map([["ramp", installAssetBytes(glb)]]);
  binding.modelPayloads = new Map([["ramp", normalizeModelPayload({ importScale: IMPORT_SCALE })]]);
  applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "box", meshAssetGuid: "ramp" });
  await binding.slotAnimLoads!.get(1);
  const root = binding.meshes.get(1)!;
  return [root, ...root.getChildMeshes()].flatMap((mesh) => {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return [];
    const world = mesh.computeWorldMatrix(true);
    return pointsOf(positions).map((point) => Vector3.TransformCoordinates(Vector3.FromArray(point), world).asArray() as Point);
  });
}

describe("a Model's cooked collision and the Model Play draws", () => {
  // A tetrahedron with legs of 0.5 m, its corner 2 m along the file's +X: no mirror of it lies on itself.
  const glb = encodeTranslatedTetrahedronGlb([2, 0, 0]);
  const expected = ["-200,0,0", "-200,0,50", "-200,50,0", "-250,0,0"];

  it("lie on each other, for complex and generated collision", async () => {
    expect(pointSet(await drawnPoints(glb))).toEqual(expected);
    const complex = cookComplexCollisionMesh(glb, normalizeModelPayload({ importScale: IMPORT_SCALE }))!;
    expect(pointSet(pointsOf(complex.positions))).toEqual(expected);
    const generated = cookGeneratedCollisionFromGltf(glb, { importScale: IMPORT_SCALE });
    expect(pointSet(generated.points!.map(({ x, y, z }) => [x, y, z]))).toEqual(expected);
  });
});
