import type { OpenGraphChecks } from "../services/open-graph-checks";
import type { DockviewApi } from "dockview-react";
import type {
  AssetDocumentKind,
  BuildPlatform,
  DocumentRef,
  InputAssetDefinition,
  PluginEnableOverride,
  ProjectDocument,
  ProjectFolderHandle,
  RenderTargetPayload,
  RenderTargetTexturePayload,
  Result,
  SerializedGraph,
  SerializedScene,
  StorageTier,
  WaterDefinition,
} from "@haptic/core";
import type {
  AssetLoadPriority,
  AssetLoadScope,
  AssetLoadScopeOptions,
  AssetLoadState,
  AssetRegistry,
  ClassAssetReplacement,
  ExternalChangeClassification,
  PluginDescriptor,
  PluginDiagnostic,
  ProjectSearchIndex,
  ProjectTemplateCatalogEntry,
  SpriteAnimationPayload,
  SpritePayload,
  TilemapPayload,
  TilesetPayload,
  TraceDocumentEntry,
} from "@haptic/assets";
import type { ScriptBundleEntry } from "@haptic/bridge";
import type { EditorCameraSessionState } from "@haptic/render/editor-camera-state";
import type { ThumbnailVersions } from "@haptic/editor-kit";
import type { TracePayload } from "@haptic/debugger";
import type { ExportArtifact } from "@haptic/exporter";
import type { Diagnostic } from "@haptic/scripting";
import type { MaterialDocument, MaterialFunctionDocument } from "@haptic/shader-graph";
import type { GitConfigPrefill } from "@haptic/source-control";
import type { CreateProjectOptions } from "../lib/create-project";
import type { UnsavedAsset } from "../lib/dirty-document-prompts";
import type { ListedProject, UpdateListedProjectOptions } from "../lib/listed-projects";
import type { AssetThumbnailWriteIdentity } from "../lib/asset-thumbnail-revision";
import type { DocumentAuthoringLock, DocumentService, DocumentIdentityListener, LayoutActivity, OpenDocument } from "../services/document-service";
import type { DocumentTransitionGate } from "../services/document-transition-gate";
import type { EditorUtilityCompile, GameScriptCompileOptions } from "../services/play-content-service";
import type { PlayContentDocument } from "../services/play-asset-sources";
import type { RuntimeValueContext } from "../lib/runtime-document-values";
import type { BlobReclaimResult, PluginImportOptions, PluginImportResult, ProjectService } from "../services/project-service";
import type { SimulationDocumentTransaction } from "../services/simulation-document";
import type { SourceControlService } from "../services/source-control-service";
import type { SourceControlSyncService, TransferMonitor } from "../services/source-control-sync";
import type { NewRepositoryRequest, PublishOutcome } from "../services/source-control-publish";

/**
 * An editor operation's read-only lock on the documents (`lockAuthoring`) and
 * the lock state it saw right after taking it: work done for that operation
 * may still change documents while the lock state is exactly this one.
 */
export interface AuthoringHold {
  readonly lock: DocumentAuthoringLock;
  release(): void;
}

/**
 * What a reload after a pull, branch switch or revert could not load: the
 * working copy changed but these files did not reach the editor. Until it is
 * released the documents stay read-only and saves are refused (with
 * `RELOAD_FAILED_REASON`), so neither an edit of the old content nor Save
 * All (which writes Project Settings and edited documents without reading
 * the files first) can write the old content over the new files. Passed back
 * to `applyPulledChanges` as the hold, it retries.
 */
export interface PulledReloadFailure extends AuthoringHold {
  /** The changed files the editor could not load, each with why (`reloadFailedReason`). */
  readonly files: readonly ReloadFailedFile[];
  /** Why the reload stopped; null when only some open documents could not be read. */
  readonly message: string | null;
}

/** A file a reload could not load, by its project path, and why in plain words. */
export interface ReloadFailedFile {
  readonly path: string;
  readonly reason: string;
}

export interface CloneProjectRequest {
  repositoryUrl: string;
  branch: string;
  /** The new project's name; its folder in app storage is named after it. */
  name: string;
}

export interface PublishSummary {
  assets: number;
  bytes: number;
  /** Bytes in `.blobs` files, which go through Git LFS. */
  lfsBytes: number;
}
import type { DockviewSurface } from "../shell/dockview-surface";
import type { SceneMode } from "../shell/scene-document-layout";


export type AppRoute = "home" | "editor";

/**
 * `closeProject`: closed, held by unsaved work (nothing was written; a
 * session was stopped only when its stop left that work, as Simulation's Keep
 * Changes does), or refused by a running Play / Simulate session.
 */
export type CloseProjectResult =
  | { outcome: "closed" }
  | { outcome: "unsaved"; dirty: OpenDocument[]; unsavedAssets: readonly UnsavedAsset[]; projectDirty: boolean }
  | { outcome: "refused" };

