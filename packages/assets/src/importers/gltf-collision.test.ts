import { describe, expect, it } from "vitest";
import { extractGltfCollisionMesh } from "../glb-geometry";
import { modelStartsWithCollision, normalizeModelPayload } from "../model-payload";
import type { ModelSimpleCollider } from "../simple-collision";
import { boxMesh, capsuleMesh, joinedMesh, sceneGlb, towerGlb, turnedMesh, type FixtureMesh, type FixtureNode } from "../test-support/collision-glb";
import { ONE_BY_ONE_PNG, withFixtureClips, type FixtureTrack } from "../test-support/glb-fixtures";
import { encodeGlbJsonBin, splitGlbJsonBin } from "./glb-parse";
import { namedCollision, takeGltfCollision } from "./gltf-collision";
import { importModel } from "./model";
import type { ImportResult } from "./types";

type Json = Record<string, unknown>;
const ROCK: FixtureNode = { name: "Rock", mesh: boxMesh([1, 1, 1]) };
const S = Math.SQRT1_2;

const colliders = (nodes: FixtureNode[], scale = 100, extra?: Json): ModelSimpleCollider[] =>
  takeGltfCollision(sceneGlb(nodes, extra), scale).colliders;

const importRock = (bytes: Uint8Array, modelImportScale?: number): Promise<ImportResult[]> =>
  importModel(bytes, { fileName: "rock.glb", existingGuids: new Set(), modelImportScale });
const modelOf = (results: ImportResult[]) => {
  const model = results.find((result) => result.type === "Model")!;
  return { payload: normalizeModelPayload(model.payload), source: splitGlbJsonBin(model.chunks[0]!.data)!.json };
};

/** Numbers to 3 decimals, without negative zeros. */
const rounded = (values: readonly number[]) => values.map((value) => Math.round(value * 1000) / 1000 + 0);

/** A shape-local point in the Model's space. */
function placed(collider: ModelSimpleCollider, [x, y, z]: [number, number, number]): number[] {
  const [qx, qy, qz, qw] = collider.rotation;
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  return rounded([
    x + qw * tx + qy * tz - qz * ty + collider.position[0],
    y + qw * ty + qz * tx - qx * tz + collider.position[1],
    z + qw * tz + qx * ty - qy * tx + collider.position[2],
  ]);
}

/** A box's corners in the Model's space, whichever way its axes are ordered. */
function corners(collider: ModelSimpleCollider): number[][] {
  const { x, y, z } = collider.halfExtents!;
  return [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [-1, 1].map((k) => placed(collider, [i * x, j * y, k * z])))).sort();
}

describe("namedCollision", () => {
  it.each([
    ["UBX_Rock", "box", false],
    ["USP_Rock_01", "sphere", false],
    ["UCP_Rock", "capsule", false],
    ["ucx_rock_02", "convex", false],
    ["Rock-col", "mesh", true],
    ["Rock-colonly", "mesh", false],
    ["Rock-convcol", "convex", true],
    ["Rock-ConvColOnly", "convex", false],
    ["Rock_collision", "convex", false],
    // The numbers Blender and hand numbering end a second one with.
    ["Rock-colonly.001", "mesh", false],
    ["Rock_Collision_02", "convex", false],
  ] as const)("reads %s as a %s", (name, shape, drawn) => {
    expect(namedCollision(name)).toEqual({ shape, drawn });
  });

  it.each(["Rock", "UCX", "SM_UCX_Rock", "Protocol", "Rock_col", "Rock-column", "Collision", "Rock_collision_mesh", ""])(
    "leaves %j alone", (name) => expect(namedCollision(name)).toBeNull());
});

