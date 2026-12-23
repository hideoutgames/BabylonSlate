import { encodeGlbJsonBin } from "../importers/glb-parse";

export type FixtureMesh = { positions: number[]; indices: number[] };

export type FixtureNode = {
  name?: string;
  /** Adds a mesh of this geometry, named `meshName`, with glTF material `material`. */
  mesh?: FixtureMesh;
  meshName?: string;
  material?: number;
  /** Indices into the node list; a node no other lists is a root of the scene. */
  children?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  extensions?: Record<string, unknown>;
  extras?: Record<string, unknown>;
  /** A clip of one second moves the node by this much. */
  swing?: number[];
};

/** A box's 8 corners and 12 triangles, `half` metres from `center`. */
export function boxMesh(half: [number, number, number], center: [number, number, number] = [0, 0, 0]): FixtureMesh {
  const corner = [-1, -1, -1, 1, -1, -1, 1, 1, -1, -1, 1, -1, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1];
  return {
    positions: corner.map((side, i) => side * half[i % 3]! + center[i % 3]!),
    // Counter-clockwise from outside, as glTF front faces are.
    indices: [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5, 3, 7, 6, 3, 6, 2, 0, 1, 5, 0, 5, 4],
  };
}

/** A capsule along Y around the origin: `halfHeight` from the centre to each cap's centre. With 0 it is a sphere. */
export function capsuleMesh(radius: number, halfHeight: number): FixtureMesh {
  const segments = 12;
  const rows = [-90, -60, -30, 0, 0, 30, 60, 90].map((degrees, row) => ({
    y: Math.sin((degrees / 180) * Math.PI) * radius + (row < 4 ? -halfHeight : halfHeight),
    r: Math.cos((degrees / 180) * Math.PI) * radius,
  }));
  const positions = rows.flatMap(({ y, r }) => Array.from({ length: segments }, (_, i) => {
    const angle = (i / segments) * Math.PI * 2;
    return [Math.cos(angle) * r, y, Math.sin(angle) * r];
  }).flat());
  const indices: number[] = [];
  for (let row = 0; row + 1 < rows.length; row++) {
    for (let i = 0; i < segments; i++) {
      const a = row * segments + i, b = row * segments + (i + 1) % segments;
      indices.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
  return { positions, indices };
}

/** `mesh` with every vertex moved through `turn`, as a tool that applies an object's rotation to its data leaves it. */
export function turnedMesh(mesh: FixtureMesh, turn: (x: number, y: number, z: number) => [number, number, number]): FixtureMesh {
  const positions = Array.from({ length: mesh.positions.length / 3 }, (_, i) =>
    turn(mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!)).flat();
  return { positions, indices: mesh.indices };
}

/** Meshes in one, every triangle with vertices of its own, as Tile3D and flat shading write them. */
export function joinedMesh(...meshes: readonly FixtureMesh[]): FixtureMesh {
  const positions = meshes.flatMap((mesh) => mesh.indices.flatMap((index) => mesh.positions.slice(index * 3, index * 3 + 3)));
  return { positions, indices: Array.from({ length: positions.length / 3 }, (_, i) => i) };
}

/**
 * A tower whose arm a clip swings, with collision as Tile3D writes it, in metres. "Walls Collision", `convex`: the tower,
 * a low wall that touches it and a wall apart. "Arch Collision", `mesh`: two posts and a lintel around an opening 1 m
 * wide and 2 m high. "Arm Collision", `convex`, is a child of the arm. Without `collision`, the same file has none.
 */
export function towerGlb({ collision = true } = {}): Uint8Array {
  const block = (x: number, y: number, z: number, toX: number, toY: number, toZ: number) =>
    boxMesh([(toX - x) / 2, (toY - y) / 2, (toZ - z) / 2], [(x + toX) / 2, (y + toY) / 2, (z + toZ) / 2]);
  const nodes: FixtureNode[] = [
    { name: "Tower", mesh: joinedMesh(block(-1, 0, -1, 1, 4, 1)), material: 0, children: [1] },
    { name: "Arm", mesh: joinedMesh(block(0, 0, -0.5, 2, 0.5, 0.5)), material: 0, translation: [1, 3, 0], swing: [0, 1, 0] },
  ];
  if (collision) {
    nodes[0]!.children!.push(2, 3);
    nodes[1]!.children = [4];
    nodes.push(
      {
        name: "Walls Collision", extras: { collision: "convex" }, material: 1,
        mesh: joinedMesh(block(-1, 0, -1, 1, 4, 1), block(-1, 0, 1, 0, 1, 3), block(-4, 0, -1, -3, 2, 1)),
      },
      {
        name: "Arch Collision", extras: { collision: "mesh" }, material: 1,
        mesh: joinedMesh(block(4, 0, 0, 5, 2, 1), block(6, 0, 0, 7, 2, 1), block(4, 2, 0, 7, 3, 1)),
      },
      { name: "Arm Collision", extras: { collision: "convex" }, material: 1, mesh: joinedMesh(block(0, 0, -0.5, 2, 1, 0.5)) },
    );
  }
  return sceneGlb(nodes, { materials: [{ name: "Sheet" }, ...(collision ? [{ name: "Collision Green", alphaMode: "BLEND" }] : [])] });
}

/** A GLB of `nodes`, one glTF mesh each; `extra` adds or replaces top-level JSON properties. */
export function sceneGlb(nodes: readonly FixtureNode[], extra: Record<string, unknown> = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const bufferViews: unknown[] = [];
  const accessors: unknown[] = [];
  const meshes: unknown[] = [];
  const view = (data: Float32Array | Uint32Array) => {
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.byteLength });
    chunks.push(new Uint8Array(data.buffer));
    length += data.byteLength;
    return bufferViews.length - 1;
  };
  const jsonNodes = nodes.map(({ mesh, meshName, material, swing: _swing, ...node }) => {
    if (!mesh) return node;
    const axis = (i: number) => mesh.positions.filter((_, at) => at % 3 === i);
    accessors.push({
      bufferView: view(Float32Array.from(mesh.positions)), componentType: 5126, count: mesh.positions.length / 3, type: "VEC3",
      min: [0, 1, 2].map((i) => Math.min(...axis(i))), max: [0, 1, 2].map((i) => Math.max(...axis(i))),
    }, { bufferView: view(Uint32Array.from(mesh.indices)), componentType: 5125, count: mesh.indices.length, type: "SCALAR" });
    meshes.push({
      ...(meshName ? { name: meshName } : {}),
      primitives: [{ attributes: { POSITION: accessors.length - 2 }, indices: accessors.length - 1, ...(material === undefined ? {} : { material }) }],
    });
    return { ...node, mesh: meshes.length - 1 };
  });
  const samplers: unknown[] = [];
  const channels: unknown[] = [];
  nodes.forEach(({ swing, translation = [0, 0, 0] }, node) => {
    if (!swing) return;
    accessors.push(
      { bufferView: view(Float32Array.of(0, 1)), componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
      { bufferView: view(Float32Array.from([...translation, ...translation.map((from, i) => from + swing[i]!)])), componentType: 5126, count: 2, type: "VEC3" },
    );
    channels.push({ sampler: samplers.length, target: { node, path: "translation" } });
    samplers.push({ input: accessors.length - 2, output: accessors.length - 1 });
  });
  const bin = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    bin.set(chunk, at);
    at += chunk.byteLength;
  }
  const children = new Set(nodes.flatMap((node) => node.children ?? []));
  return encodeGlbJsonBin({
    asset: { version: "2.0" },
    buffers: [{ byteLength: length }], bufferViews, accessors, meshes,
    nodes: jsonNodes,
    scenes: [{ nodes: nodes.map((_, i) => i).filter((i) => !children.has(i)) }],
    scene: 0,
    ...(channels.length > 0 ? { animations: [{ name: "Swing", samplers, channels }] } : {}),
    ...extra,
  }, bin);
}
