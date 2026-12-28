/** Unique copy names for Duplicate / copy-into-folder (engineplan Content Browser). */

/** Strip a single trailing `_` + digits suffix (`Duplicate_1` → `Duplicate`). */
export function stripTrailingCopyIndex(name: string): string {
  return name.replace(/_\d+$/, "");
}

/**
 * Next unused name in `existingNames`. If the stripped stem is free, keep it
 * (copy into an empty folder). Otherwise allocate `stem_N` with the smallest
 * `n >= 1` that is unused — never `Duplicate_1_1`.
 */
export function nextCopyName(name: string, existingNames: string[]): string {
  const stem = stripTrailingCopyIndex(name);
  const used = new Set(existingNames);
  if (!used.has(stem)) return stem;
  let index = 1;
  while (used.has(`${stem}_${index}`)) {
    index += 1;
  }
  return `${stem}_${index}`;
}

export interface MemberNameRules {
  /** What one member is called in messages: "key", "member", "field", "method", "parameter". */
  noun: string;
  /** Whether the code that reads the name folds case, so `Speed` and `speed` collide. */
  caseInsensitive?: boolean;
  /** What the name becomes where it must be unique (a generated identifier); the name itself by default. */
  key?: (name: string) => string;
}

/**
 * Why `name` cannot name a member of an asset's list (Blackboard keys, Enum members, Structure
 * fields, Script Interface methods and pins, Save Game fields, Global Parameters), or null when it
 * can. The name is trimmed; it must not be empty or collide with `siblings` (the other members'
 * names, without the one being renamed). Characters stay free: generated code quotes these names.
 */
export function memberNameError(name: string, siblings: readonly string[], rules: MemberNameRules): string | null {
  const trimmed = name.trim();
  if (!trimmed) return `Enter a ${rules.noun} name.`;
  const key = (value: string) => {
    const keyed = rules.key ? rules.key(value.trim()) : value.trim();
    return rules.caseInsensitive ? keyed.toLowerCase() : keyed;
  };
  const wanted = key(trimmed);
  const clash = siblings.find((sibling) => key(sibling) === wanted);
  if (clash === undefined) return null;
  // Two names that differ on screen but not in the script, such as Hit/Me and Hit_Me.
  if (rules.key && rules.key(clash.trim()) === rules.key(trimmed) && clash.trim() !== trimmed) {
    return `"${trimmed}" and "${clash.trim()}" are both ${rules.key(trimmed)} in scripts. Use a different name.`;
  }
  return `A ${rules.noun} named "${trimmed}" already exists.`;
}

/**
 * Container suffixes of typed assets (`newAssetFileSuffix` and
 * `PLUGIN_FILE_SUFFIX`). Rename and Duplicate keep these; any other file name
 * only loses its trailing `.hasset`.
 */
const ASSET_FILE_SUFFIXES = [
  ".scenelayer.hasset",
  ".matinst.hasset",
  ".bt.hasset",
  ".blackboard.hasset",
  ".water.hasset",
  ".datadefinition.hasset",
  ".datatree.hasset",
  ".floatcurve.hasset",
  ".globalparams.hasset",
  ".globalevent.hasset",
  ".timeline.hasset",
  ".timelineclip2d.hasset",
  ".timelineclip3d.hasset",
  ".vectorcurve.hasset",
  ".colorcurve.hasset",
  ".rendertargettexture.hasset",
  ".rendertarget.hasset",
  ".inputaction.hasset",
  ".inputaxis.hasset",
  ".savegame.hasset",
  ".scene.hasset",
  ".class.hasset",
  ".code.hasset",
  ".prefab.hasset",
  ".spriteanim.hasset",
  ".sprite.hasset",
  ".anim3d.hasset",
  ".anim2d.hasset",
  ".blendspace.hasset",
  ".spriteblend.hasset",
  ".material.hasset",
  ".matfunc.hasset",
  ".tileset.hasset",
  ".tilemap.hasset",
  ".mixer.hasset",
  ".channel.hasset",
  ".atten.hasset",
  ".shake.hasset",
  ".plugin.hasset",
  ".skyboxcreator.hasset",
  ".emitter.hasset",
  ".particlegraph.hasset",
  ".particles.hasset",
] as const;

function containerSuffix(fileName: string): string | undefined {
  const lower = fileName.toLowerCase();
  return ASSET_FILE_SUFFIXES.find((suffix) => lower.endsWith(suffix))
    ?? (lower.endsWith(".hasset") ? ".hasset" : undefined);
}

/** File stem without its container suffix (`main.scene.hasset` → `main`, `tex.hasset` → `tex`). */
export function stripAssetFileSuffix(fileName: string): string {
  const suffix = containerSuffix(fileName);
  return suffix ? fileName.slice(0, fileName.length - suffix.length) : fileName;
}

/** Container suffix to keep when renaming or duplicating; `.hasset` for untyped names. */
export function assetFileSuffix(fileName: string): string {
  return containerSuffix(fileName) ?? ".hasset";
}
