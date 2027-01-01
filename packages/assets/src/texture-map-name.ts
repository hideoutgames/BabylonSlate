/**
 * What an image of a surface holds, as its name says. `orm` is occlusion, roughness and metalness in its red, green and
 * blue; `rm` is the same without occlusion, and its red says nothing. `mixed` is the three named in another order, which
 * does not say what its channels hold: the tools that write such names do not agree.
 */
export type TextureMap = "baseColor" | "normal" | "roughness" | "metallic" | "emissive" | "ao" | "orm" | "rm" | "mixed";

/** What ends the name of each map. Two words that stand apart are found run together too (`BaseColor`, `basecolor`). */
const LAST_WORDS: Readonly<Record<TextureMap, readonly string[]>> = {
  normal: ["norm", "nrm", "nor"],
  roughness: ["roughness", "rough", "rgh"],
  // Not "metal": `brushed_metal` is a picture of metal.
  metallic: ["metallic", "metalness", "mtl"],
  emissive: ["emissive", "emission", "emit"],
  ao: ["ambient occlusion", "occlusion", "ao"],
  // `arm` counts only before a size (`brick_arm_2k`): `robot_arm` and `Arm_01` are pictures of an arm.
  orm: ["orm", "arm"],
  rm: ["roughness metallic", "roughness metalness"],
  mixed: [],
  baseColor: ["base color", "albedo", "diffuse", "diff", "color", "col"],
};
/** A packed image's name written out, in the order of its channels: `OcclusionRoughnessMetallic`, `occlusion-rough-metal`. */
const WRITTEN_OUT = LAST_WORDS.ao.flatMap((occlusion) => LAST_WORDS.roughness.flatMap((roughness) => [...LAST_WORDS.metallic, "metal"].map((metallic) => `${occlusion} ${roughness} ${metallic}`)));
/** As glTF files name it, and only run together: `Paint_Metallic_Roughness` is the roughness of a metallic paint. */
const RUN_TOGETHER = ["metallicroughness", "metalnessroughness"];
/** The three in every other order. obj2gltf puts occlusion in the red of its `MetallicRoughnessOcclusion`, other tools metalness. */
const OTHER_ORDERS = LAST_WORDS.ao.flatMap((occlusion) => ["metallic", "metalness"].flatMap((metallic) => [
  `${metallic} roughness ${occlusion}`, `roughness ${metallic} ${occlusion}`, `${occlusion} ${metallic} roughness`, `${metallic} ${occlusion} roughness`, `roughness ${occlusion} ${metallic}`,
]));
const apartAndTogether = (map: TextureMap, endings: readonly string[]) => endings.flatMap((words) => [[words, map], [words.replaceAll(" ", ""), map]] as const);
const MAP_OF_LAST_WORDS: ReadonlyMap<string, TextureMap> = new Map([
  ...(Object.keys(LAST_WORDS) as TextureMap[]).flatMap((map) => apartAndTogether(map, LAST_WORDS[map])), ...apartAndTogether("orm", WRITTEN_OUT), ...apartAndTogether("rm", RUN_TOGETHER), ...apartAndTogether("mixed", OTHER_ORDERS),
]);
/** glTF's other spelling, a word of its own: `Default_metalRoughness`, where `RustyMetalRoughness` is the roughness of a metal. */
const METAL_ROUGHNESS = /[_\-. ]metalRoughness$/;
const MOST_LAST_WORDS = Math.max(...[...MAP_OF_LAST_WORDS.keys()].map((words) => words.split(" ").length));
const NORMAL_WORDS: ReadonlySet<string> = new Set(["normal", "normals", "normalmap"]);

type NameWord = { word: string; start: number; end: number };

