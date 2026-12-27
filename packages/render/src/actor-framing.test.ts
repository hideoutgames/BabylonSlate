import { afterEach, describe, expect, it } from "vitest";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { createTestEngine } from "./test-support/test-engine";
import { DEFAULT_CAMERA_RADIUS } from "./editor-camera";
import { MAX_CAMERA_RADIUS, MIN_CAMERA_RADIUS } from "./editor-camera-state";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  ACTOR_FRAMING_RADIUS_PADDING,
  actorFramingRadius,
  actorFramingTarget,
  authoredActorFramingBounds,
  combinedFramingBounds,
} from "./actor-framing";

const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
  [];

function createHandle() {
  const handle = createTestEngine();
  handles.push(handle);
  return handle;
}

afterEach(() => {
  while (handles.length > 0) {
    const handle = handles.pop();
    handle?.scene.dispose();
    handle?.engine.dispose();
  }
});

describe("actorFramingTarget", () => {
  it("uses the visual AABB center, not only the root pivot", () => {
    const { scene } = createHandle();
    const root = MeshBuilder.CreateBox("root", { size: 2 }, scene);
    root.position.set(10, 0, 0);
    const child = MeshBuilder.CreateBox("child", { size: 2 }, scene);
    child.parent = root;
    child.position.set(8, 0, 0);
    root.computeWorldMatrix(true);
    child.computeWorldMatrix(true);

    const center = actorFramingTarget(root);
    expect(center.x).toBeGreaterThan(10);
    expect(center.x).toBeCloseTo(14, 1);
    expect(center.y).toBeCloseTo(0, 4);
    expect(center.z).toBeCloseTo(0, 4);
  });
});

describe("actorFramingRadius", () => {
  it("frames a small prop close instead of pulling back to the orbit default", () => {
    const { scene } = createHandle();
    const helper = MeshBuilder.CreatePlane("icon", { size: 50 }, scene);
    const radius = actorFramingRadius(helper, { minZ: 100 });
    expect(radius).toBeLessThan(DEFAULT_CAMERA_RADIUS / 2);
    expect(radius).toBeGreaterThan(100 * 2);
  });

  it("pulls back past a large mesh so the eye is outside the bounds", () => {
    const { scene } = createHandle();
    const box = MeshBuilder.CreateBox("huge", { size: 4000 }, scene);
    box.computeWorldMatrix(true);
    const bounds = box.getBoundingInfo().boundingBox;
    const diagonal = bounds.maximumWorld.subtract(bounds.minimumWorld).length();
    const radius = actorFramingRadius(box, { minZ: 100 });
    expect(radius).toBeGreaterThan(DEFAULT_CAMERA_RADIUS);
    expect(radius).toBeGreaterThanOrEqual(diagonal * ACTOR_FRAMING_RADIUS_PADDING);
    expect(radius).toBeLessThanOrEqual(MAX_CAMERA_RADIUS);
    expect(radius).toBeGreaterThanOrEqual(MIN_CAMERA_RADIUS);
  });

  it("stays above twice the near plane", () => {
    const { scene } = createHandle();
    const helper = MeshBuilder.CreatePlane("icon", { size: 50 }, scene);
    expect(actorFramingRadius(helper, { minZ: 800, defaultRadius: 50 })).toBe(1600);
  });
});

describe("combinedFramingBounds", () => {
  it("spans every box, so several actors frame together", () => {
    const box = (min: [number, number, number], max: [number, number, number]) => ({ min: Vector3.FromArray(min), max: Vector3.FromArray(max) });
    const all = combinedFramingBounds([box([0, 0, 0], [1, 9, 1]), box([-500, 2, 3], [-400, 4, 5]), box([10, -7, 0], [20, 0, 800])])!;
    expect([all.min.asArray(), all.max.asArray()]).toEqual([[-500, -7, 0], [20, 9, 800]]);
    expect(combinedFramingBounds([])).toBeNull();
  });
});

describe("authoredActorFramingBounds", () => {
  const navMesh = (properties: Record<string, unknown> = {}) => ({ components: [{ id: "nav", classId: "NavMeshComponent", properties }] });
  const box = (min: [number, number, number], max: [number, number, number]) => ({ min: Vector3.FromArray(min), max: Vector3.FromArray(max) });
  const plain = (bounds: ReturnType<typeof box> | null) => bounds && { min: bounds.min.asArray(), max: bounds.max.asArray() };

  it("frames a NavMesh by its Bake Bounds when they are on, whatever it baked", () => {
    const bounds = authoredActorFramingBounds(
      navMesh({ bakeBoundsEnabled: true, bakeBoundsMin: { x: 500, y: 100, z: -800 }, bakeBoundsMax: { x: -500, y: -100, z: 800 } }),
      { bakedSurface: () => box([0, 0, 0], [1, 1, 1]) },
    );
    // Corners in either order make the same box.
    expect(plain(bounds)).toEqual({ min: [-500, -100, -800], max: [500, 100, 800] });
    // The 2D plane's bounds have no depth, whatever Z is stored.
    expect(plain(authoredActorFramingBounds(
      navMesh({ plane: "xy", bakeBoundsEnabled: true, bakeBoundsMin: { x: 500, y: 100, z: -800 }, bakeBoundsMax: { x: -500, y: -100, z: 800 } }),
    ))).toEqual({ min: [-500, -100, 0], max: [500, 100, 0] });
  });

  it("frames a NavMesh without Bake Bounds by the surface it baked, else by the geometry it bakes from", () => {
    const surface = box([-900, 0, -900], [900, 10, 900]), geometry = box([-2000, -50, -2000], [2000, 400, 2000]);
    expect(plain(authoredActorFramingBounds(navMesh(), { bakedSurface: () => surface, navigationGeometry: () => geometry })))
      .toEqual(plain(surface));
    expect(plain(authoredActorFramingBounds(navMesh(), { bakedSurface: () => null, navigationGeometry: () => geometry })))
      .toEqual(plain(geometry));
    expect(authoredActorFramingBounds(navMesh(), {})).toBeNull();
  });

  it("leaves every other actor to what it draws", () => {
    expect(authoredActorFramingBounds({ components: [{ id: "fog", classId: "FogVolumeComponent", properties: {} }] },
      { bakedSurface: () => box([0, 0, 0], [1, 1, 1]) })).toBeNull();
    expect(authoredActorFramingBounds(undefined)).toBeNull();
  });

  it("aims at and pulls back to the authored volume instead of the actor's icon", () => {
    const { scene } = createHandle();
    const icon = MeshBuilder.CreatePlane("icon", { size: 40 }, scene);
    const bounds = box([-5000, -1000, -5000], [5000, 1000, 5000]);
    expect(actorFramingTarget(icon, bounds).asArray()).toEqual([0, 0, 0]);
    const diagonal = Vector3.Distance(bounds.min, bounds.max);
    expect(actorFramingRadius(icon, { minZ: 10, bounds })).toBeCloseTo(Math.min(MAX_CAMERA_RADIUS, diagonal * ACTOR_FRAMING_RADIUS_PADDING), 3);
    expect(actorFramingRadius(icon, { minZ: 10 })).toBeLessThan(1000);
  });
});
