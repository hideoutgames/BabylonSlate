import { describe, expect, it } from "vitest";
import { extractGltfCollisionMesh } from "../glb-geometry";
import { normalizeModelPayload } from "../model-payload";
import type { ModelSimpleCollider } from "../simple-collision";
import { archFaces, boxFaces, buildCollisionGlb, towerWithCollisions, type FixtureNode } from "../test-support/collision-gltf";
import { takeGltfCollisionNodes } from "./glb-collision-nodes";
import { encodeGlbJsonBin, splitGlbJsonBin } from "./glb-parse";
import { importModel } from "./model";
import type { ImportResult } from "./types";

const importGlb = (bytes: Uint8Array) => importModel(bytes, { fileName: "Tower.glb", existingGuids: new Set() });
const modelOf = (results: ImportResult[]) => results.find((result) => result.type === "Model")!;
const collidersOf = (results: ImportResult[]) => normalizeModelPayload(modelOf(results).payload).simpleColliders;
const sourceOf = (results: ImportResult[]) => modelOf(results).chunks.find((chunk) => chunk.id === "source")!.data;

/** Each collider as "name: kind, smallest corner to largest corner, corners", in world units. */
function describeColliders(colliders: ModelSimpleCollider[]): string[] {
  return colliders.map(({ name, kind, position, points }) => {
    const reach = (pick: (...values: number[]) => number) => (["x", "y", "z"] as const)
      .map((axis, i) => Math.round(pick(...points!.map((point) => point[axis])) + position[i]!) + 0).join(" ");
    return `${name}: ${kind}, ${reach(Math.min)} to ${reach(Math.max)}, ${points!.length}`;
  });
}

/** The results without what differs between any two imports of one file (guids), or on purpose (source and colliders). */
function comparable(results: ImportResult[]): unknown {
  const { simpleColliders: _colliders, ...payload } = modelOf(results).payload;
  void _colliders;
  const text = JSON.stringify(results.map((result) => ({ ...result, chunks: result.type === "Model" ? [] : result.chunks, ...(result.type === "Model" ? { payload } : {}) })));
  return JSON.parse(results.reduce((all, result, index) => all.replaceAll(result.guid, `guid ${index}`), text));
}

