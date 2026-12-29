import { accessorValues } from "../glb-geometry";
import { formatImportCount, GLTF_MAX_REPEATED_OBJECTS, importLimitError } from "../import-limits";

type Json = Record<string, unknown>;

const INSTANCING = "EXT_mesh_gpu_instancing";
const asRecord = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const asList = (value: unknown): Json[] => Array.isArray(value) ? value.map(asRecord) : [];

/** The places the extension gives, by its attribute, with the node field and the size of each. */
const PLACES = [["TRANSLATION", "translation", 3], ["ROTATION", "rotation", 4], ["SCALE", "scale", 3]] as const;

function placesOf(json: Json, bin: Uint8Array, attributes: Json, name: string): Json[] {
  const places: Json[] = [];
  let count: number | null = null;
  for (const [attribute, field, size] of PLACES) {
    const accessor = attributes[attribute];
    if (accessor === undefined) continue;
    if (typeof accessor !== "number" || !asList(json.accessors)[accessor]) throw new Error(`The file is damaged: ${name} repeats at places that are not there. Export it again from the app that made it.`);
    const values = accessorValues(json, bin, accessor, size, GLTF_MAX_REPEATED_OBJECTS);
    if (count !== null && values.length !== count * size) throw new Error(`The file is damaged: ${name} repeats a different number of times in its ${attribute.toLowerCase()}. Export it again from the app that made it.`);
    count = values.length / size;
    for (let at = 0; at < count; at++) (places[at] ??= {})[field] = unit(field, values.slice(at * size, (at + 1) * size));
  }
  return places;
}

/** A rotation stored in whole numbers is only nearly a unit quaternion, and would scale what it turns. */
function unit(field: string, value: number[]): number[] {
  const length = field === "rotation" ? Math.hypot(...value) : 1;
  return length > 0 ? value.map((entry) => entry / length) : [0, 0, 0, 1];
}

/**
 * Writes each object that the file repeats (EXT_mesh_gpu_instancing) as that many objects under it, each with the mesh,
 * so that all that reads a Model finds them where they are drawn: bounds, collision, picking and shadows. The loader
 * makes them instances of the first, which draw together. Its morph animations then play on every copy. Returns how many vertices the copies
 * have together, or null when `json` did not change.
 */
export function repeatInstancedNodes(json: Json, bin: Uint8Array): number | null {
  const nodes = asList(json.nodes);
  const copies = new Map<number, number[]>();
  const names = new Set(nodes.map((node) => node.name));
  let total = 0, vertices = 0, changed = false;
  for (const [index, node] of nodes.entries()) {
    const extensions = asRecord(node.extensions), instancing = extensions[INSTANCING];
    if (!instancing) continue;
    delete extensions[INSTANCING];
    if (Object.keys(extensions).length === 0) delete node.extensions;
    changed = true;
    // A skin's joints place its mesh, whatever its node or its copies say.
    if (typeof node.mesh !== "number" || node.skin !== undefined) continue;
    const label = typeof node.name === "string" && node.name ? node.name : `node ${index}`;
    const places = placesOf(json, bin, asRecord(asRecord(instancing).attributes), label);
    if (places.length === 0) continue;
    total += places.length;
    if (total > GLTF_MAX_REPEATED_OBJECTS) {
      throw importLimitError("The number of copies of its objects", formatImportCount(total), formatImportCount(GLTF_MAX_REPEATED_OBJECTS),
        "Split the file, or place the copies in the Scene instead.");
    }
    const { mesh, weights, extras, name } = node;
    for (const { attributes } of asList(asList(json.meshes)[mesh]?.primitives)) {
      vertices += places.length * Number(asList(json.accessors)[Number(asRecord(attributes).POSITION)]?.count ?? 0);
    }
    let number = 0;
    copies.set(index, places.map((place) => {
      let own: string | undefined;
      if (typeof name === "string" && name) {
        do own = `${name}_${++number}`; while (names.has(own));
        names.add(own);
      }
      return nodes.push({ ...(own ? { name: own } : {}), mesh, ...(weights ? { weights } : {}), ...(extras ? { extras } : {}), ...place }) - 1;
    }));
    delete node.mesh;
    delete node.weights;
    node.children = [...(Array.isArray(node.children) ? node.children : []), ...copies.get(index)!];
  }
  if (!changed) return null;
  json.nodes = nodes;
  for (const animation of asList(json.animations)) {
    if (!Array.isArray(animation.channels)) continue;
    animation.channels = asList(animation.channels).flatMap((channel) => {
      const target = asRecord(channel.target);
      const moved = target.path === "weights" ? copies.get(Number(target.node)) : undefined;
      return moved?.map((node) => ({ ...channel, target: { ...target, node } })) ?? [channel];
    });
  }
  return vertices;
}
