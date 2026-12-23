import { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { afterEach, describe, expect, it } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import {
  createColliderVisualMesh,
  isColliderVisualMesh,
} from "./collider-visual";
import { RENDERING_GROUP } from "./sorting";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";

/** World-space dash centers of a visual at the origin; every dash is a 24-vertex box. */
function dashCenters(mesh: Mesh): Vector3[] {
  const centers: Vector3[] = [];
  for (const child of mesh.getChildMeshes()) {
    const world = child.computeWorldMatrix(true);
    const positions = child.getVerticesData(VertexBuffer.PositionKind) ?? [];
    for (let start = 0; start < positions.length; start += 24 * 3) {
      const center = Vector3.Zero();
      for (let i = start; i < start + 24 * 3; i += 3) {
        center.addInPlaceFromFloats(positions[i]!, positions[i + 1]!, positions[i + 2]!);
      }
      centers.push(Vector3.TransformCoordinates(center.scaleInPlace(1 / 24), world));
    }
  }
  return centers;
}

describe("collider visual", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  function createHandle() {
    const handle = createTestEngine();
    handles.push(handle);
    return handle;
  }

  it("builds world-space dashed box segments with depth, not a line overlay", () => {
    const { scene } = createHandle();
    const mesh = createColliderVisualMesh(scene, "col", {
      kind: "box",
      halfExtents: { x: 50, y: 50, z: 50 },
    });
    expect(isColliderVisualMesh(mesh)).toBe(true);
    expect(mesh).not.toBeInstanceOf(LinesMesh);
    expect(mesh.isPickable).toBe(false);
    expect(mesh.renderingGroupId).toBe(RENDERING_GROUP.world);
    const dashes = mesh.getChildMeshes().filter((child): child is Mesh => child instanceof Mesh);
    expect(dashCenters(mesh).length).toBeGreaterThan(8);
    expect(dashes.some((child) => child instanceof LinesMesh)).toBe(false);
    const material = dashes[0]!.material!;
    expect(isUnlitMaterial(material)).toBe(true);
    expect(material.disableDepthWrite).toBe(false);
    // Editor helpers draw without fog.
    expect(material.fogEnabled).toBe(false);
    expect(unlitBinding(dashes[0]!).alpha).toBe(1);
  });

  it("builds dashed rings for a sphere", () => {
    const { scene } = createHandle();
    const mesh = createColliderVisualMesh(scene, "sphere", {
      kind: "sphere",
      radius: 50,
    });
    expect(dashCenters(mesh).length).toBeGreaterThan(8);
  });

  it.each([
    { kind: "sphere", radius: 5, rings: 3 },
    { kind: "circle", radius: 0.5, rings: 1 },
  ] as const)("draws the whole outline of a $kind whose edges are shorter than a dash is thick", ({ kind, radius, rings }) => {
    const { scene } = createHandle();
    const centers = dashCenters(createColliderVisualMesh(scene, "small", { kind, radius }));
    // 24 edges a ring, a dash on each.
    expect(centers).toHaveLength(rings * 24);
    for (const center of centers) expect(center.length()).toBeCloseTo(radius, 1);
  });

  it("draws both capsule hemispheres in the front and side planes", () => {
    const { scene } = createHandle();
    const mesh = createColliderVisualMesh(scene, "capsule", {
      kind: "capsule",
      radius: 50,
      halfHeight: 100,
    });
    const centers = dashCenters(mesh);
    for (const sign of [-1, 1]) {
      const cap = centers.filter((point) => point.y * sign > 110);
      expect(cap.some((point) => Math.abs(point.x) > 10 && Math.abs(point.z) < 1)).toBe(true);
      expect(cap.some((point) => Math.abs(point.z) > 10 && Math.abs(point.x) < 1)).toBe(true);
      expect(Math.max(...cap.map((point) => point.y * sign))).toBeGreaterThan(145);
    }
  });

  it("builds dashed cylinder edges instead of an AABB", () => {
    const { scene } = createHandle();
    const mesh = createColliderVisualMesh(scene, "cyl", {
      kind: "cylinder",
      radius: 50,
      height: 100,
    });
    expect(isColliderVisualMesh(mesh)).toBe(true);
    expect(dashCenters(mesh).length).toBeGreaterThan(8);
  });
});