/**
 * How a Save All ended. `saved` wrote everything; `locked` wrote everything
 * except documents someone else holds a source control lock on, which stay
 * unsaved; `assets-failed` wrote everything except new assets whose files
 * could not be written, which stay unsaved; `moved` wrote everything except
 * documents whose asset was renamed or moved during the save, which stay
 * unsaved for the next one (all three list what was left in Save Failed when
 * the user asked for the save). Nothing was written for `authoring-locked` (Play or a Simulation
 * holds the project), `recovery-pending` (the recovery choice is still open:
 * a save now would move the saved base the recovered edits replay onto) or
 * `no-document` (no project is open).
 */
/**
 * `folder-missing`: the project folder cannot be found, so nothing was written; its banner says so.
 * `source-changed`: everything else was written, but a Code document stays unsaved because its `.ts` changed on disk;
 * File Changed on Disk asks about it.
 */
export type SaveAllOutcome = "saved" | "locked" | "assets-failed" | "moved" | "source-changed" | "authoring-locked" | "recovery-pending" | "no-document" | "folder-missing";

/** What a Save All the user asked for was for: Play, Preview Build and Packaging do not start while documents stay unsaved. */
export type SaveFailedPurpose = "save" | "play" | "preview" | "packaging";

/** `recoveryNotice`: documents changed since the project opened (by label), or a journal that could not be read. */
export type RecoveryNotice = { kind: "changed"; documents: string[] } | { kind: "unreadable" };

/**
 * What a Save All left unsaved: documents someone else has locked (with the lock's holder), new assets whose files could
 * not be written, and documents whose asset was renamed or moved meanwhile.
 */
export interface SaveFailed {
  documents: readonly { id: string; path: string; label: string; holder: string }[];
  /** New assets whose files could not be written, with why; they stay unsaved in memory. */
  assets: readonly { path: string; label: string; error: string }[];
  /** Where each such asset is now. */
  moved: readonly { path: string; label: string }[];
  purpose: SaveFailedPurpose;
}

/** What changed outside the editor and is still to be answered. */
export interface ExternalChangePrompt extends ExternalChangeClassification {
  /** Why the last Reload Project read nothing: the prompt stays, so it can be tried again. */
  error?: string;
}

/**
 * Everything `DocumentProvider` publishes, by field: `DocumentActions` picks
 * its callbacks and each state slice below its fields. Open documents are
 * read through the subscription hooks (`useOpenDocument`,
 * `useOpenDocumentsOfKinds`, `useOpenDocumentTabs`, `useTabOrder`) or
 * `getOpenDocuments()`.
 */
/**
 * An Enum member or Structure field to delete from its open tab with everything that uses it (`deleteTypeMember`):
 * stored values holding the member (by id) are set to `replacement`, the id of the first member left; stored records of
 * the Structure lose the field (by `structFieldKey`); the pins nodes have for either lose their wires. A rename needs
 * none: values hold ids.
 */
export interface TypeMemberDelete {
  /** The Enum's or Structure's tab. */
  typeDocumentId: string;
  typeGuid: string;
  /** The member's or field's name, for messages. */
  memberName: string;
  change: { kind: "removeEnumMember"; memberId: string; replacement: string } | { kind: "removeStructField"; fieldId: string };
}

