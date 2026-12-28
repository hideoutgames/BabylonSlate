import { hasImageSignature } from "./image";
import type { GlbBrowseParse } from "./glb-parse";

type Json = Record<string, unknown>;

const asRecord = (value: unknown): Json => value && typeof value === "object" ? value as Json : {};
const asList = (value: unknown): Json[] => Array.isArray(value) ? value.map(asRecord) : [];
const number = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const isOn = (field: string) => (extension: Json) => number(extension[field], 0) > 0;
const colorIs = (value: unknown, rest: number) => !Array.isArray(value) || value.every((entry) => entry === rest);

/** How much light a surface of this index of refraction reflects head on. Haptic's surfaces reflect 0.04, as 1.5 does. */
const reflectance = (ior: number) => ((ior - 1) / (ior + 1)) ** 2;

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
  KHR_materials_ior: ["index of refraction", ({ ior }) => Math.abs(reflectance(number(ior, 1.5)) - reflectance(1.5)) > 0.01],
  KHR_materials_specular: ["specular color and strength", ({ specularFactor, specularColorFactor, specularTexture, specularColorTexture }) =>
    number(specularFactor, 1) !== 1 || !colorIs(specularColorFactor, 1) || specularTexture !== undefined || specularColorTexture !== undefined],
  KHR_materials_sheen: ["sheen", ({ sheenColorFactor }) => !colorIs(sheenColorFactor, 0)],
  KHR_materials_iridescence: ["iridescence", isOn("iridescenceFactor")],
  KHR_materials_anisotropy: ["anisotropy", isOn("anisotropyStrength")],
  KHR_materials_dispersion: ["dispersion", isOn("dispersion")],
  KHR_materials_diffuse_roughness: ["diffuse roughness", isOn("diffuseRoughnessFactor")],
  KHR_materials_pbrSpecularGlossiness: ["specular-glossiness colors", () => true],
};

/** Read by the loader or by the import, or data about the file that draws nothing. */
const READ_EXTENSIONS: ReadonlySet<string> = new Set([
  "KHR_materials_unlit", "KHR_materials_emissive_strength", "KHR_texture_transform", "KHR_mesh_quantization",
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

const MAX_NAMES = 5;

/** `a, b and c`, with a count in place of the names after the fifth. */
function listed(names: readonly string[]): string {
  const shown = names.length > MAX_NAMES ? [...names.slice(0, MAX_NAMES), `${names.length - MAX_NAMES} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)!}`;
}

const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What `json` holds that its Model, as `browse` reads it, goes without: a sentence or two for each kind of thing. */
export function gltfLeftOutNotices(json: Json, browse: GlbBrowseParse, playedClips: ReadonlySet<number>): string[] {
  const notices: string[] = [];
  const nodes = asList(json.nodes), extensionsOf = (entry: Json) => asRecord(entry.extensions);

  const objects = [
    counted(asList(json.cameras).length, "camera"),
    counted(nodes.filter((node) => extensionsOf(node).KHR_lights_punctual).length, "light"),
    counted(Math.max(asList(json.scenes).length - 1, 0), "other scene"),
  ].filter((entry) => !entry.startsWith("0 "));
  if (objects.length > 0) notices.push(`Imported without ${listed(objects)}: a Model holds the meshes of one scene.`);

  const parts = asList(json.meshes).flatMap((mesh) => asList(mesh.primitives));
  const undrawn = parts.filter(({ mode }) => typeof mode === "number" && mode < 4).length;
  if (undrawn > 0) notices.push(`Imported without ${counted(undrawn, "mesh part")} made of points or lines, which Haptic does not draw.`);

  const materials = asList(json.materials);
  // A file without any material gets one for all its meshes.
  const bare = materials.length > 0 ? parts.filter(({ mode, material }) => material === undefined && !(typeof mode === "number" && mode < 4)).length : 0;
  if (bare > 0) notices.push(`${counted(bare, "mesh part")} ${bare === 1 ? "has" : "have"} no material in the file and ${bare === 1 ? "draws" : "draw"} the grey checker.`);
  const features = new Set<string>(), plain = new Set<string>();
  for (const [index, material] of materials.entries()) {
    for (const [name, extension] of Object.entries(extensionsOf(material))) {
      const feature = MATERIAL_FEATURES[name];
      if (!feature?.[1](asRecord(extension))) continue;
      features.add(feature[0]);
      plain.add(browse.materials[index]!.name);
    }
  }
  if (features.size > 0) notices.push(`Haptic's Materials have no ${listed([...features]).replace(/ and ([^,]*)$/, " or $1")}: ${listed([...plain])} ${plain.size === 1 ? "draws" : "draw"} without.`);
  const variants = asList(asRecord(extensionsOf(json).KHR_materials_variants).variants).length;
  if (variants > 0) notices.push(`Imported without its ${counted(variants, "material variant")}: each mesh has its default material.`);

  const unread = unreadTextures(json, browse);
  if (unread.length > 0) notices.push(unreadTexturesNotice(unread));
  const farUvs = browse.materials.filter(({ source }) => readsFarUvs(source)).map(({ name }) => name);
  if (farUvs.length > 0) notices.push(`${listed(farUvs)} ${farUvs.length === 1 ? "reads" : "read"} a texture on a third or later UV set, which Haptic does not have. The material slot is left empty.`);

  const hidden = nodes.filter((node) => asRecord(extensionsOf(node).KHR_node_visibility).visible === false).length;
  if (hidden > 0) notices.push(`${counted(hidden, "object")} that the file hides ${hidden === 1 ? "is" : "are"} drawn: Haptic does not read KHR_node_visibility.`);
  const instanced = nodes.filter((node) => extensionsOf(node).EXT_mesh_gpu_instancing).length;
  if (instanced > 0) notices.push(`${counted(instanced, "object")} that the file repeats with EXT_mesh_gpu_instancing ${instanced === 1 ? "is" : "are"} drawn once.`);

  const still = asList(json.animations).flatMap((animation, index) => !playedClips.has(index) &&
    asList(animation.channels).some(({ target }) => extensionsOf(asRecord(target)).KHR_animation_pointer) ? [browse.animations[index]!.name] : []);
  if (still.length > 0) notices.push(`${listed(still)} ${still.length === 1 ? "animates" : "animate"} more than the objects and bones an Animation moves (KHR_animation_pointer). The rest stands still.`);

  const others = (Array.isArray(json.extensionsUsed) ? json.extensionsUsed.map(String) : []).filter((name) => !READ_EXTENSIONS.has(name) && !REPORTED_EXTENSIONS.has(name));
  if (others.length > 0) notices.push(`Imported without what ${listed(others)} ${others.length === 1 ? "adds" : "add"} to the file, which Haptic does not read.`);
  return notices;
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

/** Whether a material samples a UV set the UV node does not read. */
function readsFarUvs(source: Json | undefined): boolean {
  const { normalTexture, occlusionTexture, emissiveTexture, pbrMetallicRoughness } = source ?? {};
  const { baseColorTexture, metallicRoughnessTexture } = asRecord(pbrMetallicRoughness);
  return [normalTexture, occlusionTexture, emissiveTexture, baseColorTexture, metallicRoughnessTexture].map(asRecord).some((reference) =>
    number(asRecord(asRecord(reference.extensions).KHR_texture_transform).texCoord, number(reference.texCoord, 0)) > 1);
}
