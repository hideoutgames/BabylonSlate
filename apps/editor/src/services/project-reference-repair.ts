import { CODE_ASSET_TYPE, codeSourcePathFor, isClassAssetType, isCodeAssetPath, isStorageNotFound } from "@haptic/core";
import {
  documentKindForAssetType,
  PROJECT_FILE,
  type AssetDocumentKind,
  type CodeAssetPayload,
  type ProjectDocument,
  type ProjectStorage,
  type SerializedGraph,
  type SerializedScene,
  type SerializedSceneLayer,
} from "@haptic/core";
import {
  clearDeletedAssetRefs,
  createReadAhead,
  fallbackParentClass,
  isTracePath,
  moveStorageFile,
  replaceClassAssetReferences,
  sha256Hex,
  unfollowedCodeClassName,
  type AssetRegistry,
  type ClassAssetReplacement,
  type ClassNote,
  type IndexedAsset,
  type MoveNotes,
  type PluginDescriptor,
  type StoredValueTypes,
} from "@haptic/assets";
import { validateClassDeletionReplacements } from "../lib/class-deletion";
import { classIdFromClassAsset, classLineageAuthoredComponents, isEngineClassId } from "../lib/class-asset-lookup";
import { isPluginDocumentReadOnly } from "../lib/plugin-ui";
import { storedValueTypes } from "./member-reference-scan";
import { CodeSourceChangedError } from "./code-source-conflict";
import type { ProjectService } from "./project-service";

/** Stored payloads requested at once by a pass over every document: the one being looked at plus the seven after it. */
const REPAIR_READS = 8;

type StoredDocument = { type: string; version: number; payload: Record<string, unknown> };
type DocumentContent = Awaited<ReturnType<ProjectService["loadDocument"]>>;

/** The project reads and writes that rewrite references across its assets. */
export interface ReferenceRepairHost extends Pick<ProjectService, "loadDocument" | "saveDocument" | "remountRegistry"> {
  readonly storage: ProjectStorage;
  registry(): AssetRegistry | null;
  plugins(): readonly PluginDescriptor[];
  storageFor(path: string): ProjectStorage;
  /** What `read` gives for the asset file at `path`, or where a rename or move takes it meanwhile (`readSourceSnapshot`). */
  readAssetFile<T>(path: string, read: (path: string) => Promise<T>): Promise<T>;
  /** The stored payload `loadDocument` starts from, read from the file as it is now. */
  readDocumentToRewrite(kind: AssetDocumentKind, path: string): Promise<StoredDocument>;
  /** What `loadDocument` makes of a stored payload. */
  documentContent(kind: AssetDocumentKind, raw: StoredDocument): DocumentContent;
  /** Where a rename that runs is noted for the project's next open; null while there is no such place. */
  moveNotes(): MoveNotes | null;
  /**
   * Taken before a rewrite of a Code asset's `.ts` from `rewriteOf` to `written`: puts the file back, and the revision
   * its tab knows. Resolves false, leaving the file alone, when it holds neither text (another app saved it).
   */
  backupCodeSource(path: string, rewriteOf: string, written: string): Promise<() => Promise<boolean>>;
}

/**
 * What each Class's parent is once `replacements` are made, read while the Classes being deleted are still listed. A
 * replacement takes the children. With None they go to the deleted Class's own parent, past any deleted with it, so an
 * Actor's child stays an Actor; a Code child keeps the deleted Parent, which its source extends, so it stops with a
 * Parent error until another is chosen rather than running as something else.
 */
