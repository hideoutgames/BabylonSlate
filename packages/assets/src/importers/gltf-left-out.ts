import { gltfReflectance, HIGHEST_REFLECTANCE } from "./gltf-material";
import { hasImageSignature } from "./image";
import { removeNodeMeshes } from "./gltf-collision";
import type { GlbBrowseParse } from "./glb-parse";
import type { ImportNotice } from "./types";

type Json = Record<string, unknown>;

const asRecord = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const asList = (value: unknown): Json[] => Array.isArray(value) ? value.map(asRecord) : [];
const number = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const isOn = (field: string) => (extension: Json) => number(extension[field], 0) > 0;
const isGrey = (value: unknown) => !Array.isArray(value) || value.every((entry) => entry === value[0]);
const colorIs = (value: unknown, rest: number) => !Array.isArray(value) || value.every((entry) => entry === rest);

/**
 * The material extensions Haptic's Materials do not draw, by what a person calls them, and whether an extension's
 * values change the picture: exporters write many of them with the values that do nothing.
 */
const MATERIAL_FEATURES: Readonly<Record<string, readonly [name: string, shows: (extension: Json) => boolean]>> = {
  KHR_materials_clearcoat: ["clear coat", isOn("clearcoatFactor")],
  KHR_materials_transmission: ["transmission", isOn("transmissionFactor")],
  KHR_materials_diffuse_transmission: ["diffuse transmission", isOn("diffuseTransmissionFactor")],
  KHR_materials_volume: ["volume", isOn("thicknessFactor")],
  KHR_materials_scatter: ["scattering", () => true],
  KHR_materials_volume_scatter: ["scattering", () => true],
  KHR_materials_specular: ["specular color", ({ specularColorFactor, specularColorTexture }) => !isGrey(specularColorFactor) || specularColorTexture !== undefined],
  KHR_materials_sheen: ["sheen", ({ sheenColorFactor }) => !colorIs(sheenColorFactor, 0)],
  KHR_materials_iridescence: ["iridescence", isOn("iridescenceFactor")],
  KHR_materials_anisotropy: ["anisotropy", isOn("anisotropyStrength")],
  KHR_materials_dispersion: ["dispersion", isOn("dispersion")],
  KHR_materials_diffuse_roughness: ["diffuse roughness", isOn("diffuseRoughnessFactor")],
  KHR_materials_pbrSpecularGlossiness: ["specular color", ({ specularFactor, specularGlossinessTexture }) => !isGrey(specularFactor) || specularGlossinessTexture !== undefined],
};

/** Read by the loader or by the import, or data about the file that draws nothing. */
const READ_EXTENSIONS: ReadonlySet<string> = new Set([
  "KHR_materials_unlit", "KHR_materials_emissive_strength", "KHR_materials_ior", "KHR_texture_transform", "KHR_mesh_quantization",
  "KHR_draco_mesh_compression", "EXT_meshopt_compression", "EXT_texture_webp",
  "KHR_physics_rigid_bodies", "KHR_implicit_shapes", "KHR_xmp", "KHR_xmp_json_ld",
]);
/** Left out with a message of their own below; the rest of the file imports without them. */
const REPORTED_EXTENSIONS: ReadonlySet<string> = new Set([
  ...Object.keys(MATERIAL_FEATURES), "KHR_texture_basisu", "EXT_texture_avif", "KHR_lights_punctual", "KHR_materials_variants",
  "KHR_node_visibility", "EXT_mesh_gpu_instancing", "KHR_animation_pointer", "KHR_meshopt_compression",
]);
/** What the loader takes as required (`gltf-loader.ts`); it refuses a file that requires any other. */
const LOADER_EXTENSIONS: ReadonlySet<string> = new Set([
  "KHR_materials_unlit", "KHR_texture_transform", "KHR_draco_mesh_compression", "EXT_meshopt_compression",
  "KHR_mesh_quantization", "KHR_texture_basisu", "EXT_texture_webp", "EXT_texture_avif",
]);

/**
 * Lets the loader take a file that requires extensions the import reads itself or can do without, by requiring them no
 * more; true when `json` changed. A file whose meshes need one Haptic cannot read, or that requires one it does not
 * know, does not import.
 */