describe("collision meshes named in the file", () => {
  it("fits a UBX_ box under its node's and its parent's transforms and the import scale, on the drawn side of X", () => {
    // Parent at (1, 0, 0) scaled by 2, node at (1, 2, 3): the centre is at (3, 4, 6) m, and the loader mirrors X.
    const [box] = colliders([
      ROCK,
      { name: "Group", translation: [1, 0, 0], scale: [2, 2, 2], children: [2] },
      { name: "UBX_Rock", mesh: boxMesh([0.5, 1, 1.5]), translation: [1, 2, 3] },
    ], 10);
    expect(box).toMatchObject({ name: "UBX_Rock", kind: "box", rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    expect(rounded(box!.position)).toEqual([-30, 40, 60]);
    expect(rounded(Object.values(box!.halfExtents!))).toEqual([10, 20, 30]);
  });

  it("keeps a turned UBX_ box as tight as drawn, whether the node or the vertices hold the turn", () => {
    // 30 degrees about Z: (x, y) goes to (cx - sy, sx + cy).
    const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
    const turn = (x: number, y: number, z: number): [number, number, number] => [c * x - s * y, s * x + c * y, z];
    const half = Math.PI / 12;
    const byNode = colliders([ROCK, { name: "UBX_Rock", mesh: boxMesh([2, 1, 0.5]), rotation: [0, 0, Math.sin(half), Math.cos(half)] }]);
    const byData = colliders([ROCK, { name: "UBX_Rock", mesh: turnedMesh(boxMesh([2, 1, 0.5]), turn) }]);
    const expected = [-2, 2].flatMap((x) => [-1, 1].flatMap((y) => [-0.5, 0.5].map((z) => {
      const [px, py, pz] = turn(x, y, z);
      return rounded([-px * 100, py * 100, pz * 100]);
    }))).sort();
    const close = (box: ModelSimpleCollider) => corners(box).map((corner) => corner.map((value) => Math.round(value * 100) / 100 + 0)).sort();
    const target = expected.map((corner) => corner.map((value) => Math.round(value * 100) / 100 + 0)).sort();
    expect(close(byNode[0]!)).toEqual(target);
    expect(close(byData[0]!)).toEqual(target);
  });

  it("fits a USP_ sphere at its centre", () => {
    const [sphere] = colliders([ROCK, { name: "USP_Rock", mesh: capsuleMesh(0.5, 0), translation: [1, 2, 3] }]);
    expect(sphere).toMatchObject({ kind: "sphere" });
    expect(rounded(sphere!.position)).toEqual([-100, 200, 300]);
    expect(sphere!.radius).toBeCloseTo(50, 3);
  });

  it("fits a UCP_ capsule along whichever axis it was modelled", () => {
    // Upright, along X, and leaning 45 degrees between X and Y in the vertices themselves.
    const upright = colliders([ROCK, { name: "UCP_Rock", mesh: capsuleMesh(0.5, 1.5) }])[0]!;
    expect(upright).toMatchObject({ kind: "capsule", rotation: [0, 0, 0, 1] });
    const alongX = colliders([ROCK, { name: "UCP_Rock", mesh: turnedMesh(capsuleMesh(0.5, 1.5), (x, y, z) => [y, -x, z]) }])[0]!;
    const leaning = colliders([ROCK, { name: "UCP_Rock", mesh: turnedMesh(capsuleMesh(0.5, 1.5), (x, y, z) => [S * (x + y), S * (y - x), z]) }])[0]!;
    for (const capsule of [upright, alongX, leaning]) {
      expect(capsule.radius).toBeCloseTo(50, 1);
      expect(capsule.halfHeight).toBeCloseTo(150, 1);
    }
    const end = (capsule: ModelSimpleCollider) => placed(capsule, [0, 100, 0]).map(Math.abs).map((value) => Math.round(value * 10) / 10);
    expect(end(alongX)).toEqual([100, 0, 0]);
    expect(end(leaning)).toEqual([70.7, 70.7, 0]);
    // Up and to +X in the file is up and to -X as drawn.
    const top = placed(leaning, [0, 100, 0]);
    expect(top[0]! * top[1]!).toBeLessThan(0);
  });

  it("makes one shape per collision mesh, so several are a compound, each a hull of its own", () => {
    const shapes = colliders([
      ROCK,
      { name: "UCX_Rock_01", mesh: boxMesh([1, 1, 1], [2, 0, 0]) },
      { name: "UCX_Rock_02", mesh: boxMesh([1, 1, 1], [-2, 0, 0]) },
    ], 1);
    expect(shapes.map(({ kind, name }) => [kind, name])).toEqual([["generated", "UCX_Rock_01"], ["generated", "UCX_Rock_02"]]);
    expect(new Set(shapes.map(({ id }) => id)).size).toBe(2);
    expect(shapes.map(({ points }) => points!.map(({ x }) => x).sort((a, b) => a - b)))
      .toEqual([[-3, -3, -3, -3, -1, -1, -1, -1], [1, 1, 1, 1, 3, 3, 3, 3]]);
  });

  it("keeps -colonly's own triangles, facing out, with split vertices joined and empty triangles gone", () => {
    // One triangle facing +Z, drawn twice with its own vertices, and one without area.
    const mesh = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], indices: [0, 1, 2, 3, 4, 5, 0, 1, 1] };
    const [shape] = colliders([ROCK, { name: "Rock-colonly", mesh }], 1);
    expect(shape).toMatchObject({ kind: "mesh", positions: [0, 0, 0, 0, 1, 0, -1, 0, 0, -1, 1, 0], indices: [0, 1, 2, 2, 1, 3] });
  });

  it("reads the mesh's name when the node has none that says collision", () => {
    expect(colliders([ROCK, { name: "Cube.001", meshName: "UBX_Rock", mesh: boxMesh([1, 1, 1]) }])).toMatchObject([{ kind: "box" }]);
  });

  it("boxes the declared bounds of a collision mesh whose data cannot be read", () => {
    const draco = "KHR_draco_mesh_compression";
    const { json, bin } = splitGlbJsonBin(sceneGlb([ROCK, { name: "UCX_Rock", mesh: boxMesh([1, 2, 3], [4, 0, 0]) }]))!;
    const primitive = ((json.meshes as Json[])[1]!.primitives as Json[])[0]!;
    primitive.extensions = { [draco]: { bufferView: 0, attributes: { POSITION: 0 } } };
    delete (json.accessors as Json[])[2]!.bufferView;
    const taken = takeGltfCollision(encodeGlbJsonBin(json, bin), 1);
    expect(taken.colliders).toMatchObject([{ kind: "box", position: [-4, 0, 0], halfExtents: { x: 1, y: 2, z: 3 } }]);
  });
});