export function classParentsAfter(replacements: readonly ClassAssetReplacement[], assets: readonly IndexedAsset[]) {
  const cleared = new Set(replacements.flatMap((entry) => (entry.replacement ? [] : [entry.classId])));
  const replaced = new Map(replacements.flatMap((entry) => (entry.replacement ? [[entry.classId, entry.replacement.classId] as const] : [])));
  const parents = new Map(assets.flatMap((asset) =>
    isClassAssetType(asset.header.type) ? [[classIdFromClassAsset(asset), asset.header.parentClass ?? null] as const] : []));
  return (asset: IndexedAsset) => {
    const from = asset.header.parentClass ?? null;
    const left = asset.header.type === CODE_ASSET_TYPE ? from : fallbackParentClass(from, cleared, (id) => parents.get(id));
    return {
      parentClass: left === null ? null : (replaced.get(left) ?? left),
      /** Its deleted parent's lineage authored components, which leave with it. */
      leavesComponents: from !== null && left !== from && classLineageAuthoredComponents(from, assets),
    };
  };
}

/**
 * A Class that left a lineage with components: one that never authored its own keeps an empty list, so its instances
 * drop that lineage's rows rather than keeping them as a Class that never had components would.
 */
export function withoutParentComponents<T>(content: T): T {
  return Array.isArray((content as { components?: unknown }).components) ? content : { ...content, components: [] };
}

/**
 * Refuses (throws) when the Code at `path` names a Class its source cannot follow to its new class id
 * (`unfollowedCodeClassName`), before any file changes: its code would name a Class that is gone.
 */
export function refuseUnfollowedCodeClassName(
  path: string,
  content: unknown,
  replacements: readonly ClassAssetReplacement[],
  types: StoredValueTypes,
): void {
  const kept = unfollowedCodeClassName(content, replacements, types);
  if (!kept) return;
  const to = kept.replacement!.classId;
  throw new Error(`${path} names ${kept.classId} in its code, which cannot become ${to}: the code already uses the name ${to}, or it is not a name code can write. Change the code first.`);
}

/** Where the asset is now: a move or delete can overlap these operations, which read many files before they write. Null once it is deleted. */
const pathNow = (host: ReferenceRepairHost, guid: string): string | null => host.registry()?.getByGuid(guid)?.path ?? null;

async function planClassReferenceReplacements(
  host: ReferenceRepairHost,
  replacements: readonly ClassAssetReplacement[],
  deletingGuids: ReadonlySet<string>,
  onProgress?: (path: string) => Promise<void>,
) {
  const registry = host.registry();
  if (!registry) throw new Error("The asset registry is unavailable.");
  const assets = registry.list();
  const typesOf = storedValueTypes(registry);
  const parentAfter = classParentsAfter(replacements, assets);
  const plans: Array<{
    kind: AssetDocumentKind;
    guid: string;
    path: string;
    content: DocumentContent;
    parentClass: string | null;
    /** The text read from a Code asset's `.ts`, which its rewrite replaces. */
    rewriteOf?: string;
  }> = [];
  // Any document may hold the Class's id, so each one is read. The next few are requested while one is walked; what is
  // refused, and in which order, stays that of one document at a time. A Code document also needs its `.ts`.
  const documents = assets.flatMap((asset) => {
    const kind = documentKindForAssetType(asset.header.type);
    return !kind || kind === "trace" || deletingGuids.has(asset.header.guid) ? [] : [{ asset, kind }];
  });
  const readContent = createReadAhead(REPAIR_READS, async ({ asset, kind }: (typeof documents)[number]) => {
    const path = pathNow(host, asset.header.guid) ?? asset.path;
    return kind === "code" ? host.loadDocument(kind, path) : host.documentContent(kind, await host.readDocumentToRewrite(kind, path));
  });
  for (const [index, { asset, kind }] of documents.entries()) {
    await onProgress?.(asset.path);
    let content: DocumentContent;
    try { content = await readContent(documents, index); }
    catch (error) {
      if (pathNow(host, asset.header.guid) === null) continue;
      throw error;
    }
    refuseUnfollowedCodeClassName(asset.path, content, replacements, typesOf(asset.path));
    const walked = replaceClassAssetReferences(content, replacements, typesOf(asset.path));
    // A Code child names its parent's class in its source, which a renamed asset file does not change: only its
    // header's parent id follows here, and its next save stamps it from the source again.
    const { parentClass, leavesComponents } = parentAfter(asset);
    if (!walked.changed && parentClass === (asset.header.parentClass ?? null) &&
      !replaceClassAssetReferences(asset.header.dependencies, replacements).changed) continue;
    if (registry.getRoot(asset.rootId)?.readOnly || isPluginDocumentReadOnly(host.plugins(), asset.path)) {
      throw new Error(`${asset.path} is read-only and still references a selected Class.`);
    }
    plans.push({ kind, guid: asset.header.guid, path: asset.path, content: leavesComponents ? withoutParentComponents(walked.value) : walked.value, parentClass,
      rewriteOf: kind === "code" ? (content as unknown as CodeAssetPayload).source : undefined });
  }
  return plans;
}

