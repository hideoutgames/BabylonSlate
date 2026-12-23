import { encodeGlbJsonBin } from "../importers/glb-parse";

/** Numeric GLB fixtures with collision nodes, written as Tile3D writes its files. Lengths are in metres. */

export type FixturePoint = [number, number, number];
/** A flat face whose corners go round counterclockwise, seen from outside. */
export type FixtureFace = FixturePoint[];

export interface FixtureNode {
  name: string;
  faces?: FixtureFace[];
  /** `extras.collision`: the node is a collision, with a see-through material of its own. */
  collision?: "convex" | "mesh";
  translation?: FixturePoint;
  rotation?: [number, number, number, number];
  scale?: FixturePoint;
  children?: FixtureNode[];
  /** A one second clip moves the node from its place by this much. */
  swing?: FixturePoint;
}

export function boxFaces([x0, y0, z0]: FixturePoint, [x1, y1, z1]: FixturePoint): FixtureFace[] {
  return [
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
    [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
  ];
}

/** An arch 3 wide, 3 high and `depth` deep with its left foot at `x`: 1 thick all round, so its opening is 1 wide and 2 high. */
export function archFaces(x: number, depth = 1): FixtureFace[] {
  const outline: Array<[number, number]> = [[0, 0], [1, 0], [1, 2], [2, 2], [2, 0], [3, 0], [3, 3], [0, 3]];
  const at = ([u, y]: [number, number], z: number): FixturePoint => [x + u, y, z];
  // The front and the back, each as three boxes' worth of quads.
  const quads: Array<[number, number, number, number]> = [[0, 1, 2, 7], [2, 3, 6, 7], [3, 4, 5, 6]];
  return [
    ...quads.map((quad) => quad.map((corner) => at(outline[corner]!, depth))),
    ...quads.map((quad) => [...quad].reverse().map((corner) => at(outline[corner]!, 0))),
    ...outline.map((from, i) => {
      const to = outline[(i + 1) % outline.length]!;
      return [at(from, depth), at(from, 0), at(to, 0), at(to, depth)];
    }),
  ];
}

const FLOAT = 5126, UNSIGNED_INT = 5125;

/** The GLB of a node tree, or with `collisions` off of the same tree without its collision nodes. */
export function buildCollisionGlb(roots: readonly FixtureNode[], { collisions = true } = {}): Uint8Array {
  const views: Record<string, unknown>[] = [], accessors: Record<string, unknown>[] = [], bin: number[] = [];
  const add = (values: Float32Array | Uint32Array, type: "SCALAR" | "VEC3", bounds = false): number => {
    const width = type === "VEC3" ? 3 : 1;
    const column = (at: number) => Array.from(values).filter((_, i) => i % width === at);
    const columns = Array.from({ length: width }, (_, at) => column(at));
    views.push({ buffer: 0, byteOffset: bin.length, byteLength: values.byteLength });
    bin.push(...new Uint8Array(values.buffer));
    accessors.push({
      bufferView: views.length - 1, componentType: values instanceof Float32Array ? FLOAT : UNSIGNED_INT, type,
      count: values.length / width,
      ...(bounds ? { min: columns.map((c) => Math.min(...c)), max: columns.map((c) => Math.max(...c)) } : {}),
    });
    return accessors.length - 1;
  };

  // Collision nodes come after all others.
  const listed: Array<{ node: FixtureNode; parent: number }> = [], shapes: Array<{ node: FixtureNode; parent: number }> = [];
  const list = (node: FixtureNode, parent: number) => {
    if (node.collision) return shapes.push({ node, parent });
    const index = listed.push({ node, parent }) - 1;
    for (const child of node.children ?? []) list(child, index);
  };
  for (const root of roots) list(root, -1);
  if (collisions) listed.push(...shapes);

  const meshes: Record<string, unknown>[] = [], channels: Record<string, unknown>[] = [], samplers: Record<string, unknown>[] = [];
  const nodes = listed.map(({ node }, index) => {
    const { name, faces, collision, translation, rotation, scale, swing } = node;
    if (faces) {
      // Every face has points of its own, as a file needs them for its normals.
      const positions = faces.flatMap((face) => face.flat());
      const normals = faces.flatMap((face) => {
        const [a, b, c] = face as [FixturePoint, FixturePoint, FixturePoint];
        const u = [0, 1, 2].map((i) => b[i]! - a[i]!) as FixturePoint, v = [0, 1, 2].map((i) => c[i]! - a[i]!) as FixturePoint;
        const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const size = Math.hypot(...n);
        return face.flatMap(() => n.map((value) => value / size));
      });
      const indices: number[] = [];
      let first = 0;
      for (const face of faces) {
        for (let i = 2; i < face.length; i++) indices.push(first, first + i - 1, first + i);
        first += face.length;
      }
      meshes.push({ name, primitives: [{
        attributes: {
          POSITION: add(new Float32Array(positions), "VEC3", true),
          NORMAL: add(new Float32Array(normals), "VEC3"),
        },
        indices: add(new Uint32Array(indices), "SCALAR"),
        material: collision ? 1 : 0,
      }] });
    }
    if (swing) {
      const rest = translation ?? [0, 0, 0];
      samplers.push({
        input: add(new Float32Array([0, 1]), "SCALAR", true),
        output: add(new Float32Array([...rest, ...rest.map((value, i) => value + swing[i]!)]), "VEC3"),
      });
      channels.push({ sampler: samplers.length - 1, target: { node: index, path: "translation" } });
    }
    const children = listed.flatMap(({ parent }, child) => (parent === index ? [child] : []));
    return {
      name,
      ...(faces ? { mesh: meshes.length - 1 } : {}),
      ...(translation ? { translation } : {}), ...(rotation ? { rotation } : {}), ...(scale ? { scale } : {}),
      ...(children.length > 0 ? { children } : {}),
      ...(collision ? { extras: { collision } } : {}),
    };
  });
  const isDrawn = listed.some(({ node }) => node.faces && !node.collision);
  const materials = [
    { name: "Sheet", pbrMetallicRoughness: { baseColorFactor: [0.6, 0.5, 0.4, 1], metallicFactor: 0 }, alphaMode: "OPAQUE" },
    ...(collisions && shapes.length > 0
      ? [{ name: "Collision Green", pbrMetallicRoughness: { baseColorFactor: [0.03, 0.57, 0.1, 0.25], metallicFactor: 0 }, alphaMode: "BLEND" }]
      : []),
  ];
  // Without a drawn mesh the see-through material is the only one.
  if (!isDrawn) {
    materials.shift();
    for (const mesh of meshes) (mesh.primitives as Array<{ material: number }>)[0]!.material = 0;
  }
  return encodeGlbJsonBin({
    asset: { version: "2.0", generator: "Tile3D" },
    scene: 0,
    scenes: [{ name: "Fixture", nodes: listed.flatMap(({ parent }, index) => (parent < 0 ? [index] : [])) }],
    nodes,
    ...(meshes.length > 0 ? { meshes } : {}),
    ...(materials.length > 0 ? { materials } : {}),
    ...(channels.length > 0 ? { animations: [{ name: "Swing", channels, samplers }] } : {}),
    accessors, bufferViews: views, buffers: [{ byteLength: bin.length }],
  }, new Uint8Array(bin));
}

/**
 * A tower with an arm that a clip swings, and three collision nodes: "Walls Collision", convex, of two boxes that touch
 * in an L and one apart; "Arch Collision", with a dent; and "Arm Collision", convex, which hangs from the arm.
 */
export function towerWithCollisions(): FixtureNode[] {
  return [{
    name: "Tower",
    faces: boxFaces([-1, 0, -1], [1, 4, 1]),
    children: [
      {
        name: "Arm",
        translation: [1, 3, 0],
        swing: [0, 1, 0],
        faces: boxFaces([0, 0, -0.5], [2, 0.5, 0.5]),
        children: [{ name: "Arm Collision", collision: "convex", faces: boxFaces([0, 0, -0.5], [2, 1, 0.5]) }],
      },
      {
        name: "Walls Collision",
        collision: "convex",
        faces: [
          ...boxFaces([-1, 0, -1], [1, 4, 1]),
          ...boxFaces([-1, 0, 1], [0, 1, 3]),
          ...boxFaces([-4, 0, -1], [-3, 2, 1]),
        ],
      },
      { name: "Arch Collision", collision: "mesh", faces: archFaces(4) },
    ],
  }];
}
