import { LinesMesh } from "@babylonjs/core/Meshes/linesMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Ray } from "@babylonjs/core/Culling/ray";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { afterEach, describe, expect, it } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import {
  createColliderPickMesh,
  createColliderVisualMesh,
  isColliderVisualMesh,
  placeColliderVisual,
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

  it("places a visual at its collider's position, turned and scaled, under its parent", () => {
    const { scene } = createHandle();
    const parent = new Mesh("model", scene);
    parent.position.set(100, 0, 0);
    const visual = new Mesh("collider", scene);
    visual.parent = parent;
    // A quarter turn about Y, which takes +X to -Z.
    placeColliderVisual(visual, { position: [1, 2, 3], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 3, 4] });

    const world = visual.computeWorldMatrix(true);
    const at = (x: number, y: number, z: number) =>
      Vector3.TransformCoordinates(new Vector3(x, y, z), world).asArray().map((value) => Math.round(value * 1e4) / 1e4);
    expect(at(0, 0, 0)).toEqual([101, 2, 3]);
    expect(at(1, 0, 0)).toEqual([101, 2, 1]);
    expect(at(0, 1, 0)).toEqual([101, 5, 3]);
    expect(at(0, 0, 1)).toEqual([105, 2, 3]);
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

  it.each([
    // Off every dash: the middle of a face, and between the rings of a round shape.
    { shape: { kind: "box", halfExtents: { x: 50, y: 20, z: 30 } } as const, at: [10, 5], near: -30, beside: [51, 0] },
    { shape: { kind: "sphere", radius: 50 } as const, at: [20, 20], near: -Math.sqrt(1700), beside: [40, 40] },
    { shape: { kind: "capsule", radius: 50, halfHeight: 100 } as const, at: [20, 60], near: -Math.sqrt(2100), beside: [40, 145] },
    { shape: { kind: "cylinder", radius: 50, height: 100 } as const, at: [20, 20], near: -Math.sqrt(2100), beside: [0, 51] },
    { shape: { kind: "convex", points: [{ x: -50, y: 0, z: 0 }, { x: 50, y: 0, z: 0 }, { x: 0, y: 50, z: 0 }, { x: 0, y: 0, z: 50 }] } as const, at: [0, 20], near: 0, beside: [40, 40] },
    { shape: { kind: "mesh", positions: new Float32Array([-50, 0, 5, 50, 0, 5, 0, 50, 5]), indices: new Uint32Array([0, 1, 2]) } as const, at: [0, 20], near: 5, beside: [40, 40] },
  ])("picks a $shape.kind anywhere on its shape, without drawing or offering it to other picks", ({ shape, at, near, beside }) => {
    const { scene } = createHandle();
    const solid = createColliderPickMesh(scene, "solid", shape)!;
    expect(solid.isVisible).toBe(false);
    const ray = ([x, y]: readonly number[]) => new Ray(new Vector3(x!, y!, -500), new Vector3(0, 0, 1), 1000);
    const hit = scene.pickWithRay(ray(at), (mesh) => mesh === solid)!;
    expect(hit.hit).toBe(true);
    expect(Math.abs(hit.pickedPoint!.z - near)).toBeLessThan(1.5);
    expect(scene.pickWithRay(ray(beside), (mesh) => mesh === solid)!.hit).toBe(false);
    expect(scene.pickWithRay(ray(at))!.hit).toBe(false);
  });
});