/** The current bytes of each planned referrer that is still there, and of the `.ts` a Code plan changes, to restore if a later write fails. */
function backupFiles(host: ReferenceRepairHost, plans: ReadonlyArray<{ guid: string; path: string; content: DocumentContent; rewriteOf?: string }>) {
  return Promise.all(plans.map(({ guid, path: planned, content, rewriteOf }) =>
    host.readAssetFile(pathNow(host, guid) ?? planned, async (path) => {
      const storage = host.storageFor(path);
      const written = rewriteOf === undefined ? undefined : (content as unknown as CodeAssetPayload).source;
      const restoreSource = rewriteOf !== undefined && written !== undefined && written !== rewriteOf
        ? await host.backupCodeSource(path, rewriteOf, written)
        : undefined;
      return { guid, path, storage, bytes: await storage.readBinary(path), restoreSource };
    }).catch((error: unknown) => {
      if (pathNow(host, guid) === null) return null;
      throw error;
    })));
}

/** Puts back the `.ts` of each plan attempted before `error`; returns the ones that could not be. */
async function restoreCodeSources(attempted: Awaited<ReturnType<typeof backupFiles>>, error: unknown): Promise<string[]> {
  const failures: string[] = [];
  for (const [index, backup] of attempted.entries()) {
    if (!backup?.restoreSource) continue;
    const { path, restoreSource } = backup;
    // The write that was refused wrote nothing: its file holds the outside edit that refused it.
    const refused = index === attempted.length - 1 && error instanceof CodeSourceChangedError;
    const restored = await restoreSource().catch(() => false);
    if (!restored && !refused) failures.push(codeSourcePathFor(path));
  }
  return failures;
}

/** Validate all referrers before writing replacements; never delete a Class here. */
export async function replaceClassReferencesBeforeDelete(
  host: ReferenceRepairHost,
  replacements: readonly ClassAssetReplacement[],
  deletingGuids: ReadonlySet<string>,
  onProgress?: (path: string) => Promise<void>,
  options?: {
    /** Refuses (rejects) before any file changes, given every referrer that would be rewritten. */
    beforeWrite?: (paths: string[]) => Promise<void> | void;
  },
): Promise<void> {
  const registry = host.registry();
  if (!registry) throw new Error("The asset registry is unavailable.");
  validateClassDeletionReplacements(replacements, registry.list(), deletingGuids);
  const plans = await planClassReferenceReplacements(host, replacements, deletingGuids, onProgress);
  await options?.beforeWrite?.(plans.map((plan) => plan.path));
  // Like a Class rename, the referrers are rewritten together or not at all.
  // Each plan replaces the text just read from its file, so a Code file edited outside before is rewritten, not refused.
  await writePlansTogether(host, plans, "Replacing Class references", onProgress);
}