/** The words, numbers and sizes (`2k`, `2048x1024`) of a name, in lower case. */
function nameTokens(name: string): NameWord[] {
  return [...name.matchAll(/\d+(?:[xX]\d+|[kK](?![a-z]))?|[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g)].map((match) => ({ word: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));
}
const isNumber = ({ word }: NameWord) => /^\d/.test(word);
const SIDE = "(?:256|512|1024|2048|4096|8192|16384)";
const SIZE = new RegExp(`^(?:(?:1|2|4|8|16)k|${SIDE}(?:x${SIDE})?)$`);
/** A size images are made in (`2k`, `2048`, `2048x1024`), which a counter such as `001` is not. */
const isSize = ({ word }: NameWord) => SIZE.test(word);
/** The two kinds of normal map, told apart by where their green points: up in `gl`, which is how Haptic reads it, down in `dx`. */
const isKind = ({ word }: NameWord) => word === "gl" || word === "dx";

/** The words of a file or asset name, in lower case: split at separators, digits and where a capital starts a word. */
export function nameWords(name: string): NameWord[] {
  return nameTokens(name).filter((token) => !isNumber(token));
}

/** What {@link textureMapName} reads in an image's name. */
export interface TextureMapName {
  /** What is left without the map's word: the name the surface's other maps share. Empty for a name that is nothing else. */
  name: string;
  map: TextureMap;
  /** A normal map whose green points down (`dx`), the other way round from how Materials read it. */
  greenDown?: true;
}

/**
 * The map an image is, and the name it shares with the surface's other maps: `Rock_rough`, `rock-rough` and `RockRough`
 * are the roughness of `Rock`. The last words of the name say it, whatever number, size or kind of normal map follows:
 * `brick_rough_2k` and `brick_nor_gl_2k` are maps of `brick_2k`. The longest ending counts, so
 * `T_Brick_OcclusionRoughnessMetallic` is the three in one of `T_Brick`. `normal` and `normalmap` do anywhere in it, so
 * `Rock_Normal_01` is the normal map of `Rock_01`. Image import picks Usage by this, after the words for Pixel Art, Color
 * Grading and UI, and Create Material wires by it.
 */
export function textureMapName(imageName: string): TextureMapName | null {
  const tokens = nameTokens(imageName);
  const cut = (text: string, { start, end }: { start: number; end: number }) => {
    const before = text.slice(0, start).replace(/[_\-. ]$/, "");
    return before ? before + text.slice(end) : text.slice(end).replace(/^[_\-. ]/, "");
  };
  /** The map whose words are the tokens from `first` to `last`; the numbers after them stay in the name, a `gl` or `dx` among them goes. */
  const found = (first: number, last: number, map: TextureMap): TextureMapName => {
    let next = last + 1;
    while (next < tokens.length && isNumber(tokens[next]!)) next += 1;
    const kind = tokens[next] && isKind(tokens[next]!) ? tokens[next]! : undefined;
    const name = cut(kind ? cut(imageName, kind) : imageName, { start: tokens[first]!.start, end: tokens[last]!.end });
    return { name, map, ...(map === "normal" && kind?.word === "dx" ? { greenDown: true } : {}) };
  };
  const normal = tokens.findIndex(({ word }) => NORMAL_WORDS.has(word));
  if (normal >= 0) return found(normal, tokens[normal]!.word === "normal" && tokens[normal + 1]?.word === "map" ? normal + 1 : normal, "normal");
  if (tokens.at(-1)?.end !== imageName.length) return null;
  let last = tokens.length - 1;
  while (last >= 0 && (isNumber(tokens[last]!) || isKind(tokens[last]!))) last -= 1;
  for (let count = Math.min(MOST_LAST_WORDS, last + 1); count > 0; count -= 1) {
    const ending = tokens.slice(last + 1 - count, last + 1), words = ending.map(({ word }) => word);
    const runTogether = ending.every(({ end }, index) => index === count - 1 || end === ending[index + 1]!.start);
    const map = count === 2 && METAL_ROUGHNESS.test(imageName.slice(0, tokens[last]!.end)) ? "rm" : MAP_OF_LAST_WORDS.get(words.join(" ")) ?? (runTogether ? MAP_OF_LAST_WORDS.get(words.join("")) : undefined);
    if (map && (tokens[last]!.word !== "arm" || tokens.slice(last + 1).some(isSize))) return found(last + 1 - count, last, map);
  }
  return null;
}
