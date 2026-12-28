import {
  createDefaultMaterialDocument,
  ignoredMaterialOutputPins,
  materialDependencies,
  materialNodeDefinition,
  materialPinDefaultPropertyKey,
  materialPinTypePropertyKey,
  type MaterialDocument,
} from "@haptic/shader-graph";
import type { GlbBrowseMaterial, GltfWrap } from "./glb-parse";
import { trackMoves, type GltfTextureMotion, type GltfTextureTrack } from "./gltf-texture-motion";

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" ? value as Record<string, unknown> : {};
const number = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const vector = (value: unknown, fallback: readonly number[]) => fallback.map((entry, index) => number(Array.isArray(value) ? value[index] : undefined, entry));

/**
 * The UV set and KHR_texture_transform a texture reference samples with: the transform's texCoord overrides the
 * reference's, and what a clip's track starts with overrides the transform.
 */
function textureCoordinates(reference: Record<string, unknown>, motion?: GltfTextureMotion) {
  const transform = record(record(reference.extensions).KHR_texture_transform);
  const start = (track: GltfTextureTrack | undefined, rest: number[]) => track?.stretches[0]!.value ?? rest;
  return {
    texCoord: number(transform.texCoord, number(reference.texCoord, 0)),
    offset: start(motion?.offset, vector(transform.offset, [0, 0])),
    rotation: start(motion?.rotation, [number(transform.rotation, 0)])[0]!,
    scale: start(motion?.scale, vector(transform.scale, [1, 1])),
  };
}

/** The most a non-metal reflects head on: Haptic's Specular at 1. Its 0.5 is the 4% that glTF gives an index of refraction of 1.5. */
export const HIGHEST_REFLECTANCE = 0.08;

const specularGlossiness = (source: Record<string, unknown>) =>
  source.pbrMetallicRoughness === undefined ? record(source.extensions).KHR_materials_pbrSpecularGlossiness : undefined;

/** The one value of a grey color; a tinted one, which the Specular input cannot show, counts as white. */
const greyOf = (value: unknown) => {
  const color = vector(value, [1, 1, 1]);
  return color.every((entry) => entry === color[0]) ? color[0]! : 1;
};

/**
 * How much of the light a non-metal of this material reflects head on, before its textures: ((ior - 1) / (ior + 1))²
 * times the specular strength (KHR_materials_ior, KHR_materials_specular), or the strongest channel of the specular color
 * (KHR_materials_pbrSpecularGlossiness).
 */
export function gltfReflectance(source: Record<string, unknown>): number {
  const extensions = record(source.extensions);
  const colors = specularGlossiness(source);
  if (colors) return Math.max(...vector(record(colors).specularFactor, [1, 1, 1]));
  const ior = number(record(extensions.KHR_materials_ior).ior, 1.5);
  const specular = record(extensions.KHR_materials_specular);
  return Math.min(((ior - 1) / (ior + 1)) ** 2 * greyOf(specular.specularColorFactor), 1) * number(specular.specularFactor, 1);
}

/** Room for one node in the graph: the widest are about 400 px, a title with its gap 110 px and a row of pins 48 px. */
const NODE_ROOM = { width: 440, title: 110, pin: 48 };

/** Places the nodes to be read from left to right, clear of one another: each a column before the first that reads it. */
function arrange(doc: MaterialDocument): void {
  const columns = new Map<string, number>();
  const column = (id: string): number => {
    const known = columns.get(id);
    if (known !== undefined) return known;
    const readers = doc.edges.filter((edge) => edge.sourceNodeId === id).map((edge) => column(edge.targetNodeId));
    const own = Math.max(-1, ...readers) + 1;
    columns.set(id, own);
    return own;
  };
  const output = doc.nodes.find((node) => node.id === "output")!.position;
  const bottoms: number[] = [];
  for (const node of doc.nodes) {
    const index = column(node.id);
    const definition = materialNodeDefinition(node.type);
    const pins = Math.max(definition?.inputs.length ?? 0, definition?.outputs.length ?? 0);
    const y = bottoms[index] ?? output.y;
    node.position = { x: output.x - index * NODE_ROOM.width, y };
    bottoms[index] = y + NODE_ROOM.title + pins * NODE_ROOM.pin;
  }
}