/** Saves every plan, or, when one save fails, restores the files written so far and rethrows. */
async function writePlansTogether(
  host: ReferenceRepairHost,
  plans: ReadonlyArray<{ kind: AssetDocumentKind; guid: string; path: string; content: DocumentContent; parentClass: string | null; rewriteOf?: string }>,
  operation: string,
  onProgress?: (path: string) => Promise<void>,
): Promise<void> {
  const backups = await backupFiles(host, plans);
  let attempted = 0;
  try {
    for (const plan of plans) {
      await onProgress?.(plan.path);
      attempted += 1;
      const path = pathNow(host, plan.guid);
      if (path !== null) await host.saveDocument(plan.kind, path, plan.content, { parentClass: plan.parentClass, rewriteOf: plan.rewriteOf });
    }
  } catch (error) {
    const failures: string[] = [];
    for (const backup of backups.slice(0, attempted)) {
      const path = backup && pathNow(host, backup.guid);
      try { if (path) await backup.storage.writeBinary(path, backup.bytes); }
      catch { failures.push(path!); }
    }
    failures.push(...await restoreCodeSources(backups.slice(0, attempted), error));
    try { await host.remountRegistry({ reread: true }); }
    catch { failures.push("Asset Registry"); }
    if (failures.length) throw new Error(`${operation} failed and some files could not be restored: ${failures.join(", ")}. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    throw error;
  }
}

/**
 * Rewrites the stored documents of `guids` with `rewrite` (null leaves one as
 * it is), together or not at all, as a Class reference replacement does. A
 * read-only asset that `rewrite` would change refuses the whole operation.
 * Returns the paths written.
 */
export async function rewriteAssetDocuments(
  host: ReferenceRepairHost,
  guids: Iterable<string>,
  rewrite: (content: DocumentContent, asset: IndexedAsset) => DocumentContent | null,
  options?: {
    /** Refuses (rejects) before any file changes, given every asset that would be rewritten. */
    beforeWrite?: (paths: string[]) => Promise<void> | void;
  },
): Promise<string[]> {
  const registry = host.registry();
  if (!registry) throw new Error("The asset registry is unavailable.");
  const plans: Array<{ kind: AssetDocumentKind; guid: string; path: string; content: DocumentContent; parentClass: string | null }> = [];
  for (const guid of new Set(guids)) {
    const asset = registry.getByGuid(guid);
    const kind = asset && !asset.placeholder ? documentKindForAssetType(asset.header.type) : undefined;
    if (!asset || !kind || kind === "trace") continue;
    const content = rewrite(await host.loadDocument(kind, asset.path), asset);
    if (content === null) continue;
    if (registry.getRoot(asset.rootId)?.readOnly || isPluginDocumentReadOnly(host.plugins(), asset.path)) {
      throw new Error(`${asset.path} is read-only and cannot be updated.`);
    }
    plans.push({ kind, guid, path: asset.path, content, parentClass: asset.header.parentClass ?? null });
  }
  await options?.beforeWrite?.(plans.map((plan) => plan.path));
  await writePlansTogether(host, plans, "Updating stored values");
  return plans.flatMap((plan) => pathNow(host, plan.guid) ?? []);
}

/** A Class rename failed, and what it had written could not all be put back. */
class ClassRenameLeftError extends Error {}

/** Rename a Class and its name-based referrers as one recoverable file operation. */
export async function renameAsset(host: ReferenceRepairHost, guid: string, newName: string, options?: {
  /** Validate locks and persist recovery before any files change. */
  beforeWrite?: (paths: string[]) => Promise<void>;
}): Promise<IndexedAsset> {
  const registry = host.registry();
  const before = registry?.getByGuid(guid);
  if (!registry || !before) throw new Error("The asset is unavailable.");
  // The file-name rule picks the path; a Class's class id (its stem) is unique among project and engine classes.
  const rename = { classIdTaken: isEngineClassId };
  const nextPath = registry.renamedAssetPath(guid, newName, rename);
  if (!isClassAssetType(before.header.type)) {
    await options?.beforeWrite?.([before.path, nextPath]);
    return registry.renameAsset(guid, newName, rename);
  }
  const classId = classIdFromClassAsset(before);
  const nextClassId = classIdFromClassAsset({ ...before, path: nextPath });
  if (classId === nextClassId) {
    await options?.beforeWrite?.([before.path, nextPath]);
    return registry.renameAsset(guid, newName, rename);
  }
  const replacements = [{ guid, classId, replacement: { guid, classId: nextClassId } }];
  const plans = await planClassReferenceReplacements(host, replacements, new Set());
  const backups = await backupFiles(host, plans);
  const { original, originalSource } = await host.readAssetFile(pathNow(host, guid) ?? before.path, async (path) => {
    const storage = host.storageFor(path);
    return {
      // Read first: once a move has taken the `.ts`, the file is no longer here either.
      originalSource: isCodeAssetPath(path) ? await storage.readBinary(codeSourcePathFor(path)).catch((error: unknown) => {
        if (isStorageNotFound(error)) return null;
        throw error;
      }) : null,
      original: await storage.readBinary(path),
    };
  }).catch((error: unknown) => {
    throw pathNow(host, guid) === null ? new Error(`"${before.header.name}" is no longer in the project.`, { cause: error }) : error;
  });
  const projectText = await host.storage.readText(PROJECT_FILE);
  const project = JSON.parse(projectText) as ProjectDocument;
  const settings = replaceClassAssetReferences(project.settings, replacements);
  await options?.beforeWrite?.([before.path, nextPath, ...plans.map((plan) => plan.path), ...(settings.changed ? [PROJECT_FILE] : [])]);
  const notes = host.moveNotes();
  const renameAll = async (): Promise<IndexedAsset> => {
    const renamed = await registry.renameAsset(guid, newName, rename);
    // A rename keeps the folder and a move the name, so this is where the asset was just before.
    const renamedFrom = renamed.path.slice(0, renamed.path.lastIndexOf("/")) + before.path.slice(before.path.lastIndexOf("/"));
    let attempted = 0;
    try {
      // The plans name the class id that was free when they were made.
      if (classIdFromClassAsset(renamed) !== nextClassId) throw new Error(`Another Class took the name ${nextClassId} while "${before.header.name}" was being renamed. Rename it again.`);
      // As before a Class delete, each plan replaces its file's own text, so a Code file edited outside before is rewritten, not refused.
      for (const plan of plans) {
        attempted += 1;
        const path = pathNow(host, plan.guid);
        if (path !== null) await host.saveDocument(plan.kind, path, plan.content, { parentClass: plan.parentClass, rewriteOf: plan.rewriteOf });
      }
      if (settings.changed) await host.storage.writeText(PROJECT_FILE, JSON.stringify({ ...project, settings: settings.value }, null, 2));
      return registry.getByGuid(guid)!;
    } catch (error) {
      // A persistent storage failure must not prevent attempts to restore the
      // other files. Retain both Class copies if its original cannot be restored.
      const failures: string[] = [];
      const restore = async (path: string, write: () => Promise<unknown>) => {
        try { await write(); return true; }
        catch { failures.push(path); return false; }
      };
      const storage = host.storageFor(renamed.path);
      // Moved back, not written and removed: a name that differs only by letter case is the same file on
      // macOS, Windows and iOS disks, where removing the new name would remove the restored original.
      const moveBack = (from: string, to: string, bytes: Uint8Array, id?: string) =>
        restore(to, () => (from === to ? storage.writeBinary(to, bytes) : moveStorageFile(storage, from, to, bytes, bytes, id)));
      const moveFilesBack = async (id?: string) => {
        const back = await moveBack(renamed.path, renamedFrom, original, id);
        const sourceBack = !originalSource || await moveBack(codeSourcePathFor(renamed.path), codeSourcePathFor(renamedFrom), originalSource, id);
        if (!back || !sourceBack) throw new Error("The Class could not be moved back.");
      };
      // Its text first, where the file is: the move back leaves two of the same then, if it is cut short.
      if (originalSource) await restore(codeSourcePathFor(renamed.path), () => storage.writeBinary(codeSourcePathFor(renamed.path), originalSource));
      const bytes = notes && storage === host.storage && renamed.path !== renamedFrom ? await storage.readBinary(renamed.path).catch(() => null) : null;
      const digests = bytes && { from: await sha256Hex(bytes), to: await sha256Hex(original) };
      // What could not be moved is in `failures`.
      await (digests
        ? notes!.during(storage, { kind: "asset", guid, name: before.header.name, from: renamed.path, to: renamedFrom, digests }, moveFilesBack)
        : moveFilesBack()).catch(() => {});
      for (const backup of backups) {
        const path = backup && pathNow(host, backup.guid);
        if (path && backup.guid !== guid) await restore(path, () => backup.storage.writeBinary(path, backup.bytes));
      }
      failures.push(...await restoreCodeSources(backups.slice(0, attempted), error));
      await restore(PROJECT_FILE, () => host.storage.writeText(PROJECT_FILE, projectText));
      await restore("Asset Registry", () => host.remountRegistry({ reread: true }).then(() => {}));
      if (failures.length) throw new ClassRenameLeftError(`Class rename failed and some files could not be restored: ${failures.join(", ")}. ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      throw error;
    }
  };
  return notes
    ? notes.duringClassRename({ kind: "class", guid, name: newName, from: classId, to: nextClassId }, renameAll, (error) => !(error instanceof ClassRenameLeftError))
    : renameAll();
}

