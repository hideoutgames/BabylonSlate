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
  const jsonNodes = nodes.map(({ mesh, meshName, material, ...node }) => {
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
    ...extra,
  }, bin);
}