describe("collision meshes marked in the file", () => {
  const marked = (collision: unknown, ...meshes: FixtureMesh[]): FixtureNode => ({ name: "Walls", mesh: joinedMesh(...meshes), extras: { collision } });

  /** A collider as "name: kind, smallest corner to largest corner, corners". */
  const summary = ({ name, kind, position, points, positions }: ModelSimpleCollider): string => {
    const corners = points?.map(({ x, y, z }) => [x, y, z]) ?? Array.from({ length: positions!.length / 3 }, (_, i) => positions!.slice(i * 3, i * 3 + 3));
    const reach = (pick: (...values: number[]) => number) => rounded([0, 1, 2].map((axis) => pick(...corners.map((corner) => corner[axis]!)) + position[axis]!)).join(" ");
    return `${name}: ${kind}, ${reach(Math.min)} to ${reach(Math.max)}, ${corners.length}`;
  };

  it("makes a hull for each separate part of a convex one, also where parts touch, and triangles of one with a dent", () => {
    // Metres become centimetres, and X is mirrored; the arm's is where the arm is at rest.
    expect(takeGltfCollision(towerGlb(), 100).colliders.map(summary)).toEqual([
      "Arm Collision: generated, -300 300 -50 to -100 400 50, 8",
      "Walls Collision Part 1: generated, -100 0 -100 to 100 400 100, 8",
      "Walls Collision Part 2: generated, 0 0 100 to 100 100 300, 8",
      "Walls Collision Part 3: generated, 300 0 -100 to 400 200 100, 8",
      "Arch Collision: mesh, -700 0 0 to -400 300 100, 20",
    ]);
  });

  it("keeps parts that touch apart in a node that mirrors them, which turns their triangles inside out", () => {
    // Eight cubes around one point: only the way their inner sides face says which belong together.
    const cubes = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => boxMesh([1, 1, 1], [x, y, z]))));
    const parts = colliders([{ ...marked("convex", ...cubes), scale: [-1, 1, 1] }], 1);
    expect(parts.map(({ points }) => points!.length)).toEqual(Array(8).fill(8));
    expect(summary(parts[0]!)).toBe("Walls Part 1: generated, -2 -2 -2 to 0 0 0, 8");
  });

  it("keeps every corner of a finely modelled part, where a hull around a whole mesh is thinned out to 64", () => {
    const slices = Array.from({ length: 48 }, (_, i) => (i / 48) * 2 * Math.PI);
    const ring = (y: number) => slices.flatMap((angle) => [Math.cos(angle), y, Math.sin(angle)]);
    const next = (i: number) => (i + 1) % 48;
    const drum: FixtureMesh = {
      positions: [...ring(0), ...ring(2)],
      indices: slices.flatMap((_, i) => [i, i + 48, next(i), next(i), i + 48, next(i) + 48, 0, i, next(i), 48, next(i) + 48, i + 48]),
    };
    expect(colliders([marked("convex", drum)], 1)[0]!.points).toHaveLength(96);
    expect(colliders([ROCK, { name: "UCX_Rock", mesh: drum }], 1)[0]!.points).toHaveLength(64);
  });

  it("keeps the triangles of a flat part, but not of a strip without a width that a tool left beside a solid one", () => {
    const bothSides = (positions: number[]): FixtureMesh => ({ positions, indices: [0, 1, 2, 2, 1, 0] });
    const plate = bothSides([5, 0, 0, 6, 0, 0, 6, 1, 0]);
    const strip = bothSides([-1, 1, 1, 0, 1, 1.0001, 1, 1, 1]);
    expect(colliders([marked("convex", plate)], 1).map(summary)).toEqual(["Walls: mesh, -6 0 0 to -5 1 0, 3"]);
    // Not quite flat, but physics refuses a hull this thin.
    const [bent] = colliders([marked("convex", boxMesh([100, 100, 1e-10]))], 1);
    expect(bent).toMatchObject({ kind: "mesh" });
    expect(colliders([marked("convex", boxMesh([1, 1, 1]), strip, plate)], 1).map(summary)).toEqual([
      "Walls Part 1: generated, -1 -1 -1 to 1 1 1, 8", "Walls Part 2: mesh, -6 0 0 to -5 1 0, 3",
    ]);
  });

  it("leaves out triangles that rounding would flatten, which physics refuses", () => {
    // 1000.0001 has more digits than the seven that are kept.
    const thin: FixtureMesh = { positions: [1000, 0, 0, 1000, 1, 0, 1000.0001, 0.5, 0, 1000, 0, 0.5], indices: [0, 1, 2, 0, 1, 3] };
    const [shape] = takeGltfCollision(sceneGlb([ROCK, marked("mesh", thin)]), 1).colliders;
    expect(shape!.indices).toHaveLength(3);
  });

  it("reads no other mark, and a mark before a name", () => {
    for (const collision of ["box", "Convex", "constructor", true, 1, null, ["mesh"]]) {
      expect(colliders([ROCK, marked(collision, boxMesh([1, 1, 1]))]), JSON.stringify(collision)).toEqual([]);
    }
    expect(colliders([ROCK, { ...marked("mesh", boxMesh([1, 1, 1])), name: "UBX_Rock" }])).toMatchObject([{ kind: "mesh", name: "UBX_Rock" }]);
  });
});