/**
 * Ends the rename of a Class that a page left in the middle: whatever names it by the id it does not have takes the one
 * it has, whichever of the two its file was left with. `message` is for the Output Log, null when nothing was left.
 */
export async function settleClassRename(host: ReferenceRepairHost, note: ClassNote): Promise<{ message: string | null; replacements: ClassAssetReplacement[] }> {
  const nothing = { message: null, replacements: [] };
  const registry = host.registry(), asset = registry?.getByGuid(note.guid);
  if (!registry || !asset) return nothing;
  const classId = classIdFromClassAsset(asset);
  // Renamed again since, by another app.
  if (classId !== note.from && classId !== note.to) return nothing;
  const left = classId === note.to ? note.from : note.to;
  if (registry.list().some((other) => isClassAssetType(other.header.type) && classIdFromClassAsset(other) === left)) {
    return { ...nothing, message: `Renaming ${note.from} to ${note.to} had been cut short, and another Class is named ${left} now: what still names ${left} was left as it is.` };
  }
  const replacements = [{ guid: note.guid, classId: left, replacement: { guid: note.guid, classId } }];
  const plans = await planClassReferenceReplacements(host, replacements, new Set());
  await writePlansTogether(host, plans, "Replacing Class references");
  const project = JSON.parse(await host.storage.readText(PROJECT_FILE)) as ProjectDocument;
  const settings = replaceClassAssetReferences(project.settings, replacements);
  if (settings.changed) await host.storage.writeText(PROJECT_FILE, JSON.stringify({ ...project, settings: settings.value }, null, 2));
  const files = plans.length + (settings.changed ? 1 : 0);
  if (files === 0) return nothing;
  const which = files === 1 ? "1 file that still named" : `${files} files that still named`;
  return { replacements, message: `Renaming ${note.from} to ${note.to} had been cut short: ${which} ${left} now ${files === 1 ? "names" : "name"} ${classId}.` };
}

