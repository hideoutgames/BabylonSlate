import { concatBytes, encodeGlbJsonBin, splitGlbJsonBin } from "@haptic/assets";

/** A solid between the doorway's front and back: its outline, counterclockwise from the front, and convex quads that fill it. */
interface Slab {
  outline: ReadonlyArray<readonly [x: number, y: number]>;
  quads: ReadonlyArray<readonly [number, number, number, number]>;
}

const post = (left: number, right: number): Slab => ({
  outline: [[left, 0], [right, 0], [right, 0.6], [left, 0.6]],
  quads: [[0, 1, 2, 3]],
});

/** Where the doorway stands in its file, in metres. */
const BACK = 0.3;
const FRONT = 0.7;

/**
 * The Holiday Pack doorway's collisions, in numbers taken from its posts and lintel: a "convex" node of two solids, one
 * for each post, and a "mesh" node of one with a dent, the upper part of the opening.
 */
const DOORWAY_COLLISIONS: ReadonlyArray<{ name: string; collision: "convex" | "mesh"; slabs: readonly Slab[] }> = [
  { name: "Posts Collision", collision: "convex", slabs: [post(-0.5, -0.25), post(0.25, 0.5)] },
  {
    name: "Lintel Collision",
    collision: "mesh",
    slabs: [{
      outline: [[-0.5, 0.6], [-0.25, 0.6], [-0.25, 0.8], [0.25, 0.8], [0.25, 0.6], [0.5, 0.6], [0.5, 1], [-0.5, 1]],
      quads: [[0, 1, 2, 7], [2, 3, 6, 7], [3, 4, 5, 6]],
    }],
  },
];

/** The slabs' closed surface: every quad faces out and has points of its own, as modelling tools write them. */
function surfaceOf(slabs: readonly Slab[]): { positions: Float32Array; indices: Uint16Array } {
  const quads = slabs.flatMap(({ outline, quads: fill }) => {
    const at = (corner: number, z: number) => [...outline[corner % outline.length]!, z];
    return [
      ...fill.map((quad) => quad.map((corner) => at(corner, FRONT))),
      ...fill.map((quad) => [...quad].reverse().map((corner) => at(corner, BACK))),
      ...outline.map((_, i) => [at(i, FRONT), at(i, BACK), at(i + 1, BACK), at(i + 1, FRONT)]),
    ];
  });
  return {
    positions: new Float32Array(quads.flat(2)),
    indices: new Uint16Array(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner))),
  };
}

/** The doorway's GLB with its collisions as nodes, which the import turns into the Model's colliders and never draws. */
export function addDoorwayCollisions(glb: Uint8Array): Uint8Array {
  const split = splitGlbJsonBin(glb);
  if (!split) throw new Error("FeatureTest cabin-doorway is not a GLB.");
  const json = split.json as Record<"nodes" | "meshes" | "accessors" | "bufferViews" | "buffers", object[]> & { scenes: Array<{ nodes: number[] }> };
  let bin = split.bin;
  const add = (values: Float32Array | Uint16Array, accessor: object): number => {
    // Every accessor starts at a multiple of four bytes.
    const byteOffset = Math.ceil(bin.byteLength / 4) * 4;
    bin = concatBytes([bin, new Uint8Array(byteOffset - bin.byteLength), new Uint8Array(values.buffer)]);
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: values.byteLength });
    return json.accessors.push({ bufferView: json.bufferViews.length - 1, ...accessor }) - 1;
  };
  for (const { name, collision, slabs } of DOORWAY_COLLISIONS) {
    const { positions, indices } = surfaceOf(slabs);
    const axis = (at: number) => Array.from(positions).filter((_, i) => i % 3 === at);
    const reach = (pick: (...values: number[]) => number) => [0, 1, 2].map((at) => pick(...axis(at)));
    const position = add(positions, { componentType: 5126, count: positions.length / 3, type: "VEC3", min: reach(Math.min), max: reach(Math.max) });
    const index = add(indices, { componentType: 5123, count: indices.length, type: "SCALAR" });
    const mesh = json.meshes.push({ name, primitives: [{ attributes: { POSITION: position }, indices: index }] }) - 1;
    json.scenes[0]!.nodes.push(json.nodes.push({ name, mesh, extras: { collision } }) - 1);
  }
  json.buffers = [{ byteLength: bin.byteLength }];
  return encodeGlbJsonBin(json, bin);
}
