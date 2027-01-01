/** What an image of a surface holds, as the end of its name says. */
export type TextureMap = "baseColor" | "normal" | "roughness" | "metallic" | "emissive" | "ao";

const MAP_WORDS: Readonly<Record<TextureMap, string>> = {
  normal: "normal|norm|nrm|nor",
  roughness: "roughness|rough|rgh",
  metallic: "metallic|metalness|metal|mtl",
  emissive: "emissive|emission|emit",
  ao: "ambient[_\\-. ]?occlusion|occlusion|ao",
  baseColor: "base[_\\-. ]?color|albedo|diffuse|diff|color|col",
};
const MAP_ENDS = (Object.keys(MAP_WORDS) as TextureMap[]).map((map) => ({ map, end: new RegExp(`(?:${MAP_WORDS[map]})$`, "i") }));

/**
 * The map an image is, and the name it shares with the surface's other maps: `Rock_rough`, `rock-rough` and
 * `RockRough` are the roughness of `Rock`. The word ends the name, after `_`, `-`, `.`, a space or as a capitalized
 * word of its own, or it is the whole name (then `name` is empty). `metal_plate` and `Metal` are pictures of metal, so
 * they are no map. Image import picks Usage by this and Create Material wires by it, so the two agree.
 */
export function textureMapName(imageName: string): { name: string; map: TextureMap } | null {
  for (const { map, end } of MAP_ENDS) {
    const at = imageName.search(end);
    if (at < 0) continue;
    const word = imageName.slice(at);
    if (at === 0) {
      if (word.toLowerCase() !== "metal") return { name: "", map };
      continue;
    }
    if (/[_\-. ]/.test(imageName[at - 1]!)) return { name: imageName.slice(0, at - 1), map };
    if (/^[A-Z]/.test(word) && /[a-z0-9]/.test(imageName[at - 1]!)) return { name: imageName.slice(0, at), map };
  }
  return null;
}
