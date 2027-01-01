import { assetTypeLabel, humanizePropertyLabel } from "@haptic/core";
import { AssetLoadError } from "@haptic/assets";
import { NAVMESH_EXPORT_TYPE, type GameAssetIndexEntry } from "@haptic/exporter";

/** What turns the ids in an error into names: the export's catalog, and the name of the actor in a render slot. */
export type PlayerNames = {
  assets?: readonly GameAssetIndexEntry[];
  actorName?: (slotId: number) => string | undefined;
};

type FindAsset = (guid: string) => GameAssetIndexEntry | undefined;

/**
 * The asset a generated entry (a compiled script, a nav mesh, a Landscape's terrain, a Font atlas) was made from: the
 * owner it states, or the one its id (`navmesh:<guid>`) holds.
 */
function ownerOf(entry: GameAssetIndexEntry, find: FindAsset): GameAssetIndexEntry | undefined {
  const separator = entry.guid.indexOf(":");
  const owner = entry.ownerGuid ?? (separator < 0 ? undefined : entry.guid.slice(separator + 1).split(":", 1)[0]);
  return owner === undefined || owner === entry.guid ? undefined : find(owner);
}

/** `"Second" (Levels/Second.hasset)`: the name and project path of an exported asset; empty when the export knows neither. */
export function assetNameAndPath(entry: GameAssetIndexEntry): string {
  return [entry.name && `"${entry.name}"`, entry.assetPath && `(${entry.assetPath})`].filter(Boolean).join(" ");
}

/** A generated entry's type as text: `FontMsdfAtlas` is "Font MSDF Atlas"; NavMesh is one word, as the editor writes it. */
const generatedTypeLabel = (type: string) =>
  type === NAVMESH_EXPORT_TYPE ? type : humanizePropertyLabel(type.charAt(0).toLowerCase() + type.slice(1));

/**
 * How a player reads an exported asset: `Scene "Second" (Levels/Second.hasset)`. A generated entry reads as its owner's,
 * `NavMesh of Scene "Second" (Levels/Second.hasset)`: its own name can hold the ids of what it was made for. Null when
 * the export names neither.
 */
export function exportedAssetName(entry: GameAssetIndexEntry, find: FindAsset): string | null {
  const owner = ownerOf(entry, find);
  const ownerName = owner && assetNameAndPath(owner);
  if (ownerName) return `${generatedTypeLabel(entry.type)} of ${assetTypeLabel(owner.type)} ${ownerName}`;
  const name = assetNameAndPath(entry);
  return name ? `${assetTypeLabel(entry.type)} ${name}` : null;
}

/** An entry the export made for another (`ownerOf`), also when it no longer knows that one. */
const isGenerated = (entry: GameAssetIndexEntry): boolean => entry.ownerGuid !== undefined || entry.guid.includes(":");

/** `Class "Enemy"`; an unnamed asset by its type, and a generated entry by its owner: `Compiled Script of Class "Enemy"`. */
function shortAssetName(entry: GameAssetIndexEntry, find: FindAsset): string {
  if (!isGenerated(entry)) return entry.name ? `${assetTypeLabel(entry.type)} "${entry.name}"` : `${assetTypeLabel(entry.type)} without a name`;
  const owner = ownerOf(entry, find);
  return owner && !isGenerated(owner) ? `${generatedTypeLabel(entry.type)} of ${shortAssetName(owner, find)}` : generatedTypeLabel(entry.type);
}

/** The assets a game asked for, as Play names them: `Scene Layer "HUD", Class "Enemy"`, never by an id or an internal type. */
export function requestedAssetNames(guids: readonly string[], find: FindAsset): string {
  return guids.map((guid) => {
    const asset = find(guid);
    return asset ? shortAssetName(asset, find) : "an asset this game does not include";
  }).join(", ");
}

/**
 * Why a load failed, in the user's terms. Ids the export can name read as names (`withNames`), and the asset the loader
 * failed on is named unless the reason names it. An id of anything else in the text, which nothing here can tell from a
 * word, stays.
 */
