/**
 * What the running editor tools were compiled from, and whether an edit touched any of it. Most edits are of something
 * else, so the answer comes from comparing references: an edit replaces a document's content and a save an asset's
 * header, and the registry keeps its list while nothing in it changes.
 */
import { CODE_ASSET_TYPE, isClassAssetType } from "@haptic/core";
import type { ClassAssetRef } from "./class-asset-lookup";
import { assetHeaderDependencies } from "./asset-header-dependencies";

/** A listed asset as the comparison reads it. */
export type ToolSourceAsset = ClassAssetRef & { path: string; mtime?: number | null; header: { guid: string; type: string; dependencies?: readonly string[] } };

/** The open tabs' content by path and the registry's list, as they are at one moment. */
export interface ToolSourceSnapshot {
  open: ReadonlyMap<string, unknown>;
  assets: readonly ToolSourceAsset[];
  /**
   * When each Code asset's files were last written, by id: its source is in the `.ts` beside it, whose change alone
   * keeps the registry's entry and only writes the new time into it. So the times are copied.
   */
  codeTimes: ReadonlyMap<string, number | null>;
}

/** The open tabs and the registry's list as they are now. */
export function toolSourceSnapshot(documents: readonly { ref: { path: string }; content: unknown }[], assets: readonly ToolSourceAsset[]): ToolSourceSnapshot {
  return {
    open: new Map(documents.map((doc) => [doc.ref.path, doc.content])),
    assets,
    codeTimes: new Map(assets.flatMap((asset) => asset.header.type === CODE_ASSET_TYPE ? [[asset.header.guid, asset.mtime ?? null] as const] : [])),
  };
}

/** Assets that declare something generated code is made from: a member, a field, a pin. */
const DECLARING_TYPES: ReadonlySet<string> = new Set([
  "Enum", "Structure", "DataDefinition", "DataTree", "ScriptInterface", "GlobalEvent", "SaveGame", "InputAction", "InputAxis",
]);
const ANIMATION_GRAPH_TYPES: ReadonlySet<string> = new Set(["AnimationGraph2D", "AnimationGraph3D"]);

/** One lookup for each list of the registry, which is a new one only when something in it changes. */
const assetsById = new WeakMap<readonly ToolSourceAsset[], ReadonlyMap<string, ToolSourceAsset>>();
function byId(assets: readonly ToolSourceAsset[]): ReadonlyMap<string, ToolSourceAsset> {
  let found = assetsById.get(assets);
  if (!found) assetsById.set(assets, found = new Map(assets.map((asset) => [asset.header.guid, asset])));
  return found;
}

/**
 * The assets the compile of `documents` read, by id, so each is followed when it moves: theirs, `read` ones (the
 * project's Save Game), the types they use with the types those use, and a Class they name with its Animation Graphs,
 * whose variables a node compiles with. Not what such a Class names beyond that. One they name that is not there is
 * listed too: it may come back.
 */
export function editorToolSources(
  documents: readonly { path: string; content: unknown }[],
  { open, assets }: Pick<ToolSourceSnapshot, "open" | "assets">,
  read: readonly string[] = [],
): string[] {
  const byGuid = byId(assets);
  const byPath = new Map(assets.map((asset) => [asset.path, asset.header.guid]));
  const compiled = new Map(documents.flatMap(({ path, content }) => {
    const guid = byPath.get(path);
    return guid ? [[guid, content] as const] : [];
  }));
  const sources = new Set([...compiled.keys(), ...read]);
  const queue = [...sources];
  for (let guid = queue.pop(); guid !== undefined; guid = queue.pop()) {
    const asset = byGuid.get(guid);
    if (!asset) continue;
    const own = compiled.has(guid);
    const content = compiled.get(guid) ?? open.get(asset.path);
    const named = content && typeof content === "object"
      ? assetHeaderDependencies(asset.header.type, content as Record<string, unknown>, assets, asset.header.parentClass)
      : asset.header.dependencies ?? [];
    const follows = (type: string) => DECLARING_TYPES.has(type) ? own || !isClassAssetType(asset.header.type)
      : ANIMATION_GRAPH_TYPES.has(type) ? true : isClassAssetType(type) && own;
    for (const next of named) {
      const found = byGuid.get(next);
      if (sources.has(next) || (found ? !follows(found.header.type) : !own)) continue;
      sources.add(next);
      if (found) queue.push(next);
    }
  }
  return [...sources];
}

/**
 * Each Class and Code asset with its parent, which also decides which ones a tool inherits from or starts with, and each
 * Script Interface, which Code names in its source.
 */
const classes = (assets: readonly ToolSourceAsset[]) => new Set(assets.flatMap((asset) => isClassAssetType(asset.header.type) || asset.header.type === "ScriptInterface" ? [`${asset.path}\0${asset.header.parentClass ?? ""}`] : []));

/**
 * Whether one of `sources` changed between two moments: edited, saved, moved, deleted or back. Also whether a Class,
 * Code asset or Script Interface came, went, moved or got another Parent Class, which a tool inherits from or may have been waiting for.
 * `null` sources are not known: then any asset or open tab that changed counts.
 */
export function toolSourcesChanged(before: ToolSourceSnapshot, now: ToolSourceSnapshot, sources: readonly string[] | null): boolean {
  const [was, is] = [byId(before.assets), byId(now.assets)];
  const changed = (guid: string) => {
    const [old, current] = [was.get(guid), is.get(guid)];
    if (old === undefined || current === undefined) return old !== current;
    if (old.path !== current.path) return true;
    // A tab's content is what compiles, whatever its file's header says.
    const content = now.open.get(current.path);
    return content !== before.open.get(old.path) || (content === undefined &&
      (old.header !== current.header || before.codeTimes.get(guid) !== now.codeTimes.get(guid)));
  };
  if ((sources ?? [...is.keys()]).some(changed)) return true;
  if (before.assets === now.assets) return false;
  const [had, has] = [classes(before.assets), classes(now.assets)];
  return had.size !== has.size || [...had].some((entry) => !has.has(entry));
}