describe("KHR_physics_rigid_bodies", () => {
  const extra = (shapes: Json[]) => ({
    extensionsUsed: ["KHR_physics_rigid_bodies", "KHR_implicit_shapes", "KHR_materials_unlit"],
    extensionsRequired: ["KHR_physics_rigid_bodies", "KHR_implicit_shapes"],
    extensions: { KHR_implicit_shapes: { shapes }, KHR_physics_rigid_bodies: { physicsMaterials: [{}] } },
  });
  const body = (geometry: Json) => ({ KHR_physics_rigid_bodies: { collider: { geometry } } });

  it("reads each implicit shape under its node's transform", () => {
    const shapes = [
      { type: "box", box: { size: [2, 4, 6] } },
      { type: "sphere", sphere: { radius: 0.5 } },
      { type: "capsule", capsule: { height: 2, radiusBottom: 0.5, radiusTop: 0.5 } },
      { type: "cylinder", cylinder: { height: 2, radiusBottom: 1, radiusTop: 1 } },
      { type: "plane", plane: { sizeX: 4, sizeZ: 2 } },
      { type: "cylinder", cylinder: { height: 2, radiusBottom: 1, radiusTop: 0 } },
      { type: "plane", plane: {} },
    ];
    const [box, sphere, capsule, cylinder, plane, cone, ...rest] = colliders(
      [ROCK, ...shapes.map((_, shape) => ({ name: `Shape ${shape}`, translation: [1, 2, 3], scale: [2, 2, 2], extensions: body({ shape }) }))],
      10, extra(shapes));
    expect(box).toMatchObject({ kind: "box", position: [-10, 20, 30], halfExtents: { x: 20, y: 40, z: 60 }, rotation: [0, 0, 0, 1] });
    expect(sphere).toMatchObject({ kind: "sphere", position: [-10, 20, 30], radius: 10 });
    expect(capsule).toMatchObject({ kind: "capsule", radius: 10, halfHeight: 20 });
    expect(cylinder).toMatchObject({ kind: "cylinder", radius: 20, height: 40 });
    expect(plane).toMatchObject({ kind: "box", halfExtents: { x: 40, z: 20 } });
    // A cone has two radii: the hull of its outline, base down and tip up.
    expect(cone!.kind).toBe("generated");
    const heights = cone!.points!.map(({ y }) => Math.round(y));
    expect([Math.min(...heights), Math.max(...heights), heights.filter((y) => y === 40).length]).toEqual([0, 40, 1]);
    // An endless plane has no shape here.
    expect(rest).toEqual([]);
  });

  it("turns a shape with its node, mirrored with the drawn mesh", () => {
    // A quarter turn about Z in the file takes +Y to -X, which is +X as drawn.
    const [capsule] = colliders([ROCK, { rotation: [0, 0, S, S], extensions: body({ shape: 0 }) }], 1,
      extra([{ type: "capsule", capsule: { height: 2, radiusBottom: 0.5, radiusTop: 0.5 } }]));
    expect(placed(capsule!, [0, 1, 0])).toEqual([1, 0, 0]);
  });

  it("reads a mesh collider as triangles, or as a hull when it says convexHull, and still draws the node's mesh", async () => {
    const bytes = sceneGlb([
      { ...ROCK, extensions: body({ mesh: 0 }) },
      { name: "Hull", extensions: body({ mesh: 0, convexHull: true }) },
      { name: "Zone", extensions: { KHR_physics_rigid_bodies: { trigger: { geometry: { mesh: 0 } } } } },
    ], extra([]));
    const { payload, source } = modelOf(await importRock(bytes));
    expect(payload.simpleColliders.map(({ kind }) => kind)).toEqual(["mesh", "generated"]);
    expect(payload.simpleColliders[0]!.indices).toHaveLength(36);
    expect((source.nodes as Json[])[0]).toEqual({ name: "Rock", mesh: 0 });
    // The loader refuses a required extension it does not know.
    expect(source.extensionsRequired).toBeUndefined();
    expect(source.extensionsUsed).toEqual(["KHR_materials_unlit"]);
    expect(source.extensions).toBeUndefined();
  });
});

