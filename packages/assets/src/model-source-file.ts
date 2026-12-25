import { foldNameCase } from "@haptic/core";
import type { ContentRoot } from "./content-root";
import type { HassetHeader } from "./hasset";
import { baseName } from "./importers/util";
import { parentPath } from "./registry-paths";
import type { IndexedAsset } from "./registry-types";

/**
 * Model files in a content root: a `.glb` that another app saves among the assets is imported where it lies, and the
 * Model made from it follows it. A newer version of the file then updates that Model and the assets that came with it,
 * under their guids, instead of making others (`registry-model-source.ts`).
 */

/**
 * The header payload key of the file a Model follows (`ModelSourceFile`). It is no part of the Model's document, so Undo
 * never brings an older one back and games never carry it; a save keeps it (`keptModelSource`) and a copy drops it.
 */
export const MODEL_SOURCE_META = "sourceFile";

/** The asset one part of a model file became, so a newer version of the file finds it again. */
export interface ModelSourcePart {
  guid: string;
  /** Digest of the document the import wrote, for a Material: one that still holds it was not edited since, and takes the newer version's. */
  imported?: string;
}

export interface ModelSourceFile {
  /** Its path in the Model's content root. */
  path: string;
  /** Size and digest of the version imported last. */
  size: number;
  sha256: string;
  /** Digest of the Simple Collision the import made, which people edit too. */
  collision?: string;
  /** By asset type and imported name (`modelPartKey`). */
  parts: Record<string, ModelSourcePart>;
}

/** A model file as its folder lists it. */
export interface ModelSourceEntry {
  rootId: string;
  /** Project path, root prefix included. */
  path: string;
  size: number | null;
  mtime: number | null;
}

export interface ModelSourceMatch {
  file: ModelSourceEntry;
  /** The Model that follows it, or null for a file none does. */
  model: IndexedAsset | null;
}

/** Only GLB: one file that holds everything, as a glTF's or OBJ's other files may not be written yet. */
export const isModelSourceFileName = (name: string): boolean => /\.glb$/i.test(name) && !name.startsWith(".");

export const modelPartKey = (type: string, importedName: string): string => `${type}:${importedName}`;

const lastSegment = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const text = (value: unknown): string | undefined => typeof value === "string" && value.length > 0 ? value : undefined;

/** The file a Model follows, from its header; null for one that follows none, or another asset. */
export function storedModelSource(header: Pick<HassetHeader, "type" | "payload">): ModelSourceFile | null {
  const stored = header.type === "Model" ? header.payload?.[MODEL_SOURCE_META] as Partial<ModelSourceFile> | undefined : undefined;
  const path = text(stored?.path), sha256 = text(stored?.sha256);
  if (!stored || !path || !sha256 || typeof stored.size !== "number") return null;
  const parts: Record<string, ModelSourcePart> = {};
  for (const [key, part] of Object.entries(stored.parts ?? {})) {
    const guid = text((part as Partial<ModelSourcePart> | null)?.guid), imported = text((part as Partial<ModelSourcePart> | null)?.imported);
    if (guid) parts[key] = { guid, ...(imported ? { imported } : {}) };
  }
  const collision = text(stored.collision);
  return { path, size: stored.size, sha256, ...(collision ? { collision } : {}), parts };
}

/** What a save of a Model's document carries over from the header it replaces. */
export function keptModelSource(payload: Record<string, unknown> | undefined): Record<string, unknown> {
  return payload && MODEL_SOURCE_META in payload ? { [MODEL_SOURCE_META]: payload[MODEL_SOURCE_META] } : {};
}

/** A copy's header payload: the file goes on belonging to the original. */
export function withoutModelSource(payload: Record<string, unknown>): Record<string, unknown> {
  if (!(MODEL_SOURCE_META in payload)) return payload;
  const { [MODEL_SOURCE_META]: _dropped, ...rest } = payload;
  void _dropped;
  return rest;
}

/** `path` within its content root. */
export const pathInRoot = (root: Pick<ContentRoot, "pathPrefix">, path: string): string => path.slice(root.pathPrefix.length + 1);

/**
 * Each file with the Model that follows it: the one that names its path; else one beside it that names a file of that
 * name at a path where none is any more (their folder was moved or renamed); else one beside it that follows no file and
 * has the file's name, which somebody imported by hand before. A Model belongs to one file at most.
 */
export function matchModelSources(
  files: readonly ModelSourceEntry[],
  assets: readonly IndexedAsset[],
  roots: readonly Pick<ContentRoot, "id" | "pathPrefix">[],
): ModelSourceMatch[] {
  const prefixes = new Map(roots.map((root) => [root.id, root]));
  const listed = new Set(files.map((file) => file.path));
  const byPath = new Map<string, IndexedAsset>(), moved = new Map<string, IndexedAsset>(), byName = new Map<string, IndexedAsset>();
  const beside = (path: string, name: string) => `${parentPath(path)}/${foldNameCase(name)}`;
  const add = (map: Map<string, IndexedAsset>, key: string, model: IndexedAsset) => { if (!map.has(key)) map.set(key, model); };
  for (const model of assets) {
    const root = prefixes.get(model.rootId);
    if (model.placeholder || model.header.type !== "Model" || !root) continue;
    const source = storedModelSource(model.header);
    if (!source) add(byName, beside(model.path, model.header.name), model);
    else if (listed.has(`${root.pathPrefix}/${source.path}`)) add(byPath, `${root.pathPrefix}/${source.path}`, model);
    else add(moved, beside(model.path, lastSegment(source.path)), model);
  }
  return files.map((file) => {
    const name = lastSegment(file.path);
    return { file, model: byPath.get(file.path) ?? moved.get(beside(file.path, name)) ?? byName.get(beside(file.path, baseName(name))) ?? null };
  });
}

/**
 * Whether a listed file may hold another version than the one its Model has: another size, or a time after the Model was
 * written, which happens once its file is read. Only reading it tells for sure.
 */
export function modelFileMayDiffer(file: ModelSourceEntry, model: IndexedAsset): boolean {
  const source = storedModelSource(model.header);
  if (!source || (file.size !== null && file.size !== source.size)) return true;
  return file.mtime === null || model.mtime == null || file.mtime >= model.mtime;
}

/** Whether a GLB is all there: its header says how long it is, and another app may still be writing it. */
export function isWholeGlb(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0, true) === 0x46546c67 && view.getUint32(8, true) <= bytes.byteLength;
}