describe("importing a model with collision nodes", () => {
  it("makes a hull for every solid of a convex node and triangles of one with a dent, each where its node is at rest", async () => {
    const colliders = collidersOf(await importGlb(buildCollisionGlb(towerWithCollisions())));
    // Metres become centimetres, and the file's X is mirrored as it is for the drawn mesh.
    expect(describeColliders(colliders)).toEqual([
      "Arm Collision: generated, -300 300 -50 to -100 400 50, 8",
      "Walls Collision Part 1: generated, -100 0 -100 to 100 400 100, 8",
      "Walls Collision Part 2: generated, 0 0 100 to 100 100 300, 8",
      "Walls Collision Part 3: generated, 300 0 -100 to 400 200 100, 8",
      "Arch Collision: mesh, -700 0 0 to -400 300 100, 16",
    ]);
    expect(colliders.at(-1)!.indices).toHaveLength(28 * 3);
    // Each stands in the middle of its shape, so it can be moved and turned from there.
    expect(colliders[0]!.position).toEqual([-200, 350, 0]);
  });

  it("imports everything else as from the file without them", async () => {
    const withNodes = await importGlb(buildCollisionGlb(towerWithCollisions()));
    const without = await importGlb(buildCollisionGlb(towerWithCollisions(), { collisions: false }));
    expect(collidersOf(without).map(({ name }) => name)).toEqual(["Generated Collision"]);
    // Materials and slots, the clip, no Skeleton for an arm with a collision, Auto LOD and the occluder.
    expect(withNodes.map(({ type }) => type)).toEqual(["Model", "Material", "Animation"]);
    expect(comparable(withNodes)).toEqual(comparable(without));
    // Every reader of the stored file finds the drawn triangles only: complex collision, bounds, LODs and thumbnails.
    expect(extractGltfCollisionMesh(sourceOf(withNodes))).toEqual(extractGltfCollisionMesh(sourceOf(without)));
    const { json } = splitGlbJsonBin(sourceOf(withNodes))!, plain = splitGlbJsonBin(sourceOf(without))!.json;
    expect([json.scenes, json.materials, (json.meshes as unknown[]).length]).toEqual([plain.scenes, plain.materials, 2]);
    expect((json.nodes as unknown[]).slice(0, 2)).toEqual(plain.nodes);
  });

  it("gives a rigged model its colliders too, which has none otherwise", async () => {
    const rigged: FixtureNode[] = [{
      name: "Robot",
      faces: boxFaces([-1, 0, -1], [1, 2, 1]),
      children: ["Left", "Right"].map((name, i) => ({
        name, translation: [i * 4 - 2, 1, 0], swing: [0, 1, 0], faces: boxFaces([0, 0, 0], [1, 1, 1]),
        children: [{ name: `${name} Collision`, collision: "convex", faces: boxFaces([0, 0, 0], [1, 1, 1]) }],
      })),
    }];
    const without = await importGlb(buildCollisionGlb(rigged, { collisions: false }));
    expect(without.some(({ type }) => type === "Skeleton")).toBe(true);
    expect(collidersOf(without)).toEqual([]);
    const withNodes = await importGlb(buildCollisionGlb(rigged));
    expect(comparable(withNodes)).toEqual(comparable(without));
    expect(describeColliders(collidersOf(withNodes))).toEqual([
      "Left Collision: generated, 100 100 0 to 200 200 100, 8",
      "Right Collision: generated, -300 100 0 to -200 200 100, 8",
    ]);
  });

  it("imports a file with nothing but collisions as a Model that draws nothing", async () => {
    const border = buildCollisionGlb([{ name: "Border Collision", collision: "convex", faces: boxFaces([0, 0, 0], [1, 1, 1]) }]);
    const results = await importGlb(border);
    expect(results.map(({ type }) => type)).toEqual(["Model"]);
    expect(modelOf(results).payload).toMatchObject({ materialSlots: [], occluder: null });
    expect(describeColliders(collidersOf(results))).toEqual(["Border Collision: generated, -100 0 0 to 0 100 100, 8"]);
    expect(extractGltfCollisionMesh(sourceOf(results))).toBeNull();
  });

  it("follows turned, scaled and mirrored nodes", async () => {
    const half = Math.SQRT1_2;
    // Two boxes that touch, so a mirrored node that turned them inside out would join them.
    const steps = [...boxFaces([0, 0, 0], [1, 1, 1]), ...boxFaces([1, 0, 0], [2, 2, 1])];
    const results = await importGlb(buildCollisionGlb([
      { name: "Turned", collision: "convex", rotation: [0, half, 0, half], scale: [2, 1, 1], faces: boxFaces([0, 0, 0], [1, 1, 3]) },
      { name: "Mirrored", collision: "convex", scale: [-1, 1, 1], translation: [10, 0, 0], faces: steps },
    ]));
    expect(describeColliders(collidersOf(results))).toEqual([
      "Turned: generated, -300 0 -200 to 0 100 0, 8",
      "Mirrored Part 1: generated, -1000 0 0 to -900 100 100, 8",
      "Mirrored Part 2: generated, -900 0 0 to -800 200 100, 8",
    ]);
  });

  it("keeps the Generated Collision when the nodes' geometry cannot be read, and still draws none of them", async () => {
    const { json, bin } = splitGlbJsonBin(buildCollisionGlb(towerWithCollisions()))!;
    const nodes = json.nodes as Array<{ name: string; mesh?: number }>;
    const mesh = (json.meshes as Array<{ primitives: Array<{ attributes: { POSITION: number } }> }>)[nodes.find(({ name }) => name === "Arch Collision")!.mesh!]!;
    // The arch claims points past the end of the file.
    (json.accessors as Array<{ count: number }>)[mesh.primitives[0]!.attributes.POSITION]!.count = 1_000_000;
    const results = await importGlb(encodeGlbJsonBin(json, bin));
    expect(collidersOf(results).map(({ name, kind }) => [name, kind])).toEqual([["Generated Collision", "generated"]]);
    expect(modelOf(results).payload.materialSlots).toHaveLength(1);
  });

  it("draws a node whose note says anything else", async () => {
    const { json, bin } = splitGlbJsonBin(buildCollisionGlb([{ name: "Wall", collision: "mesh", faces: archFaces(0) }]))!;
    for (const extras of [{ collision: "box" }, { collision: true }, { kind: "object" }, null]) {
      (json.nodes as Array<{ extras: unknown }>)[0]!.extras = extras;
      const results = await importGlb(encodeGlbJsonBin(json, bin));
      expect(collidersOf(results).map(({ name }) => name), JSON.stringify(extras)).toEqual(["Generated Collision"]);
      expect(modelOf(results).payload.materialSlots, JSON.stringify(extras)).toHaveLength(1);
    }
  });
});

