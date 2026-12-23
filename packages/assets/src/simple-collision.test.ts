import { describe, expect, it } from "vitest";
import { buildBoxGlbFixture } from "./glb-geometry";
import { extractGltfPositions } from "./glb-geometry";
import { encodeGlbJsonBin, splitGlbJsonBin } from "./importers/glb-parse";
import {
  cookGeneratedCollisionFromGltf,
  createDefaultSimpleCollider,
  generateSimpleCollisionFromPoints,
  normalizeModelSimpleColliders,
  simpleColliderToPhysicsShape,
  uniqueSimpleColliderName,
} from "./simple-collision";

it("keeps authored collider transforms independent of other colliders and future defaults", () => {
  const edited = createDefaultSimpleCollider("box");
  const retained = createDefaultSimpleCollider("sphere");
  edited.position[0] = 5;
  edited.rotation[3] = 0.5;
  edited.scale[1] = 3;
  for (const collider of [retained, createDefaultSimpleCollider("capsule")]) {
    expect(collider.position).toEqual([0, 0, 0]);
    expect(collider.rotation).toEqual([0, 0, 0, 1]);
    expect(collider.scale).toEqual([1, 1, 1]);
  }
});

describe("uniqueSimpleColliderName", () => {
  it("appends a number when the label is already used", () => {
    expect(uniqueSimpleColliderName([], "Box")).toBe("Box");
    expect(
      uniqueSimpleColliderName(
        [{ name: "Box" } as never, { name: "Box 2" } as never],
        "Box",
      ),
    ).toBe("Box 3");
  });
});

describe("normalizeModelSimpleColliders", () => {
  it("treats missing or non-array values as an empty list", () => {
    expect(normalizeModelSimpleColliders(undefined)).toEqual([]);
    expect(normalizeModelSimpleColliders({})).toEqual([]);
  });

  it("fills identity TRS and default sizes for authored kinds", () => {
    const [box] = normalizeModelSimpleColliders([{ kind: "box", id: "a" }]);
    expect(box).toMatchObject({
      id: "a",
      kind: "box",
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
      halfExtents: { x: 50, y: 50, z: 50 },
    });
  });

  it("keeps the whole triangles of a mesh and drops those that name a point there is not", () => {
    const points = [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }];
    const mesh = (indices: unknown) => normalizeModelSimpleColliders([{ kind: "mesh", id: "a", points, indices }])[0];
    expect(mesh([0, 1, 2, 0, 1, 3, 2, 1, 0, 0, 1])).toMatchObject({ kind: "mesh", name: "Triangle Mesh", points, indices: [0, 1, 2, 2, 1, 0] });
    expect(mesh([0, 1, -1, 0, 1.5, 2, "0", 1, 2])!.indices).toEqual([]);
    expect(mesh(undefined)!.indices).toEqual([]);
  });
});

describe("generateSimpleCollisionFromPoints", () => {
  it("cooks a generated hull from a cube, not an AABB box kind", () => {
    const collider = generateSimpleCollisionFromPoints([
      { x: -1, y: -1, z: -1 },
      { x: 1, y: -1, z: -1 },
      { x: 1, y: 1, z: -1 },
      { x: -1, y: 1, z: -1 },
      { x: -1, y: -1, z: 1 },
      { x: 1, y: -1, z: 1 },
      { x: 1, y: 1, z: 1 },
      { x: -1, y: 1, z: 1 },
    ]);
    expect(collider.kind).toBe("generated");
    expect(collider.points).toHaveLength(8);
  });

  it("falls back to a bounds box centered on the cloud when it has no volume", () => {
    const collider = generateSimpleCollisionFromPoints([
      { x: 0, y: 0, z: 0 },
      { x: 2, y: 0, z: 0 },
    ]);
    expect(collider.kind).toBe("box");
    expect(collider.halfExtents?.x).toBeCloseTo(1);
    expect(collider.position).toEqual([1, 0, 0]);
    expect(collider.name).toBe("Generated Collision");
  });
});