export interface DocumentContextValue {
  registerBeforeTransition: DocumentTransitionGate["register"];
  /** Protect in-memory authoring; the owner must release its lease on every exit. */
  lockAuthoring: DocumentService["lockAuthoring"];
  beginSimulationDocument: (id: string) => SimulationDocumentTransaction;
  getAuthoringLock: DocumentService["getAuthoringLock"];
  /** Why nothing can be saved now, such as during a Simulation; null when Save All would save. Play at a breakpoint locks edits alone. */
  getSaveRefusal: () => string | null;
  subscribeAuthoringLock: DocumentService["onAuthoringLockChange"];
  lockAuthoringWrites: ProjectService["lockAuthoringWrites"];
  withSceneWrite: ProjectService["withSceneWrite"];
  route: AppRoute;
  projectDocument: ProjectDocument | null;
  projectName: string | null;
  assetRegistry: AssetRegistry | null;
  extensionService: ProjectService["extensions"];
  projectGuid: string | null;
  /**
   * Registry epoch: changes only when what `assetRegistry` reports changes
   * (its generation: imports, saves, deletes, moves, encodes, remounts) or a
   * registry-adjacent ProjectService change arrives (plugins, search index,
   * Show Plugin Content). Document edits, tab changes, saves' dirty-state
   * changes and other per-edit context updates leave it alone, so key
   * registry-derived memos and effects on it.
   * Monotonic; never repeats.
   */
  registryEpoch: number;
  /**
   * Textures whose encode is running. The file stays `pending` until the
   * encode commits, so this memory-only set is the only record that it started
   * (`shownCompressionState`). A new set at each change, which also advances
   * `registryEpoch`.
   */
  encodingTextures: ReadonlySet<string>;
  refreshAssetRegistry: () => Promise<void>;
  /**
   * Re-reads the project's scene/graph lists and re-renders after assets were
   * created through the mounted registry, which indexes them on write. Much
   * cheaper than `refreshAssetRegistry`, which remounts and rescans every root.
   */
  noteAssetsCreated: () => void;
  pluginDescriptors: PluginDescriptor[];
  pluginDiagnostics: PluginDiagnostic[];
  showPluginContent: boolean;
  setShowPluginContent: (show: boolean) => void;
  applyPluginOverrides: (
    overrides: Record<string, PluginEnableOverride>,
  ) => Promise<void>;
  createProjectPlugin: (displayName: string) => Promise<PluginDescriptor>;
  deleteProjectPlugin: (guid: string) => Promise<void>;
  exportPlugin: (guid: string) => Promise<Uint8Array>;
  /** Returns `executeScript` without writing unless `options.allowExecuteScript` confirms the plugin's Execute Script. */
  importPlugin: (
    bytes: Uint8Array,
    decision?: "keep" | "replace",
    options?: PluginImportOptions,
  ) => Promise<PluginImportResult>;
  /**
   * After the editor replaced the files in a project folder itself (an extension imported over the one the project had):
   * open documents take their new files, or close when a file is gone; one with unsaved edits asks first.
   */
  followReplacedFolder: (folder: string) => Promise<void>;
  /** Calls `listener` when the user dismisses a Scene's loading dialog, so it stays closed; returns the unsubscribe. */
  onSceneLoadDismissed: (listener: () => void) => () => void;
  /** After the bundled plugins load again: reattaches them to the open project and rediscovers its plugins. Copies nothing. */
  reloadEnginePlugins: () => Promise<void>;
  /**
   * Retarget open tabs after a file move or rename. Undo history, dock Focus
   * state, Anim mode and session view state follow the document to its new id.
   */
  repathDocument: (
    kind: AssetDocumentKind,
    oldPath: string,
    newPath: string,
  ) => void;
  /**
   * Follow a Content Browser folder rename or move in the project settings
   * that name folders (Always Package Folders).
   */
  repathProjectFolder: (fromFolder: string, toFolder: string) => void;
  renameAsset: ProjectService["renameAsset"];
  /** Document opens and renames, for session state keyed by document id. */
  subscribeDocumentIdentity: (listener: DocumentIdentityListener) => () => void;
  /**
   * The editor camera remembered in `layout.json` for the open document's asset (by guid), or null. Per-user view
   * state: reading or writing it never touches the asset or its dirty state.
   */
  rememberedEditorCamera: (documentId: string) => EditorCameraSessionState | null;
  /** Remembers the open document's editor camera; `layout.json` keeps it from the next Save All or project close. */
  rememberEditorCamera: (documentId: string, pose: EditorCameraSessionState) => void;
  /** A mounted viewport's live camera, remembered whenever `layout.json` is written; returns its removal. */
  registerEditorCameraSource: (documentId: string, read: () => EditorCameraSessionState | null) => () => void;
  /** A viewport's editor camera moved (its view matrix changed). */
  noteEditorCameraMoved: () => void;
  /** Tab changes and camera moves and releases (`DocumentService.onLayoutActivity`), for `useLayoutWrites`. */
  subscribeLayoutActivity: (listener: (activity: LayoutActivity) => void) => () => void;
  /**
   * Writes `layout.json` if the open tabs or a remembered editor camera changed since its last write, queued behind any Save All;
   * nothing when the project's writes are blocked. Never marks anything unsaved. Resolves false when it was blocked, to
   * be asked again.
   */
  writeLayout: () => Promise<boolean>;
  /**
   * A file of a project's editor state in app-private derived storage (outside the project folder,
   * never exported), or null when there is none.
   */
  readProjectDerivedText: (projectGuid: string, name: string) => Promise<string | null>;
  /** Writes a file of a project's editor state in derived storage. */
  writeProjectDerivedText: (projectGuid: string, name: string, text: string) => Promise<void>;
  retryFailedTextureEncoding: () => Promise<number>;
  /** Project Settings' Clean Unused Project Storage, as the project's only writer (`ProjectService.reclaimUnusedBlobs`). */
  reclaimUnusedProjectStorage: () => Promise<BlobReclaimResult>;
  prepareAreaEmission: ProjectService["prepareAreaEmission"];
  /** Converts an environment Texture's kept `.hdr` again at another Face Size; false when nothing was written. */
  reconvertHdrEnvironment: ProjectService["reconvertHdrEnvironment"];
  collectEditorAreaEmissions: (scenes: readonly (SerializedScene | null | undefined)[], includeGraphs?: boolean) => Promise<Map<string, import("@haptic/assets").AreaEmissionPixels>>;
  retryTextureEncoding: (
    guid: string,
    options?: { maxDimension?: number; force?: boolean; payload?: Record<string, unknown> },
  ) => Promise<boolean>;
  /**
   * A `compressed` Texture whose committed encode the alignment policy would
   * change and nothing re-encodes yet: Texture Details offers Retry Encoding.
   */
  textureAlignmentStale: ProjectService["textureAlignmentStale"];
  /**
   * Why an edit or re-encode from outside the Texture tab cannot write this
   * Texture, as a sentence (a read-only root or plugin, or another user's
   * lock); null when it can. Reads live lock and tab state, so call it while
   * rendering.
   */
  textureUsageBlockedReason: (guid: string) => string | null;
  onSessionDiagnostic: (listener: (line: string) => void) => () => void;
  /**
   * Canonical open documents in tab order at call time, including background
   * working documents used by utilities (navigation omits `background`), read
   * from the document service. Stable identity: handlers, guards and async
   * continuations call it, so they stay correct without re-rendering on every
   * edit. Entries are mutated in place (content, dirty, layout); a component
   * that shows open documents subscribes through `useOpenDocument`,
   * `useOpenDocumentsOfKinds` or `useOpenDocumentTabs`.
   */
  getOpenDocuments: () => OpenDocument[];
  activeDocumentId: string | null;
  listedProjects: ListedProject[];
  needsReconnect: boolean;
  recoveryAvailable: boolean;
  /** The names of the documents the recovery prompt offers to restore edits to. */
  recoveryDocuments: string[];
  /**
   * What the recovery prompt must say besides its offer: Recover found
   * documents edited or saved since the project opened (`changed`, nothing
   * replayed yet), or the last session's records could not be read when the
   * project opened (`unreadable`, they were discarded).
   */
  recoveryNotice: RecoveryNotice | null;
  /**
   * Crash recovery stopped recording edits (storage stayed full, or too many
   * records failed to write): a crash now loses the edits since, until a Save
   * All leaves nothing unsaved.
   */
  journalPaused: boolean;
  /** Open documents with unsaved edits. */
  dirtyDocuments: OpenDocument[];
  /**
   * New assets never saved (Content Browser, picker Create New): Save All
   * writes them, Auto-Save does not, and leaving the project discards them
   * unless saved. Sorted by path; keeps its identity until the set or a name changes.
   */
  unsavedAssets: readonly UnsavedAsset[];
  projectDirty: boolean;
  autoSaveStatus: { state: "saving" | "saved" | "error"; message?: string } | null;
  /** Documents a Save All the user asked for left unsaved because someone else has locked them. */
  saveFailed: SaveFailed | null;
  templates: ProjectTemplateCatalogEntry[];
  homepageReady: boolean;
  refreshTemplates: () => Promise<void>;
  openProject: (source?: "folder" | "zip") => Promise<void>;
  createEmptyProject: (
    name: string,
    options?: CreateProjectOptions,
  ) => Promise<void>;
  createFromTemplate: (
    templateId: string,
    name: string,
    options?: CreateProjectOptions,
  ) => Promise<void>;
  openListedProject: (handle: ProjectFolderHandle) => Promise<void>;
  updateListedProject: (
    handle: ProjectFolderHandle,
    details: UpdateListedProjectOptions,
  ) => Promise<void>;
  removeListedProject: (handle: ProjectFolderHandle) => Promise<void>;
  reconnectProject: () => Promise<void>;
  /**
   * Hold the auto-save timer while a prompt lists unsaved work, so the choice
   * it asks for applies to that work. Resuming starts a new interval when
   * something is still unsaved.
   */
  setAutoSavePaused: (paused: boolean) => void;
  /**
   * The Save All the user asked for (`purpose` names what for in Save
   * Failed): documents someone else has locked are listed in Save Failed.
   */
  saveAll: (purpose?: SaveFailedPurpose) => Promise<SaveAllOutcome>;
  /**
   * Drops every unsaved new asset from memory and from the Content Browser
   * (Discard in a prompt that lists them); nothing on disk changes.
   */
  discardUnsavedAssets: () => void;
  /** Save Failed's **Ignore**: the documents stay unsaved in the editor. */
  dismissSaveFailed: () => void;
  /**
   * Save Failed's **Discard Changes**: reloads the open documents of `paths`
   * from disk, dropping their unsaved edits, Undo history and recovery
   * records. False when it could not now: documents are read-only (Play,
   * Simulation, a pull) or a file could not be read.
   */
  discardDocumentChanges: (paths: string[]) => Promise<boolean>;
  /**
   * Writes a Code document's missing `.ts` source with `source` at once and shows it in the open tab, without an
   * Undo step or a dirty mark (restoring a file, not an edit). The tab's other unsaved edits stay.
   */
  restoreCodeSource: (documentId: string, source: string) => Promise<void>;
  /** Closes a clean project; unsaved work returns it without asking a session to stop. */
  closeProject: () => Promise<CloseProjectResult>;
  /**
   * Ask a running Play or Simulate session to stop before the close prompt's
   * Save All, whose writes the session's authoring lock refuses.
   */
  releaseSessionsForProjectClose: () => Promise<boolean>;
  /** Close without saving once sessions stop and queued writes finish; false when a session refused. */
  forceCloseProject: () => Promise<boolean>;
  exportProject: (snapshot?: ProjectDocument) => Promise<Uint8Array>;
  exportGameArtifact: (options: {
    /** The platform the game is packaged for; Preview Build packs the web game. */
    platform: BuildPlatform;
    projectSnapshot?: ProjectDocument;
    previewBuild?: boolean;
    playerFiles?: Map<string, Uint8Array>;
    onPhase?: (phase: "Compiling" | "Writing Pack") => void;
    startupSceneGuid?: string | null;
  }) => Promise<Result<ExportArtifact, string>>;
  zipExportedGame: (artifact: ExportArtifact) => Promise<Uint8Array>;
  dismissRecovery: () => Promise<void>;
  /**
   * Recover Edits. With `replaceChanged` it goes ahead over documents edited
   * or saved since the project opened, after the user confirmed
   * (`recoveryNotice` `changed`).
   */
  keepRecovery: (options?: { replaceChanged?: boolean }) => void;
  /** Closes `recoveryNotice` (its Cancel or OK). */
  dismissRecoveryNotice: () => void;
  /** Opens (or activates) an asset tab; `activate: false` opens it behind the active tab. */
  openDocument: (ref: DocumentRef, options?: { activate?: boolean }) => Promise<void>;
  /** Loads a canonical working document without creating or activating a tab. */
  ensureAssetDocument: (ref: DocumentRef) => Promise<string>;
  /**
   * Keep a finished Play recorder payload in the project's derived data, once per payload. With `keep`, older
   * traces beyond that many are then deleted, except ones open in a tab. Null without a project.
   */
  saveRecordedTrace: (payload: TracePayload, options?: { keep?: number }) => Promise<DocumentRef | null>;
  /** Save a finished recorder payload, unless it is saved already, and open its read-only Trace tab. */
  openRecordedTrace: (payload: TracePayload, options?: { keep?: number }) => Promise<void>;
  /** The project's recorded traces, newest first. */
  listRecentTraces: () => Promise<TraceDocumentEntry[]>;
  /** Open a recorded trace again in a read-only Trace tab. */
  openTraceDocument: (path: string) => Promise<void>;
  pendingExclusiveScene: DocumentRef | null;
  /** A Scene or Scene Layer is loading into its tab, or its load failed and the dialog that says so is open. */
  sceneDocumentLoading: boolean;
  confirmExclusiveSceneOpen: (mode: "save" | "discard") => Promise<void>;
  cancelExclusiveSceneOpen: () => void;
  /** Opens or activates a transient tab (a Text Editor tab: no asset, never saved or restored). Returns its id. */
  openTransientDocument: (ref: DocumentRef, setActive?: boolean) => string;
  /**
   * Closes the tab, unsaved edits included: the caller asks first. A tab that only becomes unsaved while closing (a
   * Simulation that stops for the close and keeps its changes) stays open instead, and `onUnsaved` is called.
   */
  closeDocument: (id: string, options?: { onUnsaved?: () => void }) => void;
  /** Why closing the tab would be refused now (a session's authoring lock), or null: also for one whose close ends that session. */
  documentCloseRefusal: (id: string) => string | null;
  closeDocumentsForPaths: (paths: Iterable<string>) => void;
  /**
   * Deletes an Enum member or a Structure field from its open tab together with every stored value and wire that uses
   * it, in assets open or not, and writes them and the type's own file as one file operation, like an asset rename: all
   * of it or, when it rejects, nothing. Open tabs follow in place, keeping their unsaved edits, and lose their Undo
   * history. In the type's tab it is one Undo step: Undo and Redo do the whole of it again, in the same assets, leaving
   * alone what was changed there since. Resolves with how many assets changed (0: only the tab did) and how many Map
   * entries kept the member as their key because their Map already had the replacement.
   */
  deleteTypeMember: (request: TypeMemberDelete) => Promise<{ assets: number; keptMapKeys: number }>;
  replaceClassReferencesBeforeDelete: (
    replacements: readonly ClassAssetReplacement[],
    deletingGuids: ReadonlySet<string>,
    onProgress?: (currentName: string) => Promise<void>,
  ) => Promise<void>;
  repairAfterAssetDelete: (
    deletedGuids: ReadonlySet<string>,
    deletedClassNames?: ReadonlySet<string>,
    onProgress?: (currentName: string) => Promise<void>,
    /** Storage folders the operation deleted. */
    deletedFolders?: readonly string[],
  ) => Promise<void>;
  setActiveDocument: (id: string) => void;
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  reorderClosableTabs: (fromIndex: number, toIndex: number) => void;
  /** Apply a graph edit through the command layer (marks dirty + undoable). */
  applyGraphChange: (id: string, next: SerializedGraph) => Promise<boolean>;
  /**
   * Change Class `header.parentClass` without rewriting the graph payload.
   * Returns an error string when the reparent is rejected.
   */
  reparentClassDocument: (
    id: string,
    newParentId: string,
  ) => Promise<string | null>;
  /**
   * Apply a scene edit through the command layer (marks dirty + undoable);
   * an edit with `mergeKey` joins the latest Undo step of the same key.
   */
  applySceneChange: (
    id: string,
    next: SerializedScene,
    options?: { mergeKey?: string },
  ) => Promise<boolean>;
  /** Whether the document holds `next`, also when it already did; false when the edit was refused (closed, read-only or locked). */
  applyAssetDocumentChange: (
    id: string,
    next: Record<string, unknown>,
    mergeKey?: string,
  ) => Promise<boolean>;
  /** Scene, runtime object, and explicit preload ownership; `keep` holds what it released past the short retention (Play). */
  createAssetLoadScope: (owner: string, options?: AssetLoadScopeOptions) => AssetLoadScope;
  getAssetLoadState: (guid: string) => AssetLoadState;
  /** `AssetLoadingService.onFailuresForgotten` of the open project. */
  onAssetFailuresForgotten: (listener: () => void) => () => void;
  /** Font source / other binary chunks. */
  readAssetChunk: (path: string, chunkId: string, options?: { ownerDocumentId?: string; scope?: AssetLoadScope; signal?: AbortSignal; priority?: AssetLoadPriority }) => Promise<Uint8Array | null>;
  writeAudioClipChunk: (
    path: string,
    chunkId: string,
    bytes: Uint8Array,
    mime: string,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  /** Its open tab loses the clip and its Undo history: the sound is gone from the file. */
  removeAudioClipChunk: (
    path: string,
    chunkId: string,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  /** Write Recast bake bytes onto the Scene asset extra chunk. */
  writeSceneNavmeshChunk: (
    path: string,
    bytes: Uint8Array,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  writeSceneAudioReverbChunk: (
    path: string,
    bytes: Uint8Array,
    payload: Record<string, unknown>,
  ) => Promise<void>;
  /** Keep a reverb bake for a Scene's geometry in memory, without writing its file (an unedited, open Scene). */
  stageSceneAudioReverb: (path: string, bytes: Uint8Array, payload: Record<string, unknown>) => void;
  /** The reverb kept in memory for a Scene payload's geometry, or null: what Play uses when the file holds none. */
  stagedSceneAudioReverb: (guid: string, payload: Record<string, unknown>) => Uint8Array | null;
  /** Persist project.json settings (Input, 2D units, textures, …). */
  updateProjectVersion: (version: string) => void;
  updateProjectSettings: (settings: Partial<ProjectDocument["settings"]>) => void;
  sourceControl: SourceControlService;
  /** Integrated mode's Git sync; one instance for the provider's lifetime, read through `useIntegratedSync()`. */
  sourceControlSync: SourceControlSyncService;
  prefillSourceControlFromGit: () => Promise<GitConfigPrefill>;
  /** The open project's folder for the source control mode rules: its storage tier and whether it has a readable `.git`. */
  readSourceControlFolder: () => Promise<{ tier: StorageTier | null; hasGit: boolean }>;
  /**
   * Clone: the repository's branch into a new project in app storage, with
   * Integrated mode and the repository and branch filled in; open the
   * returned folder as a listed project. `transfer` reports bytes; `signal`
   * cancels, which removes the folder and rejects with a `cancelled` `SyncError`.
   */
  cloneProject: (request: CloneProjectRequest, transfer: TransferMonitor, signal: AbortSignal) => Promise<ProjectFolderHandle>;
  /**
   * Publish: creates the empty repository on the host and publishes the open
   * project to it (`.gitattributes` and `.gitignore`, Integrated mode, the
   * first commit and push). Project Settings' Publish and a Remote New
   * Project share it. Resolves with how far it got; rejects only without an
   * open project.
   */
  publishToNewRepository: (repository: NewRepositoryRequest) => Promise<PublishOutcome>;
  /**
   * Why a Remote New Project opened without a repository (it stayed Local),
   * shown above the documents until dismissed or the project closes.
   */
  publishNotice: { message: string } | null;
  dismissPublishNotice: () => void;
  /** What Publish would push: assets, bytes, and the share stored through Git LFS. */
  summarizeProjectForPublish: () => Promise<PublishSummary>;
  /**
   * Records on this device whether Haptic may run Git in the open project's
   * desktop working copy (the one-Git-app warning's answer, kept in its
   * `.git/config`), then, in Integrated mode, opens or closes the Git client
   * to match. `project.json` is untouched. Rejects when it cannot be written.
   */
  setSourceControlAdoption: (adopted: boolean) => Promise<void>;
  /**
   * Runs `work` in the project write queue with the debounced save cancelled,
   * so no editor save races a pull writing project files.
   */
  withProjectWrites: <T>(work: () => Promise<T>) => Promise<T>;
  /**
   * A pull wrote `paths` while `hold` kept the documents read-only: rescans
   * the registry and classifies the changes as the foreground rescan does,
   * reloads the whole project or the clean changed documents without asking,
   * releasing `hold` in the same step, and leaves changed documents with
   * unsaved edits to the external-change prompt. Resolves null once
   * everything it had to load is loaded (`hold` released); otherwise to a
   * `PulledReloadFailure`, which takes over from `hold` and keeps documents
   * read-only and saves refused until released or retried.
   */
  applyPulledChanges: (paths: readonly string[], hold: AuthoringHold) => Promise<PulledReloadFailure | null>;
  externalChangePrompt: ExternalChangePrompt | null;
  /** Resolves to why nothing was reloaded, or null. */
  confirmExternalChangeReloadProject: () => Promise<string | null>;
  /** Resolves to the paths that could not be read; null when documents were read-only, so none was reloaded. */
  confirmExternalChangeReloadDocs: (paths: string[]) => Promise<string[] | null>;
  dismissExternalChange: () => void;
  undoActiveDocument: () => void;
  redoActiveDocument: () => void;
  canUndoActiveDocument: boolean;
  canRedoActiveDocument: boolean;
  /**
   * Set when an edit was larger than the Undo memory limit: it applied, but
   * its document's Undo history was cleared. Once per gesture; `sequence`
   * advances for each new notice. With `refused`, Undo or Redo of a step that
   * changes other files too could not run, and why; it changed nothing.
   */
  undoHistoryNotice: { documentId: string; sequence: number; refused?: { direction: "undo" | "redo"; reason: string } } | null;
  dismissUndoHistoryNotice: () => void;
  registerDockviewApi: (
    id: string,
    api: DockviewApi,
    surface?: DockviewSurface,
  ) => void;
  unregisterDockviewApi: (id: string, surface?: DockviewSurface) => void;
  captureLayoutForId: (id: string) => void;
  sceneMode: SceneMode;
  setSceneMode: (id: string, mode: SceneMode) => void;
  /** Brings a window of the active document to the front, opening it when it is closed. */
  activateDockPanel: (panelId: string) => void;
  toggleDockWindow: (panelId: string) => void;
  /** Lays the active document's dock (its Scene mode's, for a Scene) out as a new document's, ending Focus. */
  resetDockLayout: () => void;
  isDockWindowOpen: (panelId: string) => boolean;
  getOpenDockWindowCount: () => number;
  isLayoutFocused: boolean;
  toggleLayoutFocus: () => void;
  /** Lazy CB thumbnail decode (derived-data LRU, separate from scene cache). */
  loadAssetThumbnail: (assetGuid: string) => Promise<Uint8Array | null>;
  writeAssetThumbnail: (assetGuid: string, bytes: Uint8Array, expected?: AssetThumbnailWriteIdentity) => Promise<void>;
  thumbnailVersions: ThumbnailVersions;
  thumbnailsEnabled: boolean;
  /** Compiles the game's scripts: of the assets asked for (Play, Simulation, the export's error check), or of the whole project (Compile). */
  compileGameScripts: (requiredGuids?: ReadonlySet<string>, sourceDocuments?: readonly OpenDocument[], sourceProject?: ProjectDocument, compileOptions?: GameScriptCompileOptions) => Promise<{
    bundles: ScriptBundleEntry[];
    diagnostics: Diagnostic[];
  }>;
  /** Play's content checks of a closure's documents (`PlayAssetSourceHost.checkContent`). */
  checkPlayContent: (documents: readonly PlayContentDocument[], values: RuntimeValueContext) => Promise<Diagnostic[]>;
  /** The problems of the open graph documents (all, or those named) as a compile finds them (`createOpenGraphChecks`). */
  checkOpenGraphs: OpenGraphChecks["check"];
  /** Calls `listener` with what a save or an export found on the open graph documents. */
  subscribeGraphChecks: OpenGraphChecks["subscribe"];
  compileEditorUtilityScripts: (options?: { check?: boolean }) => Promise<EditorUtilityCompile>;
  loadAssetDocument: (
    kind: AssetDocumentKind,
    path: string,
  ) => Promise<unknown | null>;
  /** The Sprites a scene names, sized from their Textures, for the editor's viewports and previews. */
  collectEditorSpritePayloads: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
  ) => Promise<Map<string, SpritePayload>>;
  collectEditorWaterContent: (requiredGuids?: ReadonlySet<string>) => Promise<Map<string, WaterDefinition>>;
  collectEditorRenderTargets: (requiredGuids?: ReadonlySet<string>) => Promise<{ renderTargets: Map<string, RenderTargetPayload>; renderTargetTextures: Map<string, RenderTargetTexturePayload> }>;
  collectEditorTilemapContent: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
  ) => Promise<{
    tilemaps: Map<string, TilemapPayload>;
    tilesets: Map<string, TilesetPayload>;
  }>;
  /** GPU texture bytes (KTX2 or LOD-downsampled source) for sprite, tileset, and material `textureGuid`s. */
  collectEditorTextureBytes: (
    sprites: ReadonlyMap<string, SpritePayload>,
    tilesets: ReadonlyMap<string, TilesetPayload>,
    extraGuids?: readonly string[],
    spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>,
    includeMaterialParameterTextures?: boolean,
    editorLodOverride?: import("@haptic/assets").EditorTextureLod | null,
    preserveSourceGuids?: ReadonlySet<string>,
  ) => Promise<Map<string, Uint8Array>>;
  /** Authored Texture payload pixels for overlay 2DTexture world size. */
  collectEditorTexturePixelSizes: (
    sprites: ReadonlyMap<string, SpritePayload>,
    tilesets: ReadonlyMap<string, TilesetPayload>,
    extraGuids?: readonly string[],
    spriteAnimations?: ReadonlyMap<string, SpriteAnimationPayload>,
  ) => Map<string, { width: number; height: number }>;
  /** Facetype JSON bytes for Text3DComponent Font references. */
  collectEditorFontFacetypeBytes: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
  ) => Promise<Map<string, Uint8Array>>;
  /** MSDF JSON + PNG pairs for overlay 2D Text. */
  collectEditorFontMsdfPair: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
  ) => Promise<Map<string, { json: Uint8Array; png: Uint8Array }>>;
  /** FontFace source bytes for Bitmap 2D Text. */
  collectEditorFontFaceEntries: (requiredGuids?: ReadonlySet<string>) => Promise<
    import("@haptic/render").FontAssetEntry[]
  >;
  /** Compiled CSS stacks for Bitmap overlay 2D Text. */
  collectEditorFontCssStacks: () => {
    fontDefaultGuid: string | null;
    fontCssStack: string;
    fontCssStackByGuid: Map<string, string>;
    fontPixelSize: number;
    fontPixelSizeByGuid: Map<string, number>;
  };
  /** Model source bytes for scene MeshComponent `assetGuid`s. */
  collectEditorModelBytes: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
    requiredGuids?: ReadonlySet<string>,
  ) => Promise<Map<string, Uint8Array>>;
  /** The Models a scene names, with their Material slots, for the editor's viewports and previews. */
  collectEditorModelPayloads: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
  ) => Promise<Map<string, import("@haptic/assets").ModelPayload>>;
  /** The Input Actions and Axes a package of the project holds, for Play; `payloads` are those already read, by guid. */
  collectPlayInputAssets: (payloads?: ReadonlyMap<string, unknown>) => Promise<InputAssetDefinition[]>;
  /** The project's audio mixer, channels, attenuations and Audio settings, for the Scene and Prefab viewports' audio debug view; an Audio asset's bytes load when first played. */
  collectEditorAudio: (requiredGuids?: ReadonlySet<string>) => Promise<{
    library: import("../lib/play-audio").PlayAudioLibrary;
    loadSourceBytes: import("../lib/play-audio").PlayAudioSourceLoader;
  }>;
  /** Surface, post-process, and particle materials plus transitive Material Functions. */
  collectEditorMaterialLibrary: (
    scene?: SerializedScene | null,
    extraScenes?: readonly SerializedScene[],
    extraMaterialGuids?: readonly string[],
  ) => Promise<{
    documents: Map<string, MaterialDocument>;
    functions: Map<string, MaterialFunctionDocument>;
    textureGuids: string[];
  }>;
  /** Class graph payload from an open tab or disk. */
  loadGraphDocument: (path: string) => Promise<SerializedGraph | null>;
  /** True when Compile should run: never compiled this session, or open graphs changed. */
  graphsNeedCompile: boolean;
  /** Project-wide search index (headers + Scene/Graph documents). */
  searchIndex: ProjectSearchIndex | null;
}

