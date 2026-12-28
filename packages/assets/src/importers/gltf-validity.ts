import { splitGlbJsonBin } from "./glb-parse";

type Json = Record<string, unknown>;

const asRecord = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const asList = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

const GLB_MAGIC = 0x46546c67;
const COMPONENT_BYTES: Readonly<Record<number, number>> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Readonly<Record<string, number>> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

const REEXPORT = "Export it again from the app that made it.";
const damaged = (detail: string) => new Error(`The file is damaged: ${detail}. ${REEXPORT}`);

/** Says why a picked file is no glTF 2.0 at all, before anything of it is read. */
export function assertGltfFile(fileName: string, bytes: Uint8Array): void {
  let json: unknown;
  if (fileName.toLowerCase().endsWith(".gltf")) {
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw damaged("its text is not valid JSON");
    }
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength < 12 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error("The file is not a GLB or glTF model, whatever its name says.");
    if (view.getUint32(4, true) !== 2) throw oldVersion(`${view.getUint32(4, true)}.0`);
    if (view.getUint32(8, true) > bytes.byteLength) throw damaged("it ends before its data does");
    json = splitGlbJsonBin(bytes)?.json;
    if (!json) throw damaged("it holds no valid JSON");
  }
  const { asset } = asRecord(json);
  const { version, minVersion } = asRecord(asset);
  if (typeof version !== "string") throw new Error("The file is not glTF: it names no glTF version.");
  if (!/^2\./.test(version)) throw oldVersion(version);
  if (typeof minVersion === "string" && minVersion !== "2.0") throw oldVersion(minVersion);
}

const oldVersion = (version: string) => new Error(`The file is glTF ${version}, and Haptic reads glTF 2.0. Export it again as glTF 2.0.`);

/**
 * Refuses a file whose parts name others that are not there, or data past the end of its buffers. The loader throws on
 * them, which would fail every Scene that holds the Model.
 */
export function assertGltfParts(json: Json, bin: Uint8Array): void {
  const count = (list: string) => asList(json[list]).length;
  const check = (index: unknown, list: string, from: string) => {
    if (index === undefined) return;
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= count(list)) {
      throw damaged(`${from} names an entry of its ${list} that is not there`);
    }
  };
  for (const [at, entry] of asList(json.bufferViews).entries()) {
    const view = asRecord(entry);
    check(view.buffer ?? 0, "buffers", `buffer view ${at}`);
    // Only the binary chunk holds data; another buffer is a compressed view's empty stand-in.
    if ((view.buffer ?? 0) === 0 && Number(view.byteOffset ?? 0) + Number(view.byteLength ?? 0) > bin.byteLength) {
      throw damaged(`buffer view ${at} reads past the end of its data`);
    }
  }
  for (const [at, entry] of asList(json.accessors).entries()) {
    const accessor = asRecord(entry);
    check(accessor.bufferView, "bufferViews", `accessor ${at}`);
    if (typeof accessor.bufferView !== "number") continue;
    const view = asRecord(asList(json.bufferViews)[accessor.bufferView]);
    const element = (COMPONENT_BYTES[Number(accessor.componentType)] ?? 0) * (TYPE_COMPONENTS[String(accessor.type)] ?? 0);
    const elements = Number(accessor.count ?? 0);
    if (element === 0) throw damaged(`accessor ${at} has no known type`);
    if (elements > 0 && Number(accessor.byteOffset ?? 0) + (elements - 1) * (Number(view.byteStride ?? 0) || element) + element > Number(view.byteLength ?? 0)) {
      throw damaged(`accessor ${at} reads past the end of its data`);
    }
  }
  for (const [at, entry] of asList(json.meshes).entries()) {
    for (const part of asList(asRecord(entry).primitives)) {
      const { attributes, indices, material, targets } = asRecord(part);
      for (const values of [attributes, ...asList(targets)]) for (const accessor of Object.values(asRecord(values))) check(accessor, "accessors", `mesh ${at}`);
      check(indices, "accessors", `mesh ${at}`);
      check(material, "materials", `mesh ${at}`);
    }
  }
  const parents = new Map<number, number>();
  for (const [at, entry] of asList(json.nodes).entries()) {
    const { mesh, skin, children } = asRecord(entry);
    check(mesh, "meshes", `node ${at}`);
    check(skin, "skins", `node ${at}`);
    for (const child of asList(children)) {
      check(child, "nodes", `node ${at}`);
      parents.set(child as number, at);
    }
  }
  const settled = new Set<number>();
  for (const start of parents.keys()) {
    const path = new Set<number>();
    for (let at: number | undefined = start; at !== undefined && !settled.has(at); at = parents.get(at)) {
      if (path.has(at)) throw damaged(`node ${at} lies inside itself`);
      path.add(at);
    }
    for (const at of path) settled.add(at);
  }
  for (const entry of asList(json.scenes)) for (const node of asList(asRecord(entry).nodes)) check(node, "nodes", "a scene");
  check(json.scene, "scenes", "the file");
  for (const [at, entry] of asList(json.skins).entries()) {
    const { joints, inverseBindMatrices } = asRecord(entry);
    for (const joint of asList(joints)) check(joint, "nodes", `skin ${at}`);
    check(inverseBindMatrices, "accessors", `skin ${at}`);
  }
  for (const [at, entry] of asList(json.animations).entries()) {
    const { samplers, channels } = asRecord(entry);
    for (const sampler of asList(samplers)) for (const accessor of [asRecord(sampler).input, asRecord(sampler).output]) check(accessor, "accessors", `animation ${at}`);
    for (const channel of asList(channels)) {
      check(asRecord(asRecord(channel).target).node, "nodes", `animation ${at}`);
      if (!asList(samplers)[Number(asRecord(channel).sampler)]) throw damaged(`animation ${at} names a sampler that is not there`);
    }
  }
}
