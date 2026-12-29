import {
  assertUniqueSceneActorIds,
  isAssetDocumentKind,
  isSceneWorkspaceKind,
  normalizeRootScale,
  labelFromPath,
  parseDocumentId,
  type ProjectStorage,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { capturedDocumentValues } from "../lib/runtime-document-values";
import { registryRuntimeValueContext } from "../lib/registry-runtime-values";
import { discardSealedJournal, readSealedJournalLines, unsealJournal, type IndexedAsset } from "@haptic/assets";
import {
  changedPathsMergeKey,
  commandToJournalPayload,
  diffGraphCommands,
  diffTilemapDocument,
  graphEditMergeKey,
  journalCheckpointLine,
  journalDiscardLine,
  LinkedAssetDocumentCommand,
  PatchTilemapDocumentCommand,
  planSceneChange,
  sceneEditMergeKey,
  replayJournalLines,
  resolveJournalLines,
  ReplaceSceneCommand,
  SetAssetDocumentCommand,
  type EditApplyResult,
  type EditCommand,
  type EditSession,
  type HistoryAdmissionResult,
} from "@haptic/edit";
import { shouldApplyAssetDocumentChange } from "../lib/asset-document-change";
import { resolveClassRenameRecovery } from "../lib/class-rename-recovery";
import { classIdFromClassAsset, classParentLookup } from "../lib/class-asset-lookup";
import { commandHoldsId } from "../lib/command-ids";
import { afterMutatingApply, isMutatingApplyBlocked } from "../lib/document-lock-apply";
import type { JournalBuffer } from "../lib/journal-buffer";
import { collectClassGraphsForPalette } from "../lib/logic-graph-document";
import { notifyDocumentEdited } from "../lib/notify-document-edited";
import { isPluginDocumentReadOnly } from "../lib/plugin-ui";
import { editorTabContentForKind } from "../lib/scene-layer-document";
import {
  componentlessLineage,
  descendantClassIds,
  NO_TEMPLATE,
  prefabAssetTemplateKey,
  prefabAssetTemplates,
  prefabTemplatesByClassId,
  stampUserComponentOverrides,
  syncOpenSceneInstances,
} from "../lib/prefab-instance-sync";
import type { DocumentContent, DocumentService, OpenDocument } from "./document-service";
import type { ProjectService } from "./project-service";
import { classIdForGraphPath } from "./script-compiler";
import type { SimulationDocumentTransaction } from "./simulation-document";
import type { SourceControlService } from "./source-control-service";

/**
 * What Recover did: `recovered` (or found nothing to replay), `changed` (it
 * changed nothing: these documents were edited or written since the project
 * opened, and replaying needs `replaceChanged`), or `aborted` (the project or
 * its authoring lock changed meanwhile, or documents are read-only).
 */
export type RecoveryReplayOutcome =
  | { outcome: "recovered" }
  | { outcome: "changed"; documents: string[] }
  | { outcome: "aborted" };

/**
 * Instance sync scope. Omit both template lists to sync every Class and
 * Prefab; omit `documentIds` to sync every open world Scene and Scene Layer.
 */
export type PrefabSyncOptions = {
  classIds?: readonly string[];
  prefabGuids?: readonly string[];
  documentIds?: readonly string[];
};

export interface DocumentEditingServiceOptions {
  documents: DocumentService;
  /** Per-document Undo / Redo; its lifecycle (close, rename, clear) stays with the owner. */
  editSession: EditSession;
  project: ProjectService;
  sourceControl: SourceControlService;
  /** Batched crash-recovery journal shared with Save, close and rename. */
  journal: JournalBuffer;
  derivedStorage: () => Promise<ProjectStorage>;
  /** Re-derive chrome (dirty, Undo / Redo) after a document changed. */
  bump: () => void;
  scheduleDebouncedSave: () => void;
  /** An edit applied but cleared its document's Undo history; once per gesture. */
  onHistoryCleared: (documentId: string) => void;
  /** Undo or Redo reached a step that changed other files too: change those, then run the step (`stepAssetDocument`). */
  stepLinkedDocument: (direction: "undo" | "redo", documentId: string, step: LinkedAssetDocumentCommand) => void;
  /** Registry-adjacent changes outside the registry generation (plugins, search index). */
  registryTick: () => number;
  /** Unsaved project settings; recovery then keeps the replayed journal. */
  isProjectDirty: () => boolean;
  /** Recovery replay finished, or found nothing to replay. */
  onRecoveryResolved: () => void;
}

/**
 * Whether a Class edit changed what its copies sync to: its components or its
 * Root Scale (the parts of a Class template; `mergedPrefabComponentsForClass`).
 */
function classTemplateChanged(before: SerializedGraph, after: SerializedGraph): boolean {
  return (before.components !== after.components && JSON.stringify(before.components) !== JSON.stringify(after.components)) ||
    (before.actorDefaults !== after.actorDefaults &&
      JSON.stringify(normalizeRootScale(before.actorDefaults?.rootScale)) !==
        JSON.stringify(normalizeRootScale(after.actorDefaults?.rootScale)));
}

/**
 * The document edit pipeline, without React: guarded `apply*` edits through
 * the `EditSession`, Undo / Redo, the Simulation history-admission apply, the
 * crash-journal append and recovery replay, and the prefab instance sync that
 * follows Class and Prefab edits. `DocumentProvider` constructs one and its
 * actions delegate here; re-rendering and notices are injected callbacks.
 */
export class DocumentEditingService {
  private readonly documents: DocumentService;
  private readonly editSession: EditSession;
  private readonly project: ProjectService;
  private readonly sourceControl: SourceControlService;
  private readonly journal: JournalBuffer;
  private readonly options: DocumentEditingServiceOptions;
  /** Whether the file of a Class whose saved header lists no components has none either, by its registry entry. */
  private readonly componentlessFiles = new WeakMap<object, boolean>();
  /** Each recovery target's registry entry when the project opened (`noteRecoveryBase`). */
  private readonly recoveryBase = new Map<string, unknown>();
  private prefabTemplatesCache: {
    registry: unknown;
    key: string;
    templates: ReturnType<typeof prefabTemplatesByClassId>;
  } | null = null;

  constructor(options: DocumentEditingServiceOptions) {
    this.options = options;
    this.documents = options.documents;
    this.editSession = options.editSession;
    this.project = options.project;
    this.sourceControl = options.sourceControl;
    this.journal = options.journal;
  }

  /** Plugin read-only, an authoring session lock, or a source-control lock refuses edits. */
  isApplyBlocked(path: string): boolean {
    return isMutatingApplyBlocked(
      this.sourceControl,
      path,
      isPluginDocumentReadOnly(this.project.plugins, path),
      this.documents.getAuthoringLock().readOnly,
    );
  }

  /** The indexed asset at `path` belongs to a read-only asset source. */
  private isInReadOnlyRoot(path: string): boolean {
    const registry = this.project.registry;
    const asset = registry?.getByPath(path);
    return Boolean(asset && registry?.getRoot(asset.rootId)?.readOnly);
  }

  /** Apply a graph edit through the command layer (marks dirty + undoable). */
  async applyGraphChange(id: string, next: SerializedGraph): Promise<boolean> {
    const doc = this.documents.getState().openDocuments.get(id);
    if (!doc || doc.ref.kind !== "graph" || !doc.content) {
      return false;
    }
    if (this.isApplyBlocked(doc.ref.path)) {
      return false;
    }
    const previous = doc.content as SerializedGraph;
    const commands = diffGraphCommands(previous, next);
    if (commands.length === 0) {
      return false;
    }
    // A data edit of several nodes coalesces as one node's does.
    const result = this.editSession.applyBatch(id, previous, commands, {
      mergeKey: commands.length > 1 ? graphEditMergeKey(commands) : undefined,
    })!;
    this.documents.updateGraph(id, result.doc);
    this.reportHistoryOutcome(id, result);
    await this.notifyAppliedCommand(id, previous, result.command);
    void afterMutatingApply(this.sourceControl, doc.ref.path);
    if (classTemplateChanged(previous, result.doc)) {
      await this.syncPrefabsForClassPath(doc.ref.path);
    }
    return true;
  }

  /**
   * Apply a scene edit through the command layer (marks dirty + undoable).
   * An edit with `mergeKey` joins the latest Undo step when that step has the
   * same key, even after its gesture ended (a placement and its later rest on
   * a surface); any other edit in between keeps them apart.
   */
  async applySceneChange(
    id: string,
    next: SerializedScene,
    options?: { mergeKey?: string },
  ): Promise<boolean> {
    const doc = this.documents.getState().openDocuments.get(id);
    if (!doc || !isSceneWorkspaceKind(doc.ref.kind) || !doc.content) {
      return false;
    }
    if (this.isApplyBlocked(doc.ref.path)) {
      return false;
    }
    const previous = doc.content as SerializedScene;
    try {
      // Actor ids become runtime guids; an edit that would repeat one is refused.
      assertUniqueSceneActorIds(next.actors, doc.ref.label);
    } catch (error) {
      console.error(error);
      return false;
    }
    const intended = stampUserComponentOverrides(previous, next, this.prefabTemplatesForStamping());
    // Deltas, or one whole-scene replacement for fields no delta covers:
    // either way the edit reaches Undo and the journal.
    const commands = planSceneChange(previous, intended);
    if (commands.length === 0) {
      return false;
    }
    const result = this.editSession.applyBatch(id, previous, commands, {
      // A field edit on several actors coalesces as one actor's does.
      mergeKey: options?.mergeKey ?? (commands.length > 1 ? sceneEditMergeKey(commands) : undefined),
      amend: options?.mergeKey !== undefined,
    })!;
    this.documents.updateScene(id, result.doc);
    this.reportHistoryOutcome(id, result);
    await this.notifyAppliedCommand(id, previous, result.command);
    void afterMutatingApply(this.sourceControl, doc.ref.path);
    return true;
  }

  /**
   * Replace an asset tab's payload; `mergeKey` folds a continuous gesture into
   * one Undo step. Without one, edits changing the same fields share a key, so a
   * slider drag or scrub is one step on every asset editor. Returns whether the document holds `next`, also when it
   * already did; false when the edit was refused (closed, read-only or locked).
   */
  async applyAssetDocumentChange(
    id: string,
    next: Record<string, unknown>,
    mergeKey?: string,
  ): Promise<boolean> {
    const doc = this.documents.getState().openDocuments.get(id);
    if (
      !doc ||
      !isAssetDocumentKind(doc.ref.kind) ||
      doc.ref.kind === "scene" ||
      doc.ref.kind === "graph" ||
      doc.ref.kind === "trace" ||
      !doc.content
    ) {
      return false;
    }
    if (this.isApplyBlocked(doc.ref.path)) {
      return false;
    }
    const previous = doc.content as Record<string, unknown>;
    let command: EditCommand<Record<string, unknown>>;
    if (doc.ref.kind === "tilemap") {
      // Tilemap payloads are never changed in place: a delta found by identity
      // records only the chunks the edit touched, with nothing cloned.
      const delta = diffTilemapDocument(previous, next);
      if (delta === "unchanged") return true;
      // As on every asset editor, edits changing the same fields share a key, so a scrub is one step.
      const key = mergeKey ?? changedPathsMergeKey("asset", previous, next);
      command = delta === "unsupported"
        ? new SetAssetDocumentCommand(previous, next, key)
        : new PatchTilemapDocumentCommand(delta, key);
    } else {
      if (!shouldApplyAssetDocumentChange(previous, next)) return true;
      command = new SetAssetDocumentCommand(previous, next, mergeKey ?? changedPathsMergeKey("asset", previous, next));
    }
    const result = this.editSession.apply(id, previous, command);
    this.documents.updateAssetDocument(id, result.doc);
    this.reportHistoryOutcome(id, result);
    await this.notifyAppliedCommand(id, previous, command);
    void afterMutatingApply(this.sourceControl, doc.ref.path);
    if (doc.ref.kind === "prefab") await this.syncPrefabsForPrefabPath(doc.ref.path);
    return true;
  }

  /**
   * Exclusive Simulation lease on a Scene whose Keep installs one
   * history-admitted whole-scene replacement, or leaves the document, its
   * dirty state, Undo and Redo unchanged.
   */
  beginSimulationDocument(id: string): SimulationDocumentTransaction {
    const lease = this.documents.beginSimulationDocument(id);
    return {
      baseline: lease.baseline,
      release: lease.release,
      applyScene: async (captured) => {
        const path = lease.baseline.ref.path;
        // The game wrote Enum values as member names; the document keeps member ids, and a value the game left as
        // Play handed it keeps its stored form. Read by the open documents, unsaved edits included, as Play read them:
        // none changes while the Simulation holds its lease.
        const candidate = capturedDocumentValues("Scene", captured, lease.baseline.content,
          registryRuntimeValueContext(this.project.registry?.list() ?? [], [...this.documents.getState().openDocuments.values()])) as SerializedScene;
        if (this.isInReadOnlyRoot(path)) return { ok: false, reason: "The Scene belongs to a read-only asset source." };
        if (isMutatingApplyBlocked(this.sourceControl, path, isPluginDocumentReadOnly(this.project.plugins, path), false)) {
          return { ok: false, reason: "The Scene is read-only or locked by source control." };
        }
        try {
          const admitted = lease.apply<HistoryAdmissionResult<SerializedScene> |
            { ok: true; status: "unchanged"; doc: SerializedScene; command: null }>(previous => {
            if (ReplaceSceneCommand.isNoop(previous, candidate)) return { scene: previous,
              value: { ok: true as const, status: "unchanged" as const, doc: previous, command: null } };
            const command = new ReplaceSceneCommand(previous, candidate, { maxHistoryBytes: this.editSession.getStack(id).byteBudget });
            const result = this.editSession.applyWithHistoryAdmission(id, previous, command);
            return { scene: result.ok ? result.doc : previous, value: result };
          });
          if (!admitted.ok) return admitted;
          const result = admitted.value;
          if (!result.ok) return { ok: false, reason: result.reason === "history-budget"
            ? `Apply Simulation Changes needs ${result.requiredBytes} bytes of Undo history; the limit is ${result.maxBytes} bytes. The document is unchanged; discard or retry after the budget is changed.`
            : "The complete Simulation transaction could not account for its Undo history." };
          if (result.status === "applied" && result.command) {
            // The commit is already atomic. Notification failures must never be
            // reported as a failed Keep after the document/history changed.
            try { await this.notifyAppliedCommand(id, lease.baseline.content!, result.command); }
            catch (error) { console.error("Simulation changes applied; editor notification failed", error); }
            void afterMutatingApply(this.sourceControl, path);
          }
          return { ok: true, status: result.status };
        } catch (error) {
          return { ok: false, reason: error instanceof Error ? error.message : "The complete Simulation transaction could not be applied." };
        }
      },
    };
  }

  /** Undo or Redo one step of `targetId`, or of the active document. */
  stepHistory(direction: "undo" | "redo", targetId?: string): void {
    const { activeDocumentId: currentId, openDocuments } = this.documents.getState();
    const activeDocumentId = targetId ?? currentId;
    if (!activeDocumentId) return;
    const doc = openDocuments.get(activeDocumentId);
    if (!doc?.content) return;
    if (this.isApplyBlocked(doc.ref.path)) return;
    if (doc.ref.kind === "graph") {
      const stack = this.editSession.getStack<SerializedGraph>(activeDocumentId);
      const content = doc.content as SerializedGraph;
      const result = direction === "undo" ? stack.undo(content) : stack.redo(content);
      if (!result) return;
      this.documents.updateGraph(activeDocumentId, result.doc);
      void this.notifyAppliedCommand(activeDocumentId, content, result.command);
      if (classTemplateChanged(content, result.doc)) {
        void this.syncPrefabsForClassPath(doc.ref.path);
      }
      return;
    }
    if (doc.ref.kind === "scene" || doc.ref.kind === "scene-layer") {
      const stack = this.editSession.getStack<SerializedScene>(activeDocumentId);
      const content = doc.content as SerializedScene;
      const result = direction === "undo" ? stack.undo(content) : stack.redo(content);
      if (!result) return;
      // History recorded before a Class or Prefab changed can hold older copies (a whole-Scene step): they follow their templates again.
      const templates = this.prefabTemplatesForStamping();
      const { scene: next, removed } = syncOpenSceneInstances(result.doc, templates, doc.removedInstanceRows?.content ?? [], this.componentReturns());
      this.documents.updateScene(activeDocumentId, next, removed);
      void this.notifyAppliedCommand(activeDocumentId, content, result.command);
      // Replay runs the step alone, so what followed it is recorded too.
      this.journalCommands(activeDocumentId, result.doc, planSceneChange(result.doc, next));
      // A Class without a template may have lost its components since, which only a sync settles (`addComponentlessTemplates`).
      const untemplated = new Set(next.actors.flatMap((actor) =>
        !actor.prefabGuid && !(actor.classId in templates) && actor.components.some((row) => row.sourceId) ? [actor.classId] : []));
      if (untemplated.size > 0) void this.syncPrefabInstances({ documentIds: [activeDocumentId], classIds: [...untemplated] });
      return;
    }
    if (!isAssetDocumentKind(doc.ref.kind)) return;
    const step = this.nextAssetStep(direction, activeDocumentId);
    if (step instanceof LinkedAssetDocumentCommand) this.options.stepLinkedDocument(direction, activeDocumentId, step);
    else this.stepAssetDocument(direction, activeDocumentId);
  }

  /** The step Undo or Redo would run in an asset tab. */
  nextAssetStep(direction: "undo" | "redo", id: string): EditCommand<Record<string, unknown>> | undefined {
    const stack = this.editSession.getStack<Record<string, unknown>>(id);
    return direction === "undo" ? stack.nextUndo : stack.nextRedo;
  }

  /** Undo or Redo one step of an asset tab alone. */
  stepAssetDocument(direction: "undo" | "redo", id: string): void {
    const doc = this.documents.getState().openDocuments.get(id);
    if (!doc?.content) return;
    const stack = this.editSession.getStack<Record<string, unknown>>(id);
    const content = doc.content as Record<string, unknown>;
    const result = direction === "undo" ? stack.undo(content) : stack.redo(content);
    if (!result) return;
    this.documents.updateAssetDocument(id, result.doc);
    void this.notifyAppliedCommand(id, content, result.command);
    if (doc.ref.kind === "prefab") void this.syncPrefabsForPrefabPath(doc.ref.path);
  }

  /**
   * Makes `next` an asset tab's content as one Undo step that carries what its host changed in other files with it.
   * Returns whether the tab took it: false for a closed tab, or one that refuses edits now.
   */
  applyLinkedAssetChange(id: string, next: Record<string, unknown>, linked: unknown): boolean {
    const doc = this.documents.getState().openDocuments.get(id);
    if (!doc?.content || this.isApplyBlocked(doc.ref.path)) return false;
    const previous = doc.content as Record<string, unknown>;
    const command = new LinkedAssetDocumentCommand(previous, next, linked);
    const result = this.editSession.apply(id, previous, command);
    this.documents.updateAssetDocument(id, result.doc);
    this.reportHistoryOutcome(id, result);
    void this.notifyAppliedCommand(id, previous, command);
    void afterMutatingApply(this.sourceControl, doc.ref.path);
    return true;
  }

  /**
   * Bring the Class and Prefab instances of every open world Scene and Scene
   * Layer up to date. Not an edit of that document: no Undo step, no change to
   * its dirty state, no source-control lock (`refreshSceneInstances`). Recovery
   * replays edits onto the same copies: a document with unsaved edits journals
   * the refresh, a clean one a checkpoint before its next edit.
   */
  async syncPrefabInstances(options?: PrefabSyncOptions): Promise<void> {
    if (this.documents.getAuthoringLock().readOnly) return;
    const open = [...this.documents.getState().openDocuments.values()];
    const wanted = options?.documentIds ? new Set(options.documentIds) : null;
    const sceneDocs = open.filter((entry) =>
      isSceneWorkspaceKind(entry.ref.kind) && entry.content && (!wanted || wanted.has(entry.id)));
    if (sceneDocs.length === 0) return;
    const assets = this.project.registry?.list() ?? [];
    const graphs = collectClassGraphsForPalette({
      assets,
      openDocuments: open,
      classIdForPath: classIdForGraphPath,
    });
    const parentOf = classParentLookup(assets);
    // A targeted sync touches only the edited Class lineage or Prefab assets.
    const targeted = options?.classIds !== undefined || options?.prefabGuids !== undefined;
    const classIds = options?.classIds ?? (targeted ? [] : Object.keys(graphs));
    const assetTemplates = prefabAssetTemplates({ assets, openDocuments: open });
    const prefabKeys = options?.prefabGuids?.map(prefabAssetTemplateKey);
    const templates: Record<string, readonly SerializedComponent[]> = {
      ...prefabTemplatesByClassId({
        classIds: [...classIds],
        parentOf,
        graphs,
      }),
      ...(targeted
        ? Object.fromEntries((prefabKeys ?? []).flatMap((key) =>
            assetTemplates[key] ? [[key, assetTemplates[key]] as const] : []))
        : assetTemplates),
    };
    const unread = this.addComponentlessTemplates(templates, sceneDocs, new Set(classIds), { assets, open, parentOf, graphs });
    const canReturn = this.componentReturns();
    for (const sceneDoc of sceneDocs) {
      // Read again per document: an earlier document's apply can run edit observers.
      const scene = this.documents.getState().openDocuments.get(sceneDoc.id)?.content as SerializedScene | null | undefined;
      if (!scene) continue;
      if (!this.documents.refreshSceneInstances(sceneDoc.id, (content, removed) => syncOpenSceneInstances(content, templates, removed, canReturn))) continue;
      const synced = this.documents.getDocument(sceneDoc.id)!;
      if (synced.dirty) this.journalCommands(sceneDoc.id, scene, planSceneChange(scene, synced.content as SerializedScene));
      this.options.bump();
    }
    if (unread.size === 0) return;
    await Promise.all([...new Set([...unread.values()].flat())].map((file) => this.readComponentless(file)));
    // A Class with a file that could not be read keeps its rows until a later sync reads it.
    const read = [...unread].flatMap(([classId, files]) => files.every((file) => this.componentlessFiles.has(file)) ? [classId] : []);
    if (read.length > 0) await this.syncPrefabInstances({ documentIds: options?.documentIds, classIds: read });
  }

  /**
   * Adds `NO_TEMPLATE` for each of `classIds` whose lineage has no components while an open instance holds rows from
   * when it had some. A closed Class's header can leave out components its file has, so the rows wait for a read of
   * each such file: the answer holds the Classes whose files are still to be read.
   */
  private addComponentlessTemplates(
    templates: Record<string, readonly SerializedComponent[]>,
    sceneDocs: readonly OpenDocument[],
    classIds: ReadonlySet<string>,
    { assets, open, parentOf, graphs }: { assets: readonly IndexedAsset[]; open: readonly OpenDocument[] } & ReturnType<DocumentEditingService["classGraphsForPrefabSync"]>,
  ): Map<string, IndexedAsset[]> {
    const unread = new Map<string, IndexedAsset[]>();
    const settled = new Set<string>();
    for (const { content } of sceneDocs) {
      for (const { classId, prefabGuid, components } of (content as SerializedScene).actors) {
        if (prefabGuid || templates[classId] || settled.has(classId) || !classIds.has(classId) || !components.some((row) => row.sourceId)) continue;
        settled.add(classId);
        const lineage = componentlessLineage({ classId, parentOf, graphs });
        if (!lineage) continue;
        // An open Class's document says all it has, and Code has no components.
        const files = assets.filter((asset) => asset.header.type === "Class" && lineage.includes(classIdFromClassAsset(asset)) &&
          !open.some((doc) => doc.ref.path === asset.path && doc.content));
        const missing = files.filter((file) => !this.componentlessFiles.has(file));
        if (missing.length > 0) unread.set(classId, missing);
        else if (files.every((file) => this.componentlessFiles.get(file))) templates[classId] = NO_TEMPLATE;
      }
    }
    return unread;
  }

  private async readComponentless(file: IndexedAsset): Promise<void> {
    try {
      this.componentlessFiles.set(file, !Array.isArray((await this.project.loadDocument("graph", file.path) as SerializedGraph).components));
    } catch {
      // An unreadable file says nothing, now: the rows stay.
    }
  }

  /**
   * Whether a component that left its Class or Prefab can come back there: by Undo or Redo, or with its tab's edits
   * discarded. What instances held of any other is not kept (`syncOpenSceneInstances`).
   */
  private componentReturns(): (componentId: string) => boolean {
    const isTemplate = (kind: string | undefined) => kind === "graph" || kind === "prefab";
    const known = new Map<string, boolean>();
    return (componentId) => {
      let returns = known.get(componentId);
      if (returns === undefined) {
        const ids = new Set([componentId]), clear = new WeakSet<object>();
        returns = this.documents.getDirtyDocuments().some((doc) => isTemplate(doc.ref.kind) &&
          (this.documents.getSavedContent(doc.id) as SerializedGraph | undefined)?.components?.some((row) => row.id === componentId)) ||
          this.editSession.hasCommandWhere((documentId, command) => isTemplate(parseDocumentId(documentId)?.kind) && commandHoldsId(command, ids, clear));
        known.set(componentId, returns);
      }
      return returns;
    };
  }

  /**
   * Resync instances after Class or Prefab documents changed without an edit
   * of their own: a Class reparented, a tab closed with its edits discarded,
   * a file reloaded from disk. Other kinds are ignored.
   */
  async syncPrefabsForSources(refs: ReadonlyArray<{ kind: string; path: string }>): Promise<void> {
    for (const ref of refs) {
      if (ref.kind === "graph") await this.syncPrefabsForClassPath(ref.path);
      else if (ref.kind === "prefab") await this.syncPrefabsForPrefabPath(ref.path);
    }
  }

  /**
   * Open documents were replaced by their files (a change outside the editor,
   * a pull, Discard Changes): reloaded Scenes and Scene Layers sync as when
   * opened, then the other open ones follow reloaded Classes and Prefabs.
   */
  async syncAfterReload(ids: readonly string[]): Promise<void> {
    const reloaded = ids.flatMap((id) => {
      const doc = this.documents.getDocument(id);
      return doc ? [doc] : [];
    });
    const scenes = reloaded.filter((doc) => isSceneWorkspaceKind(doc.ref.kind)).map((doc) => doc.id);
    if (scenes.length > 0) await this.syncPrefabInstances({ documentIds: scenes });
    await this.syncPrefabsForSources(reloaded.map((doc) => doc.ref));
  }

  /**
   * Files changed outside the editor (a foreground rescan, a pull): open
   * instances follow every changed Class and Prefab that is not open. An open
   * one follows its own reload (`syncAfterReload`), and its unsaved edits stay
   * the template meanwhile.
   */
  async syncAfterFilesChanged(paths: readonly string[]): Promise<void> {
    const registry = this.project.registry;
    if (!registry || paths.length === 0) return;
    const open = new Set([...this.documents.getState().openDocuments.values()].map((doc) => doc.ref.path));
    const changedClasses: string[] = [];
    const prefabGuids: string[] = [];
    for (const path of paths) {
      if (open.has(path)) continue;
      const header = registry.getByPath(path)?.header;
      if (header?.type === "Class") changedClasses.push(classIdForGraphPath(path));
      else if (header?.type === "Prefab" && header.guid) prefabGuids.push(header.guid);
    }
    if (changedClasses.length === 0 && prefabGuids.length === 0) return;
    const { graphs, parentOf } = this.classGraphsForPrefabSync();
    const classIds = new Set(changedClasses.flatMap((classId) => descendantClassIds(classId, Object.keys(graphs), parentOf)));
    await this.syncPrefabInstances({ classIds: [...classIds], prefabGuids });
  }

  /**
   * Replay the records sealed at open onto their documents, opening cold ones
   * first. Edits made since then are not replayed again. Stops without
   * resolving recovery when an authoring lock or another project takes over
   * during its reads, so the banner stays for a retry.
   */
  /**
   * Records, for each document the sealed recovery records name, the registry
   * entry of its file now (null when none): the saved base those records
   * replay onto. Called when the project opens, right after sealing. Returns
   * the names of those that can be recovered, for the prompt; an asset that was
   * never saved has no file to replay onto.
   */
  noteRecoveryBase(sealedLines: readonly string[]): string[] {
    this.recoveryBase.clear();
    const registry = this.project.registry;
    for (const docId of new Set(resolveJournalLines(resolveClassRenameRecovery([...sealedLines], registry)).map((line) => line.docId))) {
      const ref = parseDocumentId(docId);
      if (ref && isAssetDocumentKind(ref.kind)) this.recoveryBase.set(docId, registry?.getByPath(ref.path) ?? null);
    }
    return [...this.recoveryBase].filter(([, file]) => file !== null).map(([docId]) => this.documentName(docId)).sort();
  }

  /** A document's name as its tab shows it, open or not. */
  private documentName(docId: string): string {
    const open = this.documents.getDocument(docId)?.ref.label;
    const path = parseDocumentId(docId)?.path;
    return open ?? (path === undefined ? docId : this.project.registry?.getByPath(path)?.header.name ?? labelFromPath(path));
  }

  /** Its file was written or replaced since the project opened: the base its sealed records were made on is gone. */
  private rewrittenSinceOpen(docId: string): boolean {
    if (!this.recoveryBase.has(docId)) return false;
    const ref = parseDocumentId(docId);
    // Registry entries are replaced, never mutated, and kept when a file is indexed again unchanged.
    return ref !== null && (this.project.registry?.getByPath(ref.path) ?? null) !== this.recoveryBase.get(docId);
  }

  /**
   * Recover: replays the records sealed when the project opened onto each
   * document's saved base, never onto content this session changed. A
   * document edited since the project opened (unsaved), or whose file was
   * written since, makes the replay stop before changing anything and answer
   * `changed` with their labels, unless `replaceChanged`: then an edited one
   * is reloaded from its file first (its edits since opening are lost, as the
   * caller confirmed) and a rewritten one's records are dropped (its base is
   * gone). Replayed documents lose their Undo history (recovered edits cannot
   * be undone, and history recorded on other content no longer applies).
   *
   * The journal then gets one checkpoint record per recovered document (its
   * whole recovered content), written before the sealed records are discarded:
   * a crash at any point recovers either the sealed records or the checkpoint,
   * and no record written since the project opened can replay ahead of or
   * onto them. Records that could not be replayed (a missing document, an
   * unreadable line) keep the sealed segments, which rejoin the live journal.
   */
  async replayRecoveryJournal(options: { replaceChanged?: boolean } = {}): Promise<RecoveryReplayOutcome> {
    const authoring = this.documents.getAuthoringLock();
    if (authoring.readOnly) return { outcome: "aborted" };
    const guid = this.project.guid;
    if (!guid) return { outcome: "aborted" };
    const current = () => this.documents.getAuthoringLock() === authoring && this.project.guid === guid;
    const derived = await this.options.derivedStorage();
    const lines = resolveClassRenameRecovery(
      await readSealedJournalLines(derived, guid),
      this.project.registry,
    );
    if (!current()) return { outcome: "aborted" };
    if (lines.length === 0) {
      await discardSealedJournal(derived, guid);
      this.options.onRecoveryResolved();
      return { outcome: "recovered" };
    }

    const targets = [...new Set(resolveJournalLines(lines).map((line) => line.docId))].filter((docId) => {
      const ref = parseDocumentId(docId);
      return ref !== null && isAssetDocumentKind(ref.kind);
    });
    const rewritten = new Set(targets.filter((docId) => this.rewrittenSinceOpen(docId)));
    const edited = targets.filter((docId) => !rewritten.has(docId) && this.documents.getDocument(docId)?.dirty === true);
    if ((rewritten.size > 0 || edited.length > 0) && !options.replaceChanged) {
      return { outcome: "changed", documents: [...rewritten, ...edited].map((docId) => this.documentName(docId)).sort() };
    }
    // Pre-open records never replay onto this session's edits: those documents start again from their files.
    for (const docId of edited) {
      const doc = this.documents.getDocument(docId);
      if (!doc || !isAssetDocumentKind(doc.ref.kind)) continue;
      const loaded = await this.project.loadDocument(doc.ref.kind, doc.ref.path, { forTab: true });
      if (!current()) return { outcome: "aborted" };
      this.documents.replaceLoadedContent(docId, editorTabContentForKind(doc.ref.kind, loaded) as DocumentContent);
      this.editSession.dropDocument(docId);
    }

    // Ensure every journal target document is open so replay is not skipped.
    // Resolved ids follow renames, so a renamed document opens at its new path.
    for (const docId of targets) {
      if (!current()) return { outcome: "aborted" };
      if (rewritten.has(docId)) continue;
      const ref = parseDocumentId(docId)!;
      if (this.documents.getState().openDocuments.get(docId)?.content != null) continue;
      const { kind, path } = ref;
      try {
        await this.documents.openDocument(
          this.project,
          { kind, path, label: path.split("/").pop() ?? path },
          null,
          false,
        );
      } catch {
        // A missing document is skipped by replayJournalLines too.
      }
    }

    if (!current()) return { outcome: "aborted" };

    // Every target is clean here (reloaded, or never edited), so its content is its saved base.
    const openDocs = new Map<string, DocumentContent>();
    for (const doc of this.documents.getOpenDocumentsOrdered()) {
      if (isAssetDocumentKind(doc.ref.kind) && doc.content && !rewritten.has(doc.id)) {
        openDocs.set(doc.id, doc.content);
      }
    }

    const { documents, skipped, malformed } = replayJournalLines(lines, openDocs);
    if (malformed.length > 0) {
      console.warn(`[journal] ${malformed.length} unreadable recovery record(s) could not be replayed`);
    }
    const recovered: string[] = [];
    for (const [id, content] of documents) {
      const doc = this.documents.getDocument(id);
      if (!doc || doc.content === content) continue;
      // Replay can end at the saved content, so compare rather than mark dirty.
      if (isSceneWorkspaceKind(doc.ref.kind)) {
        this.documents.updateScene(id, content as SerializedScene);
      } else if (doc.ref.kind === "graph") {
        this.documents.updateGraph(id, content as SerializedGraph);
      } else {
        this.documents.updateAssetDocument(id, content as Record<string, unknown>);
      }
      // History recorded before the replay describes other content.
      this.editSession.dropDocument(id);
      if (this.documents.getDocument(id)?.dirty) recovered.push(id);
    }
    // Dropped on purpose: their files changed since the project opened, or are gone (deleted outside the editor),
    // so the records have no base to replay onto and would otherwise be offered again on every open.
    const gone = (docId: string) => {
      const ref = parseDocumentId(docId);
      return !this.documents.getDocument(docId)?.content && (!ref || !this.project.registry?.getByPath(ref.path));
    };
    const unreplayed = skipped.filter((line) => !rewritten.has(line.docId) && !gone(line.docId));
    // Undo can leave the journal at the saved content. There is nothing to
    // save in that case, so retire the replayed records without a no-op edit.
    // Decided in the tick that applied the replay, so no save sits between.
    const settled = unreplayed.length === 0 &&
      malformed.length === 0 &&
      this.documents.getDirtyDocuments().length === 0 &&
      !this.options.isProjectDirty();
    if (settled) {
      await discardSealedJournal(derived, guid);
    } else {
      const at = new Date().toISOString();
      for (const id of recovered) this.journal.append(guid, journalCheckpointLine(id, this.documents.getDocument(id)!.content, at));
      try {
        await this.journal.flush(guid, { rejectOnError: true });
        // The checkpoints stand for the recovered documents; only records that could not be replayed keep the sealed segments.
        await (unreplayed.length === 0 && malformed.length === 0 ? discardSealedJournal(derived, guid) : unsealJournal(derived, guid));
      } catch {
        // No checkpoint is stored: the sealed records stay sealed, so a crash offers them again (onto files a save may have changed,
        // which the next open's base check catches) rather than losing them. The failure is reported by the buffer.
      }
    }
    // Open Scenes follow the recovered Classes and Prefabs, as they did when those were edited.
    await this.syncPrefabsForSources(recovered.flatMap((id) => this.documents.getDocument(id)?.ref ?? []));
    this.options.onRecoveryResolved();
    this.options.bump();
    return { outcome: "recovered" };
  }

  /** Tell the user once per gesture when an edit could not reach Undo history. */
  private reportHistoryOutcome(id: string, result: EditApplyResult<unknown>): void {
    if (result.history !== "cleared") return;
    this.options.onHistoryCleared(id);
  }

  /** Chrome and the scheduled save first, then the buffered journal record of `command`, made on `before`. */
  private notifyAppliedCommand(id: string, before: DocumentContent, command: EditCommand<unknown>): Promise<void> {
    return notifyDocumentEdited({
      scheduleDebouncedSave: this.options.scheduleDebouncedSave,
      bump: this.options.bump,
      journal: async () => this.journalCommands(id, before, [command]),
    });
  }

  /**
   * Buffers journal records of commands made on `before`. Records replay onto
   * what the document's file holds, so when its instances were refreshed past
   * that, a checkpoint of `before` goes first (`takeUnrecordedRefresh`). A document they leave at its saved content
   * (an Undo, or a value put back) has nothing to recover: its records so far are discarded instead, or the next open
   * would offer edits that change nothing.
   */
  private journalCommands(id: string, before: DocumentContent, commands: readonly EditCommand<unknown>[]): void {
    const guid = this.project.guid;
    if (!guid || commands.length === 0) return;
    const at = new Date().toISOString();
    if (this.documents.getDocument(id)?.dirty === false) {
      this.journal.append(guid, journalDiscardLine(id, at));
      return;
    }
    if (this.documents.takeUnrecordedRefresh(id)) this.journal.append(guid, journalCheckpointLine(id, before, at));
    for (const command of commands) this.journal.append(guid, { v: 1, docId: id, at, command: commandToJournalPayload(command) });
  }

  private classGraphsForPrefabSync() {
    const assets = this.project.registry?.list() ?? [];
    const graphs = collectClassGraphsForPalette({
      assets,
      openDocuments: [...this.documents.getState().openDocuments.values()],
      classIdForPath: classIdForGraphPath,
    });
    return {
      graphs,
      parentOf: classParentLookup(assets),
    };
  }

  /**
   * Prefab templates for stamping user component overrides (Class prefabs and
   * Prefab assets), rebuilt only when one can have changed: the registry (its
   * generation or registry tick) or an open Class or Prefab document (the
   * graph- and prefab-kind revisions).
   */
  private prefabTemplatesForStamping() {
    const registry = this.project.registry;
    const revisions = this.documents.getRevisions();
    const key = `${this.project.registryGeneration}:${this.options.registryTick()}:${revisions.graph}:${revisions.prefab}`;
    const cached = this.prefabTemplatesCache;
    if (cached && cached.registry === registry && cached.key === key) return cached.templates;
    const { graphs, parentOf } = this.classGraphsForPrefabSync();
    const templates = {
      ...prefabTemplatesByClassId({
        classIds: Object.keys(graphs),
        parentOf,
        graphs,
      }),
      ...prefabAssetTemplates({
        assets: registry?.list() ?? [],
        openDocuments: [...this.documents.getState().openDocuments.values()],
      }),
    };
    this.prefabTemplatesCache = { registry, key, templates };
    return templates;
  }

  private async syncPrefabsForClassPath(path: string): Promise<void> {
    const { graphs, parentOf } = this.classGraphsForPrefabSync();
    await this.syncPrefabInstances({
      classIds: descendantClassIds(
        classIdForGraphPath(path),
        Object.keys(graphs),
        parentOf,
      ),
    });
  }

  private async syncPrefabsForPrefabPath(path: string): Promise<void> {
    const guid = this.project.registry?.getByPath(path)?.header.guid;
    if (guid) await this.syncPrefabInstances({ prefabGuids: [guid] });
  }
}