export function relaxRequiredExtensions(json: Json): boolean {
  const required = Array.isArray(json.extensionsRequired) ? json.extensionsRequired.map(String) : [];
  if (required.includes("KHR_meshopt_compression")) {
    throw new Error("Its meshes are compressed with KHR_meshopt_compression, which Haptic cannot read. Export it with EXT_meshopt_compression, or without mesh compression.");
  }
  const unknown = required.filter((name) => !READ_EXTENSIONS.has(name) && !REPORTED_EXTENSIONS.has(name));
  if (unknown.length > 0) {
    throw new Error(`It can only be read with ${listed(unknown)}, which Haptic does not support. Export it without ${unknown.length === 1 ? "it" : "them"}.`);
  }
  const kept = required.filter((name) => LOADER_EXTENSIONS.has(name));
  if (kept.length === required.length) return false;
  if (kept.length > 0) json.extensionsRequired = kept;
  else delete json.extensionsRequired;
  return true;
}

/** The nodes whose visibility an animation changes (KHR_animation_pointer). */
function shownByClips(json: Json): Set<number> {
  return new Set(asList(json.animations).flatMap((animation) => asList(animation.channels)).flatMap(({ target }) => {
    const { pointer } = asRecord(asRecord(asRecord(target).extensions).KHR_animation_pointer);
    const [, index] = /^\/nodes\/(\d+)\/extensions\/KHR_node_visibility\/visible$/.exec(String(pointer)) ?? [];
    return index === undefined ? [] : [Number(index)];
  }));
}

/**
 * Takes the meshes of the nodes that the file hides (KHR_node_visibility) out of it, theirs and those under them, so that
 * nothing draws them or collides with them; true when there were any. A node that an animation shows keeps its mesh.
 */
export function takeHiddenMeshes(json: Json): boolean {
  const nodes = asList(json.nodes), animated = shownByClips(json);
  const hidden = new Set<number>();
  const hide = (index: number) => {
    if (hidden.has(index) || !nodes[index]) return;
    hidden.add(index);
    const { children } = nodes[index];
    if (Array.isArray(children)) for (const child of children) hide(Number(child));
  };
  for (const [index, node] of nodes.entries()) {
    if (asRecord(asRecord(node.extensions).KHR_node_visibility).visible === false && !animated.has(index)) hide(index);
  }
  const drawn = [...hidden].filter((index) => typeof nodes[index]!.mesh === "number");
  if (drawn.length > 0) removeNodeMeshes(json, drawn);
  return drawn.length > 0;
}

const MAX_NAMES = 5;

