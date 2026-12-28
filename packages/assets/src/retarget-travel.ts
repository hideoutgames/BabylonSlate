import { GLTF_MAX_NODE_DEPTH } from "./import-limits";
import { multiplyMat, nodeMatrix, type Mat4 } from "./glb-geometry";
import { splitGlbJsonBin } from "./importers/glb-parse";

/** A rig's node at rest: where it stands from the Model's origin. Parents come before or after their children. */
export interface RigRestNode {
  name: string;
  /** Index of the parent, or -1. */
  parent: number;
  position: readonly [number, number, number];
}

/** A bone this small a part of its rig's height above the ground stands on it, as a root bone does. */
const ON_GROUND = 0.01;

/**
 * How many times farther a clip's bones travel on `target` than on `source`: the ratio of the heights their hips rest
 * at. The hips are the first bone both rigs have above the ground, down the branch that holds most of the bones they
 * share. Rigs without one (a door, a tail) compare how far their shared bones stand from the origin; 1 when that says nothing.
 */
export function retargetTravelRatio(source: readonly RigRestNode[], target: readonly RigRestNode[]): number {
  const targets = new Map<string, RigRestNode>();
  for (const node of target) if (!targets.has(node.name)) targets.set(node.name, node);
  const names = new Set<string>();
  const shared = source.map(({ name }) => {
    if (!name || !targets.has(name) || names.has(name)) return false;
    names.add(name);
    return true;
  });
  const top = (nodes: Iterable<RigRestNode>) => Math.max(0, ...[...nodes].filter(({ name }) => names.has(name)).map(({ position }) => position[1]));
  const sourceGround = top(source) * ON_GROUND;
  const targetGround = top(targets.values()) * ON_GROUND;

  const children = new Map<number, number[]>();
  source.forEach(({ parent }, index) => children.set(parent, [...children.get(parent) ?? [], index]));
  const weights = new Map<number, number>();
  const weigh = (index: number, depth: number): number => {
    const known = weights.get(index);
    if (known !== undefined) return known;
    const below = depth < GLTF_MAX_NODE_DEPTH ? (children.get(index) ?? []).reduce((sum, child) => sum + weigh(child, depth + 1), 0) : 0;
    const weight = below + (shared[index] ? 1 : 0);
    weights.set(index, weight);
    return weight;
  };
  for (let at = -1, depth = 0; depth <= GLTF_MAX_NODE_DEPTH; depth += 1) {
    const next = (children.get(at) ?? []).reduce<number | null>((best, child) =>
      best === null || weigh(child, depth) > weigh(best, depth) ? child : best, null);
    if (next === null || weigh(next, depth) === 0) break;
    at = next;
    if (!shared[at]) continue;
    const from = source[at]!.position[1];
    const to = targets.get(source[at]!.name)!.position[1];
    if (from > sourceGround && to > targetGround) return to / from;
  }
  let from = 0;
  let to = 0;
  source.forEach(({ name, position }, index) => {
    if (!shared[index]) return;
    from += Math.hypot(...position);
    to += Math.hypot(...targets.get(name)!.position);
  });
  return from > 0 && to > 0 ? to / from : 1;
}

/** The nodes of a GLB (or glTF JSON) file at rest, in the file's units; empty when it cannot be read. */
export function glbRestNodes(bytes: Uint8Array): RigRestNode[] {
  const json = splitGlbJsonBin(bytes)?.json;
  const nodes = (Array.isArray(json?.nodes) ? json.nodes : []).map((node) =>
    (node && typeof node === "object" ? node : {}) as Record<string, unknown>);
  const parents = nodes.map(() => -1);
  nodes.forEach(({ children }, index) => {
    for (const child of Array.isArray(children) ? children : []) {
      if (typeof child === "number" && child in parents) parents[child] = index;
    }
  });
  const worlds: Array<Mat4 | undefined> = [];
  const world = (index: number, depth = 0): Mat4 => worlds[index] ??= parents[index]! < 0 || depth > GLTF_MAX_NODE_DEPTH
    ? nodeMatrix(nodes[index]!) : multiplyMat(world(parents[index]!, depth + 1), nodeMatrix(nodes[index]!));
  return nodes.map(({ name }, index) => {
    const matrix = world(index);
    return { name: typeof name === "string" ? name : "", parent: parents[index]!, position: [matrix[12]!, matrix[13]!, matrix[14]!] };
  });
}
