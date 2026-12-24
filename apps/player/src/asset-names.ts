import { assetTypeLabel, humanizePropertyLabel } from "@haptic/core";
import { NAVMESH_EXPORT_TYPE, type GameAssetIndexEntry } from "@haptic/exporter";

/** The asset a generated entry (a compiled script, a nav mesh, a Font atlas) was made from: the owner it states, or the one its id (`navmesh:<guid>`) holds. */
function ownerOf(entry: GameAssetIndexEntry, find: (guid: string) => GameAssetIndexEntry | undefined): GameAssetIndexEntry | undefined {
  const separator = entry.guid.indexOf(":");
  const owner = entry.ownerGuid ?? (separator < 0 ? undefined : entry.guid.slice(separator + 1).split(":", 1)[0]);
  return owner === undefined || owner === entry.guid ? undefined : find(owner);
}

/** `"Second" (Levels/Second.hasset)`: the name and project path of an exported asset; empty when the export knows neither. */
export function assetNameAndPath(entry: GameAssetIndexEntry): string {
  return [entry.name && `"${entry.name}"`, entry.assetPath && `(${entry.assetPath})`].filter(Boolean).join(" ");
}

/**
 * How a player reads an exported asset: `Scene "Second" (Levels/Second.hasset)`, and a generated entry
 * `NavMesh of Scene "Second" (Levels/Second.hasset)`. Null when the export names neither it nor its owner.
 */
export function exportedAssetName(entry: GameAssetIndexEntry, find: (guid: string) => GameAssetIndexEntry | undefined): string | null {
  const name = assetNameAndPath(entry);
  if (name) return `${assetTypeLabel(entry.type)} ${name}`;
  const owner = ownerOf(entry, find);
  const ownerName = owner && assetNameAndPath(owner);
  return ownerName ? `${generatedTypeLabel(entry.type)} of ${assetTypeLabel(owner.type)} ${ownerName}` : null;
}

/** A generated entry's type as text: `CompiledScript` is "Compiled Script"; NavMesh is one word, as the editor writes it. */
const generatedTypeLabel = (type: string) =>
  type === NAVMESH_EXPORT_TYPE ? type : humanizePropertyLabel(type.replace(/([a-z])([A-Z])/g, "$1 $2"));

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `text` with the name of every asset the export knows in place of its id, whichever part of the engine wrote it. The
 * type or "Asset" before an id goes with it, as the name says the type; an id the export cannot name stays.
 */
export function withAssetNames(text: string, assets: readonly GameAssetIndexEntry[] | undefined): string {
  const held = assets?.filter((entry) => text.includes(entry.guid)) ?? [];
  if (!held.length) return text;
  const byGuid = new Map(assets!.map((entry) => [entry.guid, entry]));
  const names = new Map(held.flatMap((entry) => {
    const name = exportedAssetName(entry, (guid) => byGuid.get(guid));
    return name ? [[entry.guid, name] as const] : [];
  }));
  if (!names.size) return text;
  const words = new Set(["Asset", ...held.flatMap((entry) => [entry.type, assetTypeLabel(entry.type)])]);
  // Longest first: `navmesh:<guid>` before the Scene's own guid inside it.
  const ids = [...names.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(^|[^\\w-])(?:(?:${[...words].map(escaped).join("|")}) )?("?)(${ids.map(escaped).join("|")})\\2(?![\\w-])`, "g");
  return text.replace(pattern, (_match, before: string, _quote: string, id: string) => `${before}${names.get(id)!}`);
}