describe("takeGltfCollisionNodes", () => {
  it("returns a file without collision nodes as it is", () => {
    const glb = buildCollisionGlb(towerWithCollisions(), { collisions: false });
    const taken = takeGltfCollisionNodes(glb, 1);
    expect(taken.bytes).toBe(glb);
    expect(taken.nodes).toEqual([]);
  });

  it("leaves what others still use: a shared mesh, its material, and the places of all others", () => {
    const mesh = (material: number, extensions?: unknown) => ({ primitives: [{ attributes: { POSITION: 0 }, material, ...(extensions ? { extensions } : {}) }] });
    const variants = { KHR_materials_variants: { mappings: [{ material: 3, variants: [0] }] } };
    const collision = { extras: { collision: "convex" } };
    const glb = encodeGlbJsonBin({
      asset: { version: "2.0" },
      scenes: [{ nodes: [0, 2, 4, 5] }],
      nodes: [
        { name: "Wall", mesh: 0, children: [1] },
        { name: "Wall Collision", mesh: 0, ...collision },
        { name: "Post Collision", mesh: 1, ...collision },
        { name: "Lamp", mesh: 2 },
        { name: "Hook Collision", mesh: 1, children: [3], ...collision },
        { name: "Gate Collision", mesh: 1, ...collision },
      ],
      meshes: [mesh(1), mesh(0), mesh(2, variants)],
      materials: [{ name: "Collision Green" }, { name: "Brick" }, { name: "Glass" }, { name: "Dark Glass" }],
      animations: [{ channels: [{ sampler: 0, target: { node: 5, path: "translation" } }], samplers: [] }],
      accessors: [],
    }, new Uint8Array(4));
    const { json } = splitGlbJsonBin(takeGltfCollisionNodes(glb, 1).bytes)!;
    // The lamp hangs from the hook and the clip moves the gate, so both stay as empty nodes.
    expect(json.scenes).toEqual([{ nodes: [0, 4, 5] }]);
    expect(json.nodes).toEqual([
      { name: "Wall", mesh: 0 },
      { name: "Wall Collision", ...collision },
      { name: "Post Collision", ...collision },
      { name: "Lamp", mesh: 1 },
      { name: "Hook Collision", children: [3], ...collision },
      { name: "Gate Collision", ...collision },
    ]);
    expect(json.materials).toEqual([{ name: "Brick" }, { name: "Glass" }, { name: "Dark Glass" }]);
    expect(json.meshes).toEqual([mesh(0), mesh(1, { KHR_materials_variants: { mappings: [{ material: 2, variants: [0] }] } })]);
  });
});
