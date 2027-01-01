/** What an image of a surface holds, as its name says. */
export type TextureMap = "baseColor" | "normal" | "roughness" | "metallic" | "emissive" | "ao";

/** What ends the name of each map. */
const LAST_WORDS: Readonly<Record<TextureMap, readonly string[]>> = {
  normal: ["norm", "nrm", "nor"],
  roughness: ["roughness", "rough", "rgh"],
  // Not "metal": `brushed_metal` is a picture of metal.
  metallic: ["metallic", "metalness", "mtl"],
  emissive: ["emissive", "emission", "emit"],
  ao: ["ambient occlusion", "ambientocclusion", "occlusion", "ao"],
  baseColor: ["base color", "basecolor", "albedo", "diffuse", "diff", "color", "col"],
};
const MAP_OF_LAST_WORDS = new Map((Object.keys(LAST_WORDS) as TextureMap[]).flatMap((map) => LAST_WORDS[map].map((words) => [words, map] as const)));
const NORMAL_WORDS: ReadonlySet<string> = new Set(["normal", "normals", "normalmap"]);

/** The words of a file or asset name, in lower case: split at separators, digits and where a capital starts a word. */
export function nameWords(name: string): { word: string; start: number; end: number }[] {
  return [...name.matchAll(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g)].map((match) => ({ word: match[0].toLowerCase(), start: match.index, end: match.index + match[0].length }));
}

/**
 * The map an image is, and the name it shares with the surface's other maps: `Rock_rough`, `rock-rough` and `RockRough`
 * are the roughness of `Rock`. The last words of the name say it; `normal` and `normalmap` do anywhere in it, so
 * `Rock_Normal_01` is the normal map of `Rock_01`. `name` is empty for a name that is nothing else. Image import picks
 * Usage by this, after the words for Pixel Art, Color Grading and UI, and Create Material wires by it.
 */
export function textureMapName(imageName: string): { name: string; map: TextureMap } | null {
  const words = nameWords(imageName);
  const without = (start: number, end: number) => {
    const before = imageName.slice(0, start).replace(/[_\-. ]$/, "");
    const after = imageName.slice(end);
    return before ? before + after : after.replace(/^[_\-. ]/, "");
  };
  const normal = words.findIndex(({ word }) => NORMAL_WORDS.has(word));
  if (normal >= 0) {
    const last = words[normal]!.word === "normal" && words[normal + 1]?.word === "map" ? words[normal + 1]! : words[normal]!;
    return { name: without(words[normal]!.start, last.end), map: "normal" };
  }
  const last = words.at(-1);
  if (!last || last.end !== imageName.length) return null;
  for (const count of [2, 1]) {
    const ending = words.slice(-count);
    const map = MAP_OF_LAST_WORDS.get(ending.map(({ word }) => word).join(" "));
    if (map && ending.length === count) return { name: without(ending[0]!.start, last.end), map };
  }
  return null;
}
