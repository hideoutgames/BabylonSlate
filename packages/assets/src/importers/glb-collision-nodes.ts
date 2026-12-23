import { gltfCollisionKind, readGltfCollisionNodes, type GltfCollisionNode } from "../glb-geometry";
import { encodeGlbJsonBin, splitGlbJsonBin } from "./glb-parse";

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" ? (value as JsonRecord) : {};
}

/** The entries of a glTF list, by index; edits reach the list. */
function records(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.map(asRecord) : [];
}

/** Drops the entries at `gone` from `json[key]`, or the whole list when none is left, and returns where the others went. */
function dropEntries(json: JsonRecord, key: "meshes" | "materials", gone: ReadonlySet<number>): Map<number, number> {
  const places = new Map<number, number>();
  if (!Array.isArray(json[key])) return places;
  const kept = (json[key] as unknown[]).filter((_, index) => {
    if (gone.has(index)) return false;
    places.set(index, places.size);
    return true;
  });
  // glTF has no empty lists.
  if (kept.length > 0) json[key] = kept;
  else delete json[key];
  return places;
}

/** What names a material in a mesh: its primitives, and the materials `KHR_materials_variants` could swap in. */
function materialUsers(mesh: JsonRecord): JsonRecord[] {
  return records(mesh.primitives).flatMap((primitive) => [
    primitive,
    ...records(asRecord(asRecord(primitive.extensions).KHR_materials_variants).mappings),
  ]);
}

/** The indices only `gone` names, of those that `gone` and `kept` name. */
function onlyIn(gone: Iterable<unknown>, kept: Iterable<unknown>): Set<number> {
  const shared = new Set(kept);
  return new Set([...gone].filter((index): index is number => typeof index === "number" && !shared.has(index)));
}

/**
 * Edits `json` as if its collision nodes had never been in the file: their meshes go, with the materials nothing else
 * draws with, and the nodes themselves unless something still hangs from or moves them, which leaves an empty one. A
 * node keeps its index, because clips and skins name nodes too. Their geometry stays in the binary chunk, unread.
 */
function dropCollisionNodes(json: JsonRecord): void {
  const nodes = records(json.nodes);
  const isCollision = nodes.map((node) => gltfCollisionKind(node) !== null);
  const meshesOf = (collision: boolean) =>
    nodes.filter((_, index) => isCollision[index] === collision).map((node) => node.mesh);
  const goneMeshes = onlyIn(meshesOf(true), meshesOf(false));
  const needed = new Set<unknown>([
    ...records(json.animations).flatMap((clip) => records(clip.channels).map((channel) => asRecord(channel.target).node)),
    ...records(json.skins).flatMap((skin) => [skin.skeleton, ...(Array.isArray(skin.joints) ? skin.joints : [])]),
  ]);
  const loose = new Set<unknown>();
  for (const [index, node] of nodes.entries()) {
    if (!isCollision[index]) continue;
    delete node.mesh;
    delete node.skin;
    delete node.weights;
    const isParent = Array.isArray(node.children) && node.children.length > 0;
    if (!isParent && !needed.has(index)) loose.add(index);
  }
  const unlink = (owner: JsonRecord, key: "children" | "nodes") => {
    if (!Array.isArray(owner[key])) return;
    const left = owner[key].filter((index) => !loose.has(index));
    if (left.length > 0) owner[key] = left;
    else delete owner[key];
  };
  for (const node of nodes) unlink(node, "children");
  for (const scene of records(json.scenes)) unlink(scene, "nodes");

  const meshes = records(json.meshes);
  const materialsOf = (gone: boolean) =>
    meshes.filter((_, index) => goneMeshes.has(index) === gone).flatMap(materialUsers).map((user) => user.material);
  const goneMaterials = onlyIn(materialsOf(true), materialsOf(false));
  const meshPlaces = dropEntries(json, "meshes", goneMeshes);
  for (const node of nodes) if (typeof node.mesh === "number") node.mesh = meshPlaces.get(node.mesh) ?? node.mesh;
  const materialPlaces = dropEntries(json, "materials", goneMaterials);
  for (const user of records(json.meshes).flatMap(materialUsers)) {
    if (typeof user.material === "number") user.material = materialPlaces.get(user.material) ?? user.material;
  }
}

/**
 * Takes the collision nodes ({@link gltfCollisionKind}) out of a GLB: `bytes` is the file without them, which is what a
 * Model stores, so nothing that draws, measures or counts it ever meets them. A file without any comes back as it is.
 * `nodes` is empty too when their geometry cannot be read. Meshopt data needs `gltfGeometryDecodersReady` first.
 */
export function takeGltfCollisionNodes(
  bytes: Uint8Array,
  importScale: number,
): { bytes: Uint8Array; nodes: GltfCollisionNode[] } {
  const split = splitGlbJsonBin(bytes);
  if (!split || !records(split.json.nodes).some((node) => gltfCollisionKind(node))) return { bytes, nodes: [] };
  const nodes = readGltfCollisionNodes(split.json, split.bin, importScale);
  dropCollisionNodes(split.json);
  return { bytes: encodeGlbJsonBin(split.json, split.bin), nodes };
}