it("leaves no Material of a mesh only a physics collider names", async () => {
  const { json, bin } = splitGlbJsonBin(sceneGlb([{ ...ROCK, material: 1 }, { name: "Hull", mesh: boxMesh([2, 2, 2]), material: 0 }], {
    materials: [{ name: "Debug" }, { name: "Moss" }], extensionsUsed: ["KHR_physics_rigid_bodies"],
  }))!;
  const hull = (json.nodes as Json[])[1]!;
  hull.extensions = { KHR_physics_rigid_bodies: { collider: { geometry: { mesh: hull.mesh, convexHull: true } } } };
  delete hull.mesh;
  const { payload, source } = modelOf(await importRock(encodeGlbJsonBin(json, bin)));
  expect(payload.simpleColliders).toMatchObject([{ kind: "generated", name: "Hull" }]);
  expect(payload.materialSlots.map(({ name }) => name)).toEqual(["Moss"]);
  expect(source.meshes).toMatchObject([{ primitives: [{ material: 0 }] }]);
});

describe("a Model imported from a file with collision meshes", () => {
  const textured = {
    images: ["Bark", "Checker", "Dirt"].map((name) => ({ name, mimeType: "image/png", uri: `data:image/png;base64,${btoa(String.fromCharCode(...ONE_BY_ONE_PNG))}` })),
    textures: [{ source: 1 }, { source: 0 }, { source: 2 }],
    materials: [
      { name: "Debug", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: "Moss", pbrMetallicRoughness: { baseColorTexture: { index: 1 } }, extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: 2 } } } },
    ],
  };

  it("draws none of them: no mesh, node, Material, Texture or slot is left, and the rest keep pointing at their own", async () => {
    const results = await importRock(sceneGlb([
      { name: "UCX_Rock", mesh: boxMesh([5, 5, 5]), material: 0 },
      { ...ROCK, material: 1 },
    ], textured));
    const { payload, source } = modelOf(results);
    expect(payload.simpleColliders).toMatchObject([{ kind: "generated", name: "UCX_Rock" }]);
    expect(results.map(({ type, name }) => [type, name]).sort()).toEqual([
      ["Material", "rock_Moss"], ["Model", "rock"], ["Texture", "rock_Bark"], ["Texture", "rock_Dirt"],
    ]);
    expect(payload.materialSlots.map(({ name }) => name)).toEqual(["Moss"]);
    expect(source.scenes).toEqual([{ nodes: [1] }]);
    expect((source.nodes as Json[]).map(({ name, mesh }) => [name, mesh])).toEqual([["UCX_Rock", undefined], ["Rock", 0]]);
    expect(source.meshes).toMatchObject([{ primitives: [{ material: 0 }] }]);
    expect((source.materials as Json[])[0]).toMatchObject({
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: 1 } } },
    });
    expect(source.textures).toEqual([{ source: 0 }, { source: 1 }]);
    expect((source.images as Json[]).map(({ name }) => name)).toEqual(["Bark", "Dirt"]);
    // The occluder is baked from what is drawn: the 2 m rock, not the 10 m hull.
    expect(payload.occluder?.boundsMax).toEqual([100, 100, 100]);
  });

  it("still moves the texture a clip names by its Material's place in the file, once a Material before it is gone", async () => {
    const move = (material: number): FixtureTrack => ({
      target: `/materials/${material}/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/offset`,
      interpolation: "STEP", times: [0, 1, 2], values: [[0, 0], [0.5, 0], [0, 0]],
    });
    const drawn = [{ name: "UCX_Rock", mesh: boxMesh([5, 5, 5]), material: 0 }, { ...ROCK, material: 1 }, { name: "Path", mesh: boxMesh([1, 1, 1]), material: 2 }];
    const materials = [...textured.materials, { name: "Path", pbrMetallicRoughness: { baseColorTexture: { index: 2 } } }];
    const results = await importRock(withFixtureClips(sceneGlb(drawn, { ...textured, materials }), { Flow: [move(1)], Debug: [move(0)] }));
    const moving = results.filter(({ type, payload }) => type === "Material" && (payload.nodes as Json[]).some((node) => node.type === "input.time"));
    expect(moving.map(({ name }) => name)).toEqual(["rock_Moss"]);
  });

  it("keeps a Material a drawn mesh shares, and an emptied node that carries another mesh", async () => {
    const { payload, source } = modelOf(await importRock(sceneGlb([
      { name: "UCX_Rock", mesh: boxMesh([1, 1, 1]), material: 0, children: [1], translation: [0, 1, 0] },
      { ...ROCK, material: 0 },
    ], textured)));
    expect(payload.materialSlots.map(({ name }) => name)).toEqual(["Debug", "Moss"]);
    expect(source.nodes).toEqual([{ name: "UCX_Rock", children: [1], translation: [0, 1, 0] }, { name: "Rock", mesh: 0 }]);
  });

  it("takes the collision out of a .gltf as out of a GLB, whether its buffer is embedded or a .bin beside it", async () => {
    const { json, bin } = splitGlbJsonBin(sceneGlb([ROCK, { name: "UCX_Rock", mesh: boxMesh([2, 1, 1]), material: 0 }], { materials: [{ name: "Debug" }] }))!;
    const gltf = (uri: string) => new TextEncoder().encode(JSON.stringify({ ...json, buffers: [{ byteLength: bin.byteLength, uri }] }));
    const files = [
      { bytes: gltf(`data:application/octet-stream;base64,${btoa(String.fromCharCode(...bin))}`), sidecars: undefined },
      { bytes: gltf("rock.bin"), sidecars: { "rock.bin": bin } },
    ];
    for (const { bytes, sidecars } of files) {
      const results = await importModel(bytes, { fileName: "rock.gltf", existingGuids: new Set(), sidecars });
      const { payload, source } = modelOf(results);
      expect(payload.simpleColliders).toMatchObject([{ kind: "generated", name: "UCX_Rock" }]);
      const xs = payload.simpleColliders[0]!.points!.map(({ x }) => x);
      expect([Math.min(...xs), Math.max(...xs)]).toEqual([-200, 200]);
      expect(modelStartsWithCollision(payload)).toBe(true);
      expect((source.nodes as Json[]).filter((node) => node.mesh !== undefined).map(({ name }) => name)).toEqual(["Rock"]);
      expect(source.meshes).toHaveLength(1);
      expect(payload.materialSlots.map(({ name }) => name)).not.toContain("Debug");
    }
  });

  it("still draws a -col mesh, with its triangles as collision", async () => {
    const { payload, source } = modelOf(await importRock(sceneGlb([{ name: "Rock-col", mesh: boxMesh([1, 1, 1]) }])));
    expect(payload.simpleColliders).toMatchObject([{ kind: "mesh" }]);
    expect((source.nodes as Json[])[0]!.mesh).toBe(0);
  });

  it("gives a rigged Model its file's collision, which it otherwise has none of", async () => {
    const rig = { skins: [{ joints: [0] }] };
    const bones: FixtureNode[] = [{ name: "Hips" }, ROCK];
    expect(modelOf(await importRock(sceneGlb(bones, rig))).payload.simpleColliders).toEqual([]);
    const { payload } = modelOf(await importRock(sceneGlb([...bones, { name: "UCP_Rock", mesh: capsuleMesh(0.5, 1) }], rig)));
    expect(payload.skeletonGuid).not.toBeNull();
    expect(payload.simpleColliders).toMatchObject([{ kind: "capsule" }]);
  });

  it("draws the meshes of a file that names every one as collision, which has nothing else to draw", async () => {
    const { payload, source } = modelOf(await importRock(sceneGlb([{ name: "USP_Slide", mesh: boxMesh([1, 1, 1]) }, { name: "USP_Frame", mesh: boxMesh([1, 1, 1]) }])));
    expect(payload.simpleColliders).toMatchObject([{ kind: "generated", name: "Generated Collision" }]);
    expect(source.meshes).toHaveLength(2);
  });

  it("takes marked ones out of a file with nothing else to draw, where such names would mean nothing", async () => {
    const mark = { extras: { collision: "convex" } };
    const results = await importRock(sceneGlb([{ ...ROCK, ...mark }]));
    expect(results.map(({ type }) => type)).toEqual(["Model"]);
    const { payload, source } = modelOf(results);
    expect(payload).toMatchObject({ simpleColliders: [{ kind: "generated", name: "Rock" }], materialSlots: [], occluder: null });
    expect(source.meshes).toBeUndefined();
    expect(modelOf(await importRock(sceneGlb([{ ...ROCK, ...mark }, { name: "UBX_Rock", mesh: boxMesh([1, 1, 1]) }]))).source.meshes).toHaveLength(1);
  });

  it("imports a file of Tile3D's as the same file without collision, but for its colliders", async () => {
    const marked = await importRock(towerGlb());
    const plain = await importRock(towerGlb({ collision: false }));
    // The clip moves the arm alone: its collision, a child, makes no Skeleton of it.
    expect(marked.map(({ type }) => type)).toEqual(["Model", "Material", "Animation"]);
    const comparable = ([model, ...others]: ImportResult[]) => {
      const text = JSON.stringify([{ ...model!.payload, simpleColliders: [], fileCollision: true }, ...others]);
      return JSON.parse([model!, ...others].reduce((all, { guid }, i) => all.replaceAll(guid, `guid ${i}`), text)) as unknown;
    };
    expect(comparable(marked)).toEqual(comparable(plain));
    const drawn = ([model]: ImportResult[]) => extractGltfCollisionMesh(model!.chunks[0]!.data);
    expect(drawn(marked)).toEqual(drawn(plain));
  });

  it("imports a file without collision byte for byte as before, with the generated hull", async () => {
    const bytes = sceneGlb([ROCK]);
    const model = (await importRock(bytes)).find((result) => result.type === "Model")!;
    expect(model.chunks[0]!.data).toEqual(bytes);
    expect(normalizeModelPayload(model.payload).simpleColliders).toMatchObject([{ kind: "generated", name: "Generated Collision" }]);
  });

  it("imports the collision a changed file holds, at the Model Import Default Scale of that import", async () => {
    const rock = (half: number, extraNodes: FixtureNode[] = []) =>
      sceneGlb([ROCK, { name: "UBX_Rock", mesh: boxMesh([half, 1, 1]) }, ...extraNodes]);
    const first = modelOf(await importRock(rock(1), 100)).payload.simpleColliders;
    const again = modelOf(await importRock(rock(3, [{ name: "USP_Rock", mesh: capsuleMesh(1, 0) }]), 10)).payload.simpleColliders;
    expect(first.map(({ kind, halfExtents }) => [kind, halfExtents?.x])).toEqual([["box", 100]]);
    expect(again.map(({ kind, halfExtents }) => [kind, halfExtents?.x])).toEqual([["box", 30], ["sphere", undefined]]);
  });
});