describe("cookGeneratedCollisionFromGltf", () => {
  it("cooks rotated nested glTF nodes in the loaded model coordinate system", () => {
    const { json, bin } = splitGlbJsonBin(buildBoxGlbFixture(2))!;
    json.nodes = [
      { translation: [3, 2, 1], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], children: [1] },
      { mesh: 0, translation: [1, 0, 0], scale: [1, 2, 3] },
    ];
    const cooked = cookGeneratedCollisionFromGltf(encodeGlbJsonBin(json, bin), { importScale: 2 });
    expect(cooked.kind).toBe("generated");
    expect(cooked.rotation).toEqual([0, 0, 0, 1]);
    expect(cooked.points).toHaveLength(8);
    // Parent Y quarter-turn maps local Z to X; loader conversion negates X.
    for (const [x, y, z] of [
      [-12, 0, -2], [-12, 0, 2], [-12, 8, -2], [-12, 8, 2],
      [0, 0, -2], [0, 0, 2], [0, 8, -2], [0, 8, 2],
    ]) {
      expect(cooked.points).toContainEqual({
        x: expect.closeTo(x, 5), y: expect.closeTo(y, 5), z: expect.closeTo(z, 5),
      });
    }
  });

  it("extracts world-space cube corners from a unit box GLB", () => {
    const glb = buildBoxGlbFixture(2);
    const points = extractGltfPositions(glb);
    expect(points).toHaveLength(8);
    expect(
      points.some(
        (point) =>
          Math.abs(point.x - 1) < 1e-5 &&
          Math.abs(point.y - 1) < 1e-5 &&
          Math.abs(point.z - 1) < 1e-5,
      ),
    ).toBe(true);
    const cooked = cookGeneratedCollisionFromGltf(glb, { importScale: 2 });
    expect(cooked.kind).toBe("generated");
    expect(
      cooked.points?.some(
        (point) =>
          Math.abs(point.x - 2) < 1e-4 &&
          Math.abs(point.y - 2) < 1e-4 &&
          Math.abs(point.z - 2) < 1e-4,
      ),
    ).toBe(true);
  });

  it("honors an authored zero node scale instead of reading it as 1", () => {
    const { json, bin } = splitGlbJsonBin(buildBoxGlbFixture(2))!;
    json.scenes = [{ nodes: [0, 1] }];
    json.nodes = [{ mesh: 0 }, { mesh: 0, translation: [10, 0, 0], scale: [0, 0, 0] }];
    expect(extractGltfPositions(encodeGlbJsonBin(json, bin)).every((point) => Math.abs(point.x) <= 1)).toBe(true);

    json.nodes = [{ mesh: 0, scale: [1, 0, 1] }];
    expect(extractGltfPositions(encodeGlbJsonBin(json, bin)).every((point) => point.y === 0)).toBe(true);
  });
});