type DocumentActionName = {
  [K in keyof DocumentContextValue]: DocumentContextValue[K] extends (
    ...args: never[]
  ) => unknown
    ? K
    : never;
}[keyof DocumentContextValue];

/**
 * Every callback of the document context. Each keeps its identity for the
 * provider's lifetime and reads documents, the project, Anim modes and other
 * provider state when it runs. A component that calls one while rendering
 * (`isDockWindowOpen`, `textureUsageBlockedReason`, …) and shows the result
 * must also subscribe to the state it depends on through a narrow hook.
 */
export type DocumentActions = Pick<DocumentContextValue, DocumentActionName>;

/*
 * Narrow slices of the document context. Each object keeps its identity until
 * one of its fields changes, so its readers re-render only for that state.
 * Each picks its fields from `DocumentContextValue` under the same names.
 */

/** `useProjectState()`: changes when the project document is replaced. */
export type ProjectState = Pick<DocumentContextValue, "projectDocument" | "projectName">;
/**
 * `useRegistryState()`: the asset registry and the registry-adjacent state
 * that advances `registryEpoch`. Document edits and tab changes leave it.
 */
export type RegistryState = Pick<
  DocumentContextValue,
  | "assetRegistry"
  | "registryEpoch"
  | "encodingTextures"
  | "projectGuid"
  | "extensionService"
  | "pluginDescriptors"
  | "pluginDiagnostics"
  | "showPluginContent"
  | "searchIndex"