/**
 * The glTF metallic/roughness material as a graph. Extensions the loader does not read (clear coat, sheen and so on)
 * are dropped, as the loader drops them. A texture on UV set 2 or later, which the UV node does not read, leaves the
 * Model's slot empty. A texture in `motions` (by its reference in the material's `source`) moves with the game's Time.
 */
export function importedGltfMaterial(
  name: string,
  material: GlbBrowseMaterial,
  imageGuids: readonly string[],
  motions?: ReadonlyMap<Record<string, unknown>, GltfTextureMotion>,
  /** Each image's size in pixels, where its header says. */
  imageSizes: ReadonlyArray<{ width: number; height: number } | null> = [],
) {
  const doc = createDefaultMaterialDocument(name);
  doc.nodes = doc.nodes.filter((node) => node.id === "output");
  doc.edges = [];
  const source = material.source ?? {};
  const gloss = specularGlossiness(source) === undefined ? null : record(specularGlossiness(source));
  // The older specular-glossiness colors are those of a non-metal, whose roughness is worked out below.
  const pbr = gloss
    ? { baseColorFactor: gloss.diffuseFactor, baseColorTexture: gloss.diffuseTexture, metallicFactor: 0 } as Record<string, unknown>
    : record(source.pbrMetallicRoughness);
  const extensions = record(source.extensions);
  let leaveSlotEmpty = false;
  doc.shadingModel = material.unlit ? "unlit" : "pbr";
  doc.blendMode = source.alphaMode === "BLEND" ? "translucent" : source.alphaMode === "MASK" ? "masked" : "opaque";
  doc.alphaCutoff = number(source.alphaCutoff, 0.5);
  doc.twoSided = source.doubleSided === true;
  // Inputs the Blend Mode or Shading Model leaves unread (an OPAQUE material's alpha, an unlit one's lighting) stay
  // unwired, as glTF ignores them too, so the Material imports with no Compiler Results warning.
  const ignored = ignoredMaterialOutputPins(doc, false);
  const add = (id: string, type: string, properties: Record<string, unknown> = {}) => {
    doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
    return id;
  };
  const wire = (from: string, pin: string, target: string, input: string) => doc.edges.push({ id: `${from}-${pin}-${target}-${input}`, sourceNodeId: from, sourcePinId: pin, targetNodeId: target, targetPinId: input });
  const factor = (id: string, values: number[]) => add(id, values.length === 1 ? "const.float" : "const.vec3", { value: values });
  // Seconds into a loop that starts over with the game's Time, shared by the tracks of one length.
  const clocks = new Map<number, string>();
  const clock = (seconds: number) => {
    const existing = clocks.get(seconds);
    if (existing) return existing;
    if (clocks.size === 0) add("time", "input.time");
    const id = add(`loop-${clocks.size}`, "math.mod", { [materialPinDefaultPropertyKey("b")]: [seconds] });
    wire("time", "time", id, "a");
    clocks.set(seconds, id);
    return id;
  };
  /** Feeds a track to a pin of Transform UV, in its unit: a Select shows each stretch once it begins, a Remap moves along one. */
  const play = (track: GltfTextureTrack | undefined, transform: string, pin: string, unit = 1) => {
    if (!track || !trackMoves(track)) return;
    const now = clock(track.seconds);
    const literal = (input: string, values: readonly number[]) => ({
      [materialPinDefaultPropertyKey(input)]: values.map((value) => value * unit),
      ...(values.length === 2 ? { [materialPinTypePropertyKey(input)]: "vec2" } : {}),
    });
    let shown: string | null = null;
    for (const [index, { time, value, to }] of track.stretches.entries()) {
      const id = `${transform}-${pin}-${index}`;
      let moving: string | null = null;
      if (to) {
        moving = add(`${id}-move`, "math.remap", {
          [materialPinDefaultPropertyKey("fromMin")]: [time],
          [materialPinDefaultPropertyKey("fromMax")]: [track.stretches[index + 1]?.time ?? track.seconds],
          ...literal("toMin", value),
          ...literal("toMax", to),
        });
        wire(now, "out", moving, "value");
      }
      if (index === 0) {
        shown = moving;
        continue;
      }
      const begun = add(`${id}-begun`, "logic.greaterOrEqual", { [materialPinDefaultPropertyKey("b")]: [time] });
      wire(now, "out", begun, "a");
      const select = add(id, "logic.select", {
        ...(moving ? {} : literal("whenTrue", value)),
        ...(shown ? {} : literal("whenFalse", track.stretches[0]!.value)),
      });
      wire(begun, "out", select, "condition");
      if (moving) wire(moving, "out", select, "whenTrue");
      if (shown) wire(shown, "out", select, "whenFalse");
      shown = select;
    }
    if (shown) wire(shown, "out", transform, pin);
  };
  // One UV source per distinct UV set, transform and motion, shared by the textures that sample with it.
  const uvSources = new Map<string, { node: string; pin: string }>();
  const transforms = new Set<string>();
  const uvSource = (reference: Record<string, unknown>) => {
    const motion = motions?.get(reference);
    const { texCoord, offset, rotation, scale } = textureCoordinates(reference, motion);
    const moves = Object.values(motion ?? {}).some(trackMoves);
    const transformed = moves || rotation !== 0 || offset.some((value) => value !== 0) || scale.some((value) => value !== 1);
    if (texCoord === 0 && !transformed) return null;
    const key = JSON.stringify([texCoord, offset, rotation, scale, motion]);
    const existing = uvSources.get(key);
    if (existing) return existing;
    const id = `uv-${uvSources.size}`;
    let source = { node: add(id, "input.uv", texCoord === 1 ? { channel: 1 } : {}), pin: "uv" };
    if (transformed) {
      // Babylon's loader turns the texture by -rotation (wAng, radians) around the UV origin; Transform UV turns UV by
      // Rotation in degrees.
      const degrees = -180 / Math.PI;
      const transform = add(`${id}-transform`, "texture.transformUv", {
        [materialPinDefaultPropertyKey("tiling")]: scale,
        [materialPinDefaultPropertyKey("rotation")]: [rotation * degrees],
        [materialPinDefaultPropertyKey("offset")]: offset,
      });
      wire(source.node, source.pin, transform, "uv");
      play(motion?.scale, transform, "tiling");
      play(motion?.rotation, transform, "rotation", degrees);
      play(motion?.offset, transform, "offset");
      transforms.add(transform);
      source = { node: transform, pin: "out" };
    }
    uvSources.set(key, source);
    return source;
  };
  /**
   * The coordinates a sampler that clamps or mirrors reads at, worked out in the graph, since a Texture Sample repeats.
   * They stop half a texel inside the image, where a smooth sample would blend the far edge in.
   */
  const wrapped = (id: string, uv: { node: string; pin: string } | null, wraps: readonly [GltfWrap, GltfWrap], size: { width: number; height: number } | null) => {
    const vec2 = (input: string, value: number[]) => ({
      [materialPinDefaultPropertyKey(input)]: value,
      ...(value.length === 2 ? { [materialPinTypePropertyKey(input)]: "vec2" } : {}),
    });
    const source = uv ?? { node: add(`${id}-uv`, "input.uv"), pin: "uv" };
    const inset = size ? [0.5 / size.width, 0.5 / size.height] : [0, 0];
    const bounded = (name: string, from: { node: string; pin: string }, wrap: GltfWrap, margin: number[]) => {
      if (wrap === "mirror") {
        // 1 - |(|uv| mod 2) - 1| runs to the edge and back. Modulo keeps the sign, so the coordinate loses its own first.
        const chain: Array<[string, string, string, Record<string, unknown>]> = [
          [`${name}-size`, "math.abs", "value", {}],
          [`${name}-mod`, "math.mod", "a", vec2("b", margin.map(() => 2))],
          [`${name}-shift`, "math.subtract", "a", vec2("b", margin.map(() => 1))],
          [`${name}-abs`, "math.abs", "value", {}],
          [`${name}-mirror`, "math.oneMinus", "value", {}],
        ];
        for (const [node, type, input, properties] of chain) {
          add(node, type, properties);
          wire(from.node, from.pin, node, input);
          from = { node, pin: "out" };
        }
      }
      const clamp = add(`${name}-clamp`, "math.clamp", { ...vec2("min", margin), ...vec2("max", margin.map((value) => 1 - value)) });
      wire(from.node, from.pin, clamp, "value");
      return { node: clamp, pin: "out" };
    };
    if (wraps[0] === wraps[1]) return bounded(`${id}-wrap`, source, wraps[0], inset);
    const split = add(`${id}-wrap-axes`, "vector.split");
    wire(source.node, source.pin, split, "value");
    const combine = add(`${id}-wrap`, "vector.combine");
    for (const [index, axis] of (["x", "y"] as const).entries()) {
      const along = { node: split, pin: axis };
      const { node, pin } = wraps[index] === "repeat" ? along : bounded(`${id}-wrap-${axis}`, along, wraps[index]!, [inset[index]!]);
      wire(node, pin, combine, axis);
    }
    return { node: combine, pin: "xy" };
  };
  const sample = (id: string, info: unknown, colorSpace: string): string | null => {
    const ref = record(info);
    if (typeof ref.index !== "number") return null;
    const image = material.textureImages?.[ref.index] ?? null;
    const guid = image === null ? undefined : imageGuids[image];
    // A texture with no image has nothing to sample; its factor still applies.
    if (!guid) return null;
    const { texCoord } = textureCoordinates(ref);
    if (texCoord > 1) leaveSlotEmpty = true;
    const sampleId = add(id, "texture.sample", { textureGuid: guid, colorSpace, ...(material.nearestTextures?.[ref.index] ? { filter: "nearest" } : {}) });
    const wraps = material.textureWraps?.[ref.index];
    const plain = uvSource(ref);
    // A transform can move coordinates out of the image that lie within it.
    const shows = wraps?.some((wrap) => wrap !== "repeat") && (!material.unwrappedUvSets?.has(texCoord) || (plain && transforms.has(plain.node)));
    const uv = shows ? wrapped(id, plain, wraps!, imageSizes[image!] ?? null) : plain;
    if (uv) wire(uv.node, uv.pin, sampleId, "uv");
    return sampleId;
  };
  const channel = (id: string, values: number[], ...factors: Array<{ node: string; pin: string } | null>) => {
    if (ignored.has(id)) return;
    let product = { node: factor(`${id}-factor`, values), pin: "out" };
    for (const other of factors) {
      if (!other) continue;
      const multiply = add(`${id}-multiply${product.node === `${id}-factor` ? "" : `-${other.node}`}`, "math.multiply");
      wire(product.node, product.pin, multiply, "a");
      wire(other.node, other.pin, multiply, "b");
      product = { node: multiply, pin: "out" };
    }
    wire(product.node, product.pin, "output", id);
  };
  const texel = (node: string | null, pin: string) => node ? { node, pin } : null;
  const base = Array.isArray(pbr.baseColorFactor) ? pbr.baseColorFactor : [];
  const albedo = sample("albedo", pbr.baseColorTexture, "color");
  // glTF multiplies a mesh's vertex colors, which are linear, into the base color and its alpha.
  const vertexColor = material.vertexColors ? add("vertex-color", "input.vertexColor") : null;
  channel("baseColor", [number(base[0], 1), number(base[1], 1), number(base[2], 1)], texel(albedo, "rgb"), texel(vertexColor, "rgb"));
  channel("opacity", [number(base[3], 1)], texel(albedo, "a"), material.vertexColors === "rgba" ? texel(vertexColor, "a") : null);
  const metallicRoughness = ignored.has("metallic") ? null : sample("metallic-roughness", pbr.metallicRoughnessTexture, "data");
  channel("metallic", [number(pbr.metallicFactor, 1)], texel(metallicRoughness, "b"));
  const reflectance = gltfReflectance(source);
  if (gloss) {
    const colors = ignored.has("roughness") ? null : sample("specular-glossiness", gloss.specularGlossinessTexture, "color");
    if (!ignored.has("roughness")) {
      const glossiness = number(gloss.glossinessFactor, 1);
      if (colors) {
        const shine = add("glossiness", "math.multiply", { [materialPinDefaultPropertyKey("b")]: [glossiness] });
        const rough = add("glossiness-roughness", "math.oneMinus");
        wire(colors, "a", shine, "a");
        wire(shine, "out", rough, "value");
        wire(rough, "out", "output", "roughness");
      } else channel("roughness", [1 - glossiness], null);
    }
    if (colors) {
      // The Specular input takes one value: the strongest channel.
      const tint = add("specular-color", "math.multiply", { [materialPinDefaultPropertyKey("b")]: vector(gloss.specularFactor, [1, 1, 1]).map((value) => value / HIGHEST_REFLECTANCE), [materialPinTypePropertyKey("b")]: "vec3" });
      const axes = add("specular-channels", "vector.split");
      const pair = add("specular-red-green", "math.max"), strongest = add("specular-strongest", "math.max");
      wire(colors, "rgb", tint, "a");
      wire(tint, "out", axes, "value");
      wire(axes, "x", pair, "a");
      wire(axes, "y", pair, "b");
      wire(pair, "out", strongest, "a");
      wire(axes, "z", strongest, "b");
      wire(strongest, "out", "output", "specular");
    } else channel("specular", [Math.min(reflectance / HIGHEST_REFLECTANCE, 1)], null);
  } else {
    channel("roughness", [number(pbr.roughnessFactor, 1)], texel(metallicRoughness, "g"));
    const strength = ignored.has("specular") ? null : sample("specular", record(extensions.KHR_materials_specular).specularTexture, "data");
    // The input's own 0.5 is what glTF gives a material that says nothing.
    if (strength || Math.abs(reflectance - HIGHEST_REFLECTANCE / 2) > 1e-6) channel("specular", [strength ? reflectance / HIGHEST_REFLECTANCE : Math.min(reflectance / HIGHEST_REFLECTANCE, 1)], texel(strength, "a"));
  }
  const emission = Array.isArray(source.emissiveFactor) ? source.emissiveFactor : [];
  const strength = number(record(extensions.KHR_materials_emissive_strength).emissiveStrength, 1);
  channel("emissive", [0, 1, 2].map((i) => number(emission[i], 0) * strength), texel(sample("emission", source.emissiveTexture, "color"), "rgb"));
  // glTF occlusion darkens only indirect light, which is what Environment Influence scales.
  const occlusion = ignored.has("environmentInfluence") ? null : sample("occlusion", source.occlusionTexture, "data");
  if (occlusion) {
    const strength = add("occlusion-strength", "math.mix", {
      [materialPinDefaultPropertyKey("a")]: [1],
      [materialPinDefaultPropertyKey("alpha")]: [number(record(source.occlusionTexture).strength, 1)],
    });
    wire(occlusion, "r", strength, "b");
    wire(strength, "out", "output", "environmentInfluence");
  }
  const normal = sample("normal", source.normalTexture, "data");
  if (normal) {
    const unpack = add("normal-map", "shading.normalMap", { "default:strength": [number(record(source.normalTexture).scale, 1)] });
    wire(normal, "rgb", unpack, "packed");
    wire(unpack, "normal", "output", "normal");
  }
  arrange(doc);
  return { document: doc, dependencies: materialDependencies(doc).all, leaveSlotEmpty };
}