describe("the placeholder Generated Collision of geometry that cannot be read", () => {
  const DRACO = "KHR_draco_mesh_compression";
  /** A Draco-only GLB (no uncompressed data) whose one primitive's POSITION accessor is `accessor`, on `node`. */
  function dracoGlb(accessor: Record<string, unknown>, node: Record<string, unknown> = {}, mode?: number): Uint8Array {
    return encodeGlbJsonBin({
      asset: { version: "2.0" }, extensionsUsed: [DRACO, "KHR_mesh_quantization"], extensionsRequired: [DRACO],
      buffers: [{ byteLength: 64 }], bufferViews: [{ buffer: 0, byteLength: 64 }],
      accessors: [{ componentType: 5126, count: 100, type: "VEC3", ...accessor }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, ...(mode === undefined ? {} : { mode }),
        extensions: { [DRACO]: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
      nodes: [{ mesh: 0, ...node }], scenes: [{ nodes: [0] }], scene: 0,
    }, new Uint8Array(64).fill(0x41));
  }
  const shape = ({ kind, position, rotation, halfExtents }: ReturnType<typeof cookGeneratedCollisionFromGltf>) =>
    ({ kind, position: position.map((value) => +value.toFixed(9)), rotation, halfExtents });

  it("boxes the declared POSITION bounds moved by the node and Import Scale, X mirrored", () => {
    // Local x in [-1, 3], y in [0, 2], z in [-2, 4]; the node scales X by 2 to [-2, 6], turns a quarter about Y
    // ((x, y, z) -> (z, y, -x): x in [-2, 4], z in [-6, 2]) and moves +10 along X (x in [8, 14]). Import Scale 0.5
    // gives x in [4, 7], y in [0, 1], z in [-3, 1], and the loader's X mirror x in [-7, -4].
    const glb = dracoGlb({ min: [-1, 0, -2], max: [3, 2, 4] },
      { translation: [10, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 1, 1] });
    const cooked = cookGeneratedCollisionFromGltf(glb, { importScale: 0.5 });
    expect(shape(cooked)).toEqual({ kind: "box", position: [-5.5, 0.5, -1], rotation: [0, 0, 0, 1], halfExtents: {
      x: expect.closeTo(1.5, 9), y: expect.closeTo(0.5, 9), z: expect.closeTo(2, 9),
    } });
    expect(cooked.name).toBe("Generated Collision");
  });

  it("normalizes the raw integer bounds of a normalized (quantized) accessor before the node dequantizes them", () => {
    // glTF 2.0: "The normalized property has no effect on array values: they always correspond to the actual values
    // stored in the buffer", so min and max hold shorts; normalized they span [0, 1] x [0, 1] x [-1, 0], and the
    // node's scale of 4 dequantizes that to [0, 4] x [0, 4] x [-4, 0] metres, 100 times that in world units.
    const glb = dracoGlb({ componentType: 5122, normalized: true, min: [0, 0, -32767], max: [32767, 32767, 0] }, { scale: [4, 4, 4] });
    expect(shape(cookGeneratedCollisionFromGltf(glb))).toEqual({
      kind: "box", position: [-200, 200, -200], rotation: [0, 0, 0, 1], halfExtents: { x: 200, y: 200, z: 200 },
    });
  });

  it.each([
    ["missing bounds", dracoGlb({ max: [1, 1, 1] })],
    ["bounds that are not numbers", dracoGlb({ min: [-1, -1, -1], max: [1, "1", 1] })],
  ])("keeps the 1 m box at the origin for %s", (_name, glb) => {
    expect(shape(cookGeneratedCollisionFromGltf(glb))).toEqual({
      kind: "box", position: [0, 0, 0], rotation: [0, 0, 0, 1], halfExtents: { x: 50, y: 50, z: 50 },
    });
  });

  it("keeps the 1 m box for a readable model with no triangles, whatever bounds it declares", () => {
    // Its triangle primitive has no vertices, yet declares the box's bounds: the read succeeds with nothing, and bounds
    // only stand in for geometry the cook could not read.
    const { json, bin } = splitGlbJsonBin(buildBoxGlbFixture(4))!;
    for (const accessor of json.accessors as Record<string, unknown>[]) accessor.count = 0;
    expect(shape(cookGeneratedCollisionFromGltf(encodeGlbJsonBin(json, bin)))).toEqual({
      kind: "box", position: [0, 0, 0], rotation: [0, 0, 0, 1], halfExtents: { x: 50, y: 50, z: 50 },
    });
  });
});

describe("simpleColliderToPhysicsShape", () => {
  it("bakes cone to a convex prism and keeps cylinder as a cylinder", () => {
    const cone = simpleColliderToPhysicsShape({
      id: "c",
      name: "Cone",
      kind: "cone",
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
      radius: 0.5,
      height: 1,
    });
    expect(cone.kind).toBe("convex");
    if (cone.kind === "convex") {
      expect(cone.points.length).toBeGreaterThan(4);
    }
    expect(
      simpleColliderToPhysicsShape({
        id: "y",
        name: "Cylinder",
        kind: "cylinder",
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        radius: 0.5,
        height: 1.5,
      }),
    ).toEqual({ kind: "cylinder", radius: 0.5, height: 1.5 });
  });

  it("hands a mesh to physics as packed triangles", () => {
    expect(simpleColliderToPhysicsShape({
      id: "m", name: "Arch", kind: "mesh", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
      points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 2, z: 0 }], indices: [0, 1, 2],
    })).toEqual({ kind: "mesh", positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 2, 0]), indices: new Uint16Array([0, 1, 2]) });
  });
});