/** `a, b and c`, with a count in place of the names after the fifth. */
function listed(names: readonly string[]): string {
  const shown = names.length > MAX_NAMES ? [...names.slice(0, MAX_NAMES), `${names.length - MAX_NAMES} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)!}`;
}

const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What `json` holds that its Model, as `browse` reads it, goes without: a sentence or two for each kind of thing. */
export function gltfLeftOutNotices(json: Json, browse: GlbBrowseParse, playedClips: ReadonlySet<number>, emptySlots: ReadonlySet<number>): ImportNotice[] {
  const messages: string[] = [];
  const nodes = asList(json.nodes), extensionsOf = (entry: Json) => asRecord(entry.extensions);

  const objects = [
    counted(asList(json.cameras).length, "camera"),
    counted(nodes.filter((node) => extensionsOf(node).KHR_lights_punctual).length, "light"),
    counted(Math.max(asList(json.scenes).length - 1, 0), "other scene"),
  ].filter((entry) => !entry.startsWith("0 "));
  const aside: ImportNotice[] = objects.length > 0 ? [{ quiet: true, message: `Imported without ${listed(objects)}: a Model holds the meshes of one scene.` }] : [];

  const parts = asList(json.meshes).flatMap((mesh) => asList(mesh.primitives));
  const undrawn = parts.filter(({ mode }) => typeof mode === "number" && mode < 4).length;
  if (undrawn > 0) messages.push(`Imported without ${counted(undrawn, "mesh part")} made of points or lines, which Haptic does not draw.`);

  const materials = asList(json.materials);
  // A file without any material gets one for all its meshes.
  const bare = materials.length > 0 ? parts.filter(({ mode, material }) => material === undefined && !(typeof mode === "number" && mode < 4)).length : 0;
  if (bare > 0) messages.push(`${counted(bare, "mesh part")} ${bare === 1 ? "has" : "have"} no material in the file and ${bare === 1 ? "draws" : "draw"} the grey checker.`);
  const features = new Set<string>(), plain = new Set<string>();
  for (const [index, material] of materials.entries()) {
    const { metallicFactor, metallicRoughnessTexture } = asRecord(material.pbrMetallicRoughness);
    // A metal reflects its base color, whatever else the file says of its reflection.
    const isMetal = metallicRoughnessTexture === undefined && number(metallicFactor, 1) === 1 && material.pbrMetallicRoughness !== undefined;
    const missing = Object.entries(extensionsOf(material)).flatMap(([name, extension]) => {
      // A material with both colors draws with its metallic-roughness ones, and nothing of these is missing.
      if (name === "KHR_materials_pbrSpecularGlossiness" && material.pbrMetallicRoughness !== undefined) return [];
      if (name === "KHR_materials_specular" && isMetal) return [];
      const feature = MATERIAL_FEATURES[name];
      return feature?.[1](asRecord(extension)) ? [feature[0]] : [];
    });
    if (!isMetal && gltfReflectance(material) > HIGHEST_REFLECTANCE) missing.push(`reflection of more than ${HIGHEST_REFLECTANCE * 100}% on a non-metal`);
    for (const name of missing) {
      features.add(name);
      plain.add(browse.materials[index]!.name);
    }
  }
  if (features.size > 0) messages.push(`Haptic's Materials have no ${listed([...features]).replace(/ and ([^,]*)$/, " or $1")}: ${listed([...plain])} ${plain.size === 1 ? "draws" : "draw"} without.`);
  const variants = asList(asRecord(extensionsOf(json).KHR_materials_variants).variants).length;
  if (variants > 0) messages.push(`Imported without its ${counted(variants, "material variant")}: each mesh has its default material.`);

  const unread = unreadTextures(json, browse);
  if (unread.length > 0) messages.push(unreadTexturesNotice(unread));
  const farUvs = browse.materials.flatMap(({ name }, index) => emptySlots.has(index) ? [name] : []);
  if (farUvs.length > 0) messages.push(`${listed(farUvs)} ${farUvs.length === 1 ? "reads" : "read"} a texture on a third or later UV set, which Haptic does not have. The material slot is left empty.`);

  const shown = [...shownByClips(json)].filter((index) => asRecord(extensionsOf(nodes[index] ?? {}).KHR_node_visibility).visible === false).length;
  if (shown > 0) messages.push(`${counted(shown, "object")} that an animation shows and hides ${shown === 1 ? "is" : "are"} always drawn.`);
  const instanced = nodes.filter((node) => extensionsOf(node).EXT_mesh_gpu_instancing).length;
  if (instanced > 0) messages.push(`${counted(instanced, "object")} that the file repeats with EXT_mesh_gpu_instancing ${instanced === 1 ? "is" : "are"} drawn once.`);

  const still = asList(json.animations).flatMap((animation, index) => !playedClips.has(index) &&
    asList(animation.channels).some(({ target }) => extensionsOf(asRecord(target)).KHR_animation_pointer) ? [browse.animations[index]!.name] : []);
  if (still.length > 0) messages.push(`${listed(still)} ${still.length === 1 ? "animates" : "animate"} more than the objects and bones an Animation moves (KHR_animation_pointer). The rest stands still.`);

  const others = (Array.isArray(json.extensionsUsed) ? json.extensionsUsed.map(String) : []).filter((name) => !READ_EXTENSIONS.has(name) && !REPORTED_EXTENSIONS.has(name));
  if (others.length > 0) messages.push(`Imported without what ${listed(others)} ${others.length === 1 ? "adds" : "add"} to the file, which Haptic does not read.`);
  return [...messages.map((message) => ({ message })), ...aside];
}

/** The message for textures in a format no import reads, by name. */
export function unreadTexturesNotice(names: readonly string[]): string {
  return `Imported without ${counted(names.length, "texture")} in a format Haptic cannot read, such as KTX2 or AVIF (${listed(names)}). Export the model with PNG, JPEG or WebP textures.`;
}

/** The images that only textures without a readable one name. */
function unreadTextures(json: Json, browse: GlbBrowseParse): string[] {
  const names = new Set<string>();
  for (const [index, texture] of asList(json.textures).entries()) {
    const shown = browse.textureImages[index] ?? null;
    if (shown !== null && browse.images[shown] && hasImageSignature(browse.images[shown].bytes)) continue;
    const source = shown ?? Object.values(asRecord(texture.extensions)).map((extension) => asRecord(extension).source).find((entry) => typeof entry === "number");
    names.add(browse.images[Number(source)]?.name ?? `Texture ${index}`);
  }
  return [...names];
}