>;
/** `useActiveDocumentState()`: the active tab and its chrome state. */
export type ActiveDocumentState = Pick<
  DocumentContextValue,
  | "activeDocumentId"
  | "sceneMode"
  | "isLayoutFocused"
  | "canUndoActiveDocument"
  | "canRedoActiveDocument"
>;
/**
 * `useSaveState()`: unsaved work, edits still waiting for Recover or Discard,
 * and Auto-Save. `dirtyDocuments` keeps its identity while the same documents
 * (with the same labels) are dirty, so further edits of an already dirty
 * document do not change it.
 */
export type SaveState = Pick<DocumentContextValue, "dirtyDocuments" | "unsavedAssets" | "projectDirty" | "autoSaveStatus" | "recoveryAvailable" | "journalPaused">;
/** `useCompileState()`: compile staleness. */
export type CompileState = Pick<DocumentContextValue, "graphsNeedCompile">;
/** `useEditorShellState()`: Homepage, recovery, prompts and thumbnails. */
export type EditorShellState = Pick<
  DocumentContextValue,
  | "listedProjects"
  | "needsReconnect"
  | "recoveryAvailable"
  | "recoveryDocuments"
  | "recoveryNotice"
  | "saveFailed"
  | "templates"
  | "homepageReady"
  | "pendingExclusiveScene"
  | "sceneDocumentLoading"
  | "externalChangePrompt"
  | "undoHistoryNotice"
  | "publishNotice"
  | "thumbnailsEnabled"
>;
/** `useSourceControl()`: a new object whenever source control state changes. */
export type SourceControlState = Pick<DocumentContextValue, "sourceControl">;