export function loadFailureReason(error: unknown, assets: readonly GameAssetIndexEntry[]): string {
  if (!(error instanceof AssetLoadError)) return withNames(error instanceof Error ? error.message : String(error), { assets });
  const find: FindAsset = (guid) => assets.find((entry) => entry.guid === guid);
  const entry = find(error.assetId);
  const failed = requestedAssetNames([error.assetId], find);
  const reason = withAssetNames(error.reason, assets, (other) => shortAssetName(other, find), entry ? undefined : [error.assetId, failed]);
  const named = entry && exportedAssetName(entry, find);
  return reason.includes(failed) || (named && reason.includes(named)) ? reason : `${failed}: ${reason}`;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every asset the export knows, by name. The type or "Asset" before an id goes with it, as the name says the type. Whole
 * ids only: a generated entry's id holds its owner's, and one the export does not know may hold one it does. An entry
 * without a name stays, unless `unnamed` says how it reads; `other` is an id the export lacks, with how that reads.
 */
function withAssetNames(text: string, assets: readonly GameAssetIndexEntry[], unnamed?: (entry: GameAssetIndexEntry) => string, other?: readonly [id: string, name: string]): string {
  const held = assets.filter((entry) => text.includes(entry.guid));
  if (!held.length && !other) return text;
  const byGuid = new Map(assets.map((entry) => [entry.guid, entry]));
  return assetNamer(held, (guid) => byGuid.get(guid), unnamed, other)(text);
}

/** Puts the names of `held`, the assets a text may hold, in place of their ids (`withAssetNames`). */
function assetNamer(held: readonly GameAssetIndexEntry[], find: FindAsset, unnamed?: (entry: GameAssetIndexEntry) => string, other?: readonly [id: string, name: string]): (text: string) => string {
  const names = new Map(held.flatMap((entry) => {
    const name = exportedAssetName(entry, find) ?? unnamed?.(entry);
    return name ? [[entry.guid, name] as const] : [];
  }));
  if (other) names.set(...other);
  if (!names.size) return (text) => text;
  const types = ["Asset", ...held.flatMap((entry) => [entry.type, assetTypeLabel(entry.type), generatedTypeLabel(entry.type)])];
  const words = new Set(types.flatMap((type) => [type, type.toLowerCase()]));
  // Longest first: `navmesh:<guid>` before the Scene's own guid inside it.
  const ids = [...names.keys()].sort((a, b) => b.length - a.length);
  const any = (values: Iterable<string>) => [...values].sort((a, b) => b.length - a.length).map(escaped).join("|");
  // The renderer names a Material `material:<guid>`, and its unlit variant `material:<guid>:unlit`.
  const pattern = new RegExp(`(^|[^\\w:%-])(?:(?:${any(words)}) )?("?)(?:material:)?(${any(ids)})(?::unlit)?\\2(?![\\w%-]|:[\\w%])`, "g");
  return (text) => text.replace(pattern, (_match, before: string, _quote: string, id: string) => `${before}${names.get(id)!}`);
}

/** `for "actor-12|<component id>"`: how the renderer's errors say which mesh they are about (`playComponentMeshName`). */
const ACTOR_MESH = /\b(for|of) "actor-(\d+)(?:\|[^"]*)?"/g;

const withActorNames = (text: string, actorName: PlayerNames["actorName"]): string =>
  text.replace(ACTOR_MESH, (_match, word: string, slotId: string) => {
    const name = actorName?.(Number(slotId));
    return `${word} ${name ? `actor "${name}"` : "an actor"}`;
  });

/**
 * `text` with names in place of the ids it holds, whichever part of the engine wrote it. An asset id the export cannot
 * name stays; an actor without a name here reads as "an actor".
 */
export function withNames(text: string, { assets, actorName }: PlayerNames): string {
  const actors = withActorNames(text, actorName);
  return assets ? withAssetNames(actors, assets) : actors;
}

/** An asset id as `newGuid` makes them: a UUID, or `guid-<time>-<hex>` in an editor whose page has none. */
const ASSET_ID = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}|guid-\d+-[\da-f]+/gi;

/**
 * `withNames` for a game's log, which may get a line on every tick. A line without an id costs one test; the first with
 * one reads the catalog, and each after it only the assets it names.
 */
export function lineNamer({ assets, actorName }: PlayerNames): (text: string) => string {
  let catalog: { byGuid: Map<string, GameAssetIndexEntry>; byId: Map<string, GameAssetIndexEntry[]> } | undefined;
  /** What named the last line's assets: an error thrown on every tick holds the same ones. */
  let last: { held: string; named: (text: string) => string } | undefined;
  return (text) => {
    const line = withActorNames(text, actorName);
    const ids = line.match(ASSET_ID);
    if (!ids || !assets) return line;
    if (!catalog) {
      catalog = { byGuid: new Map(assets.map((entry) => [entry.guid, entry])), byId: new Map() };
      // Under each id its own holds: a generated entry's has its owner's.
      for (const [guid, entry] of catalog.byGuid) for (const id of guid.match(ASSET_ID) ?? []) {
        const others = catalog.byId.get(id);
        if (others) others.push(entry); else catalog.byId.set(id, [entry]);
      }
    }
    const { byGuid, byId } = catalog;
    const held = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []).filter((entry) => line.includes(entry.guid));
    const key = held.map((entry) => entry.guid).join(" ");
    if (last?.held !== key) last = { held: key, named: assetNamer(held, (guid) => byGuid.get(guid)) };
    return last.named(line);
  };
}
