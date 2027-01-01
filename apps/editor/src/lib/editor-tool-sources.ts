/**
 * What the running editor tools were compiled from, and whether an edit touched any of it. Most edits are of something
 * else, so the answer comes from comparing references: an edit replaces a document's content and a save an asset's
 * header, and the registry keeps its list while nothing in it changes.
 */
import { isClassAssetType } from "@haptic/core";
import type { ClassAssetRef } from "./class-asset-lookup";
import { assetHeaderDependencies } from "./asset-header-dependencies";

/** A listed asset as the comparison reads it. */
export type ToolSourceAsset = ClassAssetRef & { path: string; header: { guid: string; type: string; dependencies?: readonly string[] } };

/** The open tabs' content by path and the registry's list, as they are at one moment. */
export interface ToolSourceSnapshot {
  open: ReadonlyMap<string, unknown>;
  assets: readonly ToolSourceAsset[];
}

/** Assets that declare something generated code is made from: a member, a field, a pin. */
const DECLARING_TYPES: ReadonlySet<string> = new Set([
  "Enum", "Structure", "DataDefinition", "DataTree", "ScriptInterface", "GlobalEvent", "SaveGame", "InputAction", "InputAxis",
]);
const ANIMATION_GRAPH_TYPES: ReadonlySet<string> = new Set(["AnimationGraph2D", "AnimationGraph3D"]);

/**
 * The files the compile of `documents` read: theirs, the types they use with the types those use, and a Class they name
 * with its Animation Graphs, whose variables a node compiles with. Not what such a Class names beyond that.
 */
export function editorToolSourcePaths(
  documents: readonly { path: string; content: unknown }[],
  { open, assets }: ToolSourceSnapshot,
): string[] {
  const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset]));
  const byPath = new Map(assets.map((asset) => [asset.path, asset]));
  const compiled = new Map(documents.map(({ path, content }) => [path, content]));
  const paths = new Set(compiled.keys());
  const queue = [...paths];
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    const asset = byPath.get(path);
    if (!asset) continue;
    const content = compiled.get(path) ?? open.get(path);
    const named = content && typeof content === "object"
      ? assetHeaderDependencies(asset.header.type, content as Record<string, unknown>, assets, asset.header.parentClass)
      : asset.header.dependencies ?? [];
    const follows = (type: string) => DECLARING_TYPES.has(type) ? compiled.has(path) || !isClassAssetType(asset.header.type)
      : ANIMATION_GRAPH_TYPES.has(type) ? true : isClassAssetType(type) && compiled.has(path);
    for (const guid of named) {
      const next = byGuid.get(guid);
      if (!next || paths.has(next.path) || !follows(next.header.type)) continue;
      paths.add(next.path);
      queue.push(next.path);
    }
  }
  return [...paths];
}

/** Each Class and Code asset with its parent, which also decides which ones a tool inherits from or starts with. */
const classPaths = (assets: readonly ToolSourceAsset[]) => new Set(assets.flatMap((asset) => isClassAssetType(asset.header.type) ? [`${asset.path}\0${asset.header.parentClass ?? ""}`] : []));

/**
 * Whether one of `sources` changed between two moments, or a Class or Code asset came, went, moved or got
 * another Parent Class, which a tool inherits from or may have been waiting for. `null` sources are not known: anything counts.
 */
export function toolSourcesChanged(before: ToolSourceSnapshot, now: ToolSourceSnapshot, sources: readonly string[] | null): boolean {
  if (!sources) return true;
  if (sources.some((path) => before.open.get(path) !== now.open.get(path))) return true;
  if (before.assets === now.assets) return false;
  const wanted = new Set(sources);
  const headers = new Map(before.assets.flatMap((asset) => wanted.has(asset.path) ? [[asset.path, asset.header] as const] : []));
  // A tab's content is what compiles, whatever its file's header says.
  if (now.assets.some((asset) => wanted.has(asset.path) && !now.open.has(asset.path) && headers.get(asset.path) !== asset.header)) return true;
  // Sets, not lists: the registry puts a saved asset last.
  const [was, is] = [classPaths(before.assets), classPaths(now.assets)];
  return was.size !== is.size || [...was].some((path) => !is.has(path));
}