/** See `ProjectService.clearDeletedAssetReferences`. */
export async function clearDeletedAssetReferences(
  host: ReferenceRepairHost,
  deletedGuids: ReadonlySet<string>,
  options: {
    deletedClassNames?: ReadonlySet<string>;
    onProgress?: (path: string) => Promise<void>;
    /** Why a referrer must not be rewritten (someone else's lock); it is reported, not written. */
    refuse?: (path: string) => string | null;
  } = {},
): Promise<Array<{ path: string; error: unknown }>> {
  const registry = host.registry();
  const deletedClassNames = options.deletedClassNames ?? new Set();
  if (!registry) return [];
  if (deletedGuids.size === 0 && deletedClassNames.size === 0) return [];

  const failed: Array<{ path: string; error: unknown }> = [];
  const assets = registry.list();
  // The walk replaces any string equal to a deleted guid, wherever a document keeps it, so the
  // typed dependency metadata in the headers cannot say which documents are unaffected: every
  // writable document is still read. The stored payloads of the next few are requested while one
  // is repaired; migration bookkeeping, the walk and the save stay one document at a time, in
  // catalog order, since a save changes the headers the next walk consults.
  const repairable = assets.filter((asset) => {
    const kind = documentKindForAssetType(asset.header.type);
    return kind && kind !== "trace" && !isTracePath(asset.path) && !deletedGuids.has(asset.header.guid)
      && !registry.getRoot(asset.rootId)?.readOnly && !isPluginDocumentReadOnly(host.plugins(), asset.path);
  });
  const repairableIndex = new Map(repairable.map((asset, index) => [asset, index] as const));
  const readStored = createReadAhead(REPAIR_READS, (asset: IndexedAsset) =>
    host.readDocumentToRewrite(documentKindForAssetType(asset.header.type)!, pathNow(host, asset.header.guid) ?? asset.path));
  for (const asset of assets) {
    if (deletedGuids.has(asset.header.guid)) continue;
    const root = registry.getRoot(asset.rootId);
    if (root?.readOnly) continue;
    if (isPluginDocumentReadOnly(host.plugins(), asset.path)) continue;
    const kind = documentKindForAssetType(asset.header.type);
    if (!kind) continue;

    await options.onProgress?.(asset.path);

    let content:
      | SerializedScene
      | SerializedSceneLayer
      | SerializedGraph
      | Record<string, unknown>;
    try {
      const position = repairableIndex.get(asset);
      let stored: StoredDocument | undefined;
      if (position !== undefined) {
        // A save that syncs plugins unmounts and remounts their roots, which can fail a read
        // that was already in flight for a plugin document. Such a document is read again, as
        // a serial pass would have read it now, before it is given up on.
        try { stored = await readStored(repairable, position); }
        catch { stored = undefined; }
      }
      content = stored
        ? host.documentContent(kind, stored)
        : await host.loadDocument(kind, pathNow(host, asset.header.guid) ?? asset.path);
    } catch {
      continue;
    }
    const walked = clearDeletedAssetRefs(
      content,
      deletedGuids,
      deletedClassNames,
      (guid) => {
        const header = registry.getByGuid(guid)?.header;
        return header && ["DataDefinition", "Structure"].includes(header.type) && Array.isArray(header.payload.fields) ? header.payload.fields : undefined;
      },
    );
    // Children were given their parent before the delete (`classParentsAfter`). One that still names a deleted Class
    // is an Object, its own parent being unknown by now; a Code child keeps it.
    const isClass = isClassAssetType(asset.header.type) && asset.header.type !== CODE_ASSET_TYPE;
    const nextParent = isClass
      ? fallbackParentClass(asset.header.parentClass, deletedClassNames)
      : undefined;
    const parentChanged =
      nextParent !== undefined &&
      nextParent !== (asset.header.parentClass ?? null);
    if (!walked.changed && !parentChanged) continue;
    const refusal = options.refuse?.(asset.path);
    if (refusal) {
      failed.push({ path: asset.path, error: new Error(refusal) });
      continue;
    }
    const path = pathNow(host, asset.header.guid);
    if (path === null) continue;
    try {
      await host.saveDocument(
        kind,
        path,
        walked.value,
        parentChanged ? { parentClass: nextParent } : undefined,
      );
    } catch (error) {
      // A pending migration or a write error keeps the dangling reference.
      failed.push({ path: asset.path, error });
    }
  }
  return failed;
}
