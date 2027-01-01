import type {
  AssetDocumentKind,
  DocumentKind,
  DocumentRef,
  PanelPlacement,
  ProjectLayouts,
  SerializedActor,
  SerializedGraph,
  SerializedScene,
} from "@haptic/core";
import {
  ASSET_DOCUMENT_KINDS,
  CONTENT_BROWSER_ID,
  CONTENT_BROWSER_REF,
  createDocumentRef,
  documentId,
  isAssetDocumentKind,
  isChromeDocumentId,
  isChromeDocumentKind,
  isExtensionDocumentKind,
  isSceneWorkspaceKind,
  isTransientDocumentId,
  isTransientDocumentKind,
  parseDocumentId,
  SOURCE_CONTROL_ID,
  SOURCE_CONTROL_REF,
} from "@haptic/core";
import type { ProjectDocument } from "@haptic/core";
import { isExtensionGeneratedRootId, type AssetLoadScope } from "@haptic/assets";
import { recordDocumentDirty } from "../lib/dirty-trace";
import { sameDocumentContent } from "../lib/document-content-identity";
import type { OpenInstanceSync } from "../lib/prefab-instance-sync";
import { editorTabContentForKind } from "../lib/scene-layer-document";
import type { EditorCameraSessionState } from "@haptic/render/editor-camera-state";
import { EditorCameraMemory } from "../lib/editor-camera-memory";
import type { ProjectService } from "./project-service";
import {
  clearTextEditorSessions,
  getTextEditorSession,
  removeTextEditorSession,
  repathTextEditorSessions,
  textEditorSourceDocumentId,
} from "./text-editor-sessions";
import {
  clearDocumentationSessions,
  documentationReturnDocumentId,
  removeDocumentationSession,
} from "./documentation-sessions";

export type DocumentContent =
  | SerializedScene
  | SerializedGraph
  | Record<string, unknown>;

export interface OpenDocument {
  id: string;
  ref: DocumentRef;
  content: DocumentContent | null;
  layout: Record<string, unknown> | null;
  dirty: boolean;
  /** Canonical working document used by another editor, without its own tab. */
  background?: boolean;
  /**
   * Its file lacks its refreshed Class and Prefab instances, until a save writes them. `unrecorded`: nor does the crash
   * journal hold them for its next edit, as a save may empty it whenever the document is clean (`takeUnrecordedRefresh`).
   */
  refreshPastFile?: "recorded" | "unrecorded";
  /**
   * Rows its instances lost with a component of their Class or Prefab, which return with it (`refreshSceneInstances`):
   * as its content had them, and as its saved content did. A save leaves the file without them.
   */
  removedInstanceRows?: { content: readonly SerializedActor[]; saved: readonly SerializedActor[] };
  /** The pinned Source Control document only: it holds Integrated mode's windows (Changes and Locks). */
  sourceControlIntegrated?: boolean;
}

export interface SimulationDocumentLease {
  readonly baseline: OpenDocument;
  /** Synchronous capability: no public writable window exists during admission. */
  apply<T>(operation: (scene: SerializedScene) => { scene: SerializedScene; value: T }):
    { ok: true; value: T } | { ok: false; reason: string };
  release(): void;
}

export interface DocumentRegistryState {
  openDocuments: Map<string, OpenDocument>;
  tabOrder: string[];
  activeDocumentId: string | null;
  panelPlacements: Record<string, Record<string, PanelPlacement>>;
  showPluginContent: boolean;
}

export interface DocumentLoadOptions {
  signal?: AbortSignal;
  /** Retain a shared working document without adding visible navigation. */
  background?: boolean;
  /** Host paints blocking progress before storage access starts. */
  beforeLoad?: (ref: DocumentRef) => Promise<void>;
  /** Runs after a successful read, before replacing any open document. */
  beforeCommit?: (ref: DocumentRef) => void;
}

/** Identity changes that editor session state keyed by document id follows. */
export type DocumentIdentityEvent =
  | { type: "opened"; id: string }
  | { type: "repathed"; oldId: string; newId: string };

export type DocumentIdentityListener = (event: DocumentIdentityEvent) => void;

/** Session-owned authoring protection, independent of source-control locks. */
export interface DocumentAuthoringLock {
  readonly readOnly: boolean;
  readonly reason: string | null;
  /** Advances on every lease change, including a lock acquired and released during I/O. */
  readonly revision: number;
}

/**
 * One revision per document kind. A kind's revision advances whenever what a
 * reader of that kind's open documents sees changes: a document of the kind
 * opens, closes, moves, is reordered among the tabs, or has its content,
 * layout or dirty state changed (edits, Undo / Redo, reloads, patches,
 * saves). Every advance takes the next value of one service-wide sequence, so
 * revisions never repeat and {@link documentKindsRevision} combines kinds.
 */
export type DocumentRevisions = Readonly<Record<DocumentKind, number>>;

const DOCUMENT_KINDS: readonly DocumentKind[] = [
  "content-browser",
  "source-control",
  "text-editor",
  "documentation",
  ...ASSET_DOCUMENT_KINDS,
];

/** Where a closed transient tab returns: a Text Editor tab's field document, a Documentation tab's opener. */
function transientReturnDocumentId(ref: DocumentRef): string | null {
  return ref.kind === "documentation" ? documentationReturnDocumentId(ref.path) : textEditorSourceDocumentId(ref.path);
}

const NO_ROWS: readonly SerializedActor[] = [];

function setRemovedInstanceRows(doc: OpenDocument, content: readonly SerializedActor[], saved: readonly SerializedActor[]): void {
  if (content.length > 0 || saved.length > 0) doc.removedInstanceRows = { content, saved };
  else delete doc.removedInstanceRows;
}

function initialDocumentRevisions(): DocumentRevisions {
  return Object.fromEntries(
    DOCUMENT_KINDS.map((kind) => [kind, 0]),
  ) as Record<DocumentKind, number>;
}

/**
 * The latest revision among `kinds`. It changes exactly when a document of one
 * of them changes, so a memo keyed on it ignores edits to every other kind.
 */
export function documentKindsRevision(
  revisions: DocumentRevisions,
  kinds: Iterable<DocumentKind>,
): number {
  let latest = 0;
  for (const kind of kinds) latest = Math.max(latest, revisions[kind] ?? 0);
  return latest;
}

function sameLayout(
  a: Record<string, unknown> | null,
  b: Record<string, unknown> | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** `changed`: a tab opened, closed or moved, a document's windows were arranged, or an editor camera moved; `released`: a viewport let go of its camera (tab closed, remount). */
export type LayoutActivity = "changed" | "released";

/** The tabs of an order that a reopened project restores: chrome tabs are always there. */
function assetTabs(tabOrder: readonly string[]): string[] {
  return tabOrder.filter((id) => !isChromeDocumentId(id));
}

function editorCameraSnapshot(layout: Record<string, unknown> | undefined): Map<string, string> {
  return new Map(Object.entries(layout ?? {}).map(([guid, pose]) => [guid, JSON.stringify(pose)]));
}

/**
 * Each document's window arrangement by id, JSON per document: its dock layouts, without the window that has the focus,
 * which a press in any of them changes, and the places of its hidden windows.
 */
function arrangementSnapshot({ documents, panelPlacements }: Pick<ProjectLayouts, "documents" | "panelPlacements">): Map<string, string> {
  const arranged = (key: string, value: unknown) => key === "activeGroup" ? undefined : value;
  return new Map(Object.entries(documents).map(([id, layout]) => [id, JSON.stringify([layout, panelPlacements?.[id] ?? {}], arranged)]));
}

/** One reading of a file into a tab (`DocumentService.tabOrigin`). */
export interface TabOrigin {
  /** How often the tab's content was written to its file since. */
  saves: number;
}

export class DocumentService {
  private readonly assetScopes = new Map<string, AssetLoadScope>();
  private readonly pendingLoads = new Map<string, Set<AbortController>>();
  private readonly identityListeners = new Set<DocumentIdentityListener>();
  private readonly authoringLocks = new Map<symbol, string>();
  private readonly authoringLockListeners = new Set<() => void>();
  private authoringLock: DocumentAuthoringLock = Object.freeze({ readOnly: false, reason: null, revision: 0 });
  private revisionSequence = 0;
  private revisions: DocumentRevisions = initialDocumentRevisions();
  /**
   * The content each open document's file holds (as loaded, or as last
   * written), kept by reference. Weak keys follow tab renames without
   * retaining closed project content.
   */
  private readonly savedContent = new WeakMap<OpenDocument, DocumentContent>();
  private readonly origins = new WeakMap<OpenDocument, TabOrigin>();

  /**
   * Dirty means the content differs from what is saved, after any change:
   * an edit, Undo, Redo or journal replay. Edits replace only what they change
   * and share the rest with the saved content, so the comparison walks about
   * the size of the change (`sameDocumentContent`).
   */
  private updateDirty(doc: OpenDocument): void {
    const saved = this.savedContent.get(doc);
    doc.dirty = saved === undefined || !sameDocumentContent(saved, doc.content);
    if (doc.dirty) recordDocumentDirty(doc.ref.kind, doc.id);
    else if (doc.refreshPastFile) doc.refreshPastFile = "unrecorded";
  }

  getAuthoringLock(): DocumentAuthoringLock {
    return this.authoringLock;
  }

  onAuthoringLockChange(listener: () => void): () => void {
    this.authoringLockListeners.add(listener);
    return () => { this.authoringLockListeners.delete(listener); };
  }

  /** Each owner releases only its own lock; repeating a release is harmless. */
  lockAuthoring(reason: string): () => void {
    const key = Symbol();
    this.authoringLocks.set(key, reason.trim() || "Document authoring is read-only.");
    this.publishAuthoringLock();
    return () => {
      if (this.authoringLocks.delete(key)) this.publishAuthoringLock();
    };
  }

  /** The private lease alone can install its one fully admitted Simulation result. */
  beginSimulationDocument(id: string): SimulationDocumentLease {
    this.assertAuthoringWritable();
    const document = this.state.openDocuments.get(id);
    if (!document || document.ref.kind !== "scene" || !document.content) throw new Error("The Simulation Scene is not open.");
    const baseline = Object.freeze({ ...document, ref: Object.freeze({ ...document.ref }) });
    const key = Symbol("simulation-document");
    this.authoringLocks.set(key, "Read-only during Simulation Play");
    this.publishAuthoringLock();
    let applied = false;
    return {
      baseline,
      apply: operation => {
        if (!this.authoringLocks.has(key) || applied) return { ok: false, reason: "The Simulation document lease is no longer current." };
        if (this.authoringLocks.size !== 1) return { ok: false, reason: "Another editor operation owns authoring protection." };
        const current = this.state.openDocuments.get(id);
        if (current !== document || current.ref.kind !== "scene" || current.content !== baseline.content || current.ref.path !== baseline.ref.path || current.dirty !== baseline.dirty) {
          return { ok: false, reason: "The authoring Scene changed after Simulation began." };
        }
        // The operation must synchronously admit history before returning a changed
        // scene. All authoring guards remain locked while it runs.
        const result = operation(baseline.content as SerializedScene);
        if (result.scene !== baseline.content) {
          current.content = result.scene; current.dirty = true; applied = true;
          current.ref = createDocumentRef(current.ref.kind, current.ref.path, result.scene, current.ref.label);
          this.advanceKinds([current.ref.kind]);
          recordDocumentDirty(current.ref.kind, id);
        }
        return { ok: true, value: result.value };
      },
      release: () => { if (this.authoringLocks.delete(key)) this.publishAuthoringLock(); },
    };
  }

  assertAuthoringWritable(): void {
    if (this.authoringLock.readOnly) throw new Error(this.authoringLock.reason!);
  }

  /** Why a tab cannot close now: navigation may close a clean asset tab; source-scene/dirty closure needs Stop. */
  documentCloseRefusal(id: string): string | null {
    const document = this.state.openDocuments.get(id);
    return document && (document.ref.kind === "scene" || document.dirty) && this.authoringLock.readOnly ? this.authoringLock.reason : null;
  }

  assertDocumentCanClose(id: string): void {
    const refusal = this.documentCloseRefusal(id);
    if (refusal !== null) throw new Error(refusal);
  }

  private publishAuthoringLock(): void {
    this.authoringLock = Object.freeze({
      readOnly: this.authoringLocks.size > 0,
      reason: this.authoringLocks.values().next().value ?? null,
      revision: this.authoringLock.revision + 1,
    });
    for (const listener of [...this.authoringLockListeners]) listener();
  }

  /** `opened` fires when a new tab entry is created; `repathed` on every path change. */
  onIdentityChange(listener: DocumentIdentityListener): () => void {
    this.identityListeners.add(listener);
    return () => {
      this.identityListeners.delete(listener);
    };
  }

  private emitIdentity(event: DocumentIdentityEvent): void {
    for (const listener of [...this.identityListeners]) listener(event);
  }

  /**
   * Per-kind revisions (see {@link DocumentRevisions}). The object is replaced
   * whenever a kind advances and kept otherwise, so callers may key on it.
   */
  getRevisions(): DocumentRevisions {
    return this.revisions;
  }

  private advanceKinds(kinds: Iterable<DocumentKind>): void {
    const unique = new Set(kinds);
    if (unique.size === 0) return;
    const next = ++this.revisionSequence;
    const revisions: Record<string, number> = { ...this.revisions };
    for (const kind of unique) revisions[kind] = next;
    this.revisions = revisions as DocumentRevisions;
  }

  /** Set by source control sync; the tab survives `initializeFromProject` while it is. */
  private sourceControlTabShown = false;
  /** The pinned Source Control tab holds Integrated mode's windows. */
  private sourceControlIntegrated = false;

  private state: DocumentRegistryState = {
    openDocuments: new Map(),
    tabOrder: [],
    activeDocumentId: null,
    panelPlacements: {},
    showPluginContent: false,
  };

  /** Remembered editor cameras by asset guid, from and for `layout.json`. */
  private editorCameras = new EditorCameraMemory();
  /** Mounted viewports' live editor cameras by document id, read when `layout.json` is written. */
  private readonly editorCameraSources = new Map<string, () => EditorCameraSessionState | null>();

  /** The remembered editor camera of the asset `guid`, from this session or `layout.json`. */
  rememberedEditorCamera(guid: string): EditorCameraSessionState | null {
    return this.editorCameras.get(guid);
  }

  /** A viewport released its camera (tab closed, remount): remembered, and reported as `released` activity. */
  rememberEditorCamera(guid: string, pose: EditorCameraSessionState): void {
    this.editorCameras.set(guid, pose);
    this.noteLayoutActivity("released");
  }

  /** The asset tabs `layout.json` last held, in order. */
  private tabsWritten: readonly string[] = [];
  /** Each remembered camera as `layout.json` last held it, by guid (JSON per pose, so order never matters). */
  private editorCamerasWritten: ReadonlyMap<string, string> = new Map();
  /** Each document's window arrangement as `layout.json` last held it (`arrangementSnapshot`). */
  private arrangementsWritten: ReadonlyMap<string, string> = new Map();
  private readonly layoutActivityListeners = new Set<(activity: LayoutActivity) => void>();

  /** Called where a tab opens, closes, moves (`pinStickyTabs`) or a background document becomes one. */
  private noteTabChange(): void {
    if (this.tabsUnwritten()) this.noteLayoutActivity("changed");
  }

  private tabsUnwritten(): boolean {
    const tabs = assetTabs(this.persistedTabs());
    return tabs.length !== this.tabsWritten.length || tabs.some((id, index) => id !== this.tabsWritten[index]);
  }

  /** Whether the open asset tabs, their window arrangements or a remembered camera differ from what `layout.json` last held. */
  layoutUnwritten(): boolean {
    if (this.tabsUnwritten()) return true;
    for (const [id, arrangement] of arrangementSnapshot(this.buildLayouts())) if (this.arrangementsWritten.get(id) !== arrangement) return true;
    const current = editorCameraSnapshot(this.editorCameras.toLayout());
    if (current.size !== this.editorCamerasWritten.size) return true;
    for (const [guid, pose] of current) if (this.editorCamerasWritten.get(guid) !== pose) return true;
    return false;
  }

  /** `layouts` (from `buildLayouts`) is now in `layout.json`. */
  markLayoutWritten(layouts: ProjectLayouts): void {
    this.tabsWritten = assetTabs(layouts.tabOrder);
    this.editorCamerasWritten = editorCameraSnapshot(layouts.editorCameras);
    this.arrangementsWritten = arrangementSnapshot(layouts);
    // A tab opened or closed while the file was being written may have looked like no change until now.
    this.noteTabChange();
  }

  /** Tab changes, window arrangements, and camera moves and releases, for the writer that keeps `layout.json` current. */
  onLayoutActivity(listener: (activity: LayoutActivity) => void): () => void {
    this.layoutActivityListeners.add(listener);
    return () => this.layoutActivityListeners.delete(listener);
  }

  noteLayoutActivity(activity: LayoutActivity): void {
    for (const listener of this.layoutActivityListeners) listener(activity);
  }

  /** A mounted viewport's camera, read by `captureEditorCameras`; the returned call unregisters it. */
  registerEditorCameraSource(id: string, read: () => EditorCameraSessionState | null): () => void {
    this.editorCameraSources.set(id, read);
    return () => {
      if (this.editorCameraSources.get(id) === read) this.editorCameraSources.delete(id);
    };
  }

  /** Remembers every mounted viewport's camera under its document's asset guid, before `layout.json` is written. */
  captureEditorCameras(guidForPath: (path: string) => string | null): void {
    for (const [id, read] of this.editorCameraSources) {
      const path = this.state.openDocuments.get(id)?.ref.path;
      const guid = path ? guidForPath(path) : null;
      const pose = guid ? read() : null;
      if (guid && pose) this.editorCameras.set(guid, pose);
    }
  }

  getState(): DocumentRegistryState {
    return this.state;
  }

  getOpenDocumentsOrdered(): OpenDocument[] {
    return this.state.tabOrder
      .map((id) => this.state.openDocuments.get(id))
      .filter((doc): doc is OpenDocument => doc !== undefined);
  }

  getScrollableDocumentsOrdered(): OpenDocument[] {
    return this.getOpenDocumentsOrdered().filter(
      (doc) =>
        !doc.background && !isChromeDocumentKind(doc.ref.kind) && doc.ref.kind !== "scene",
    );
  }

  getDocument(id: string): OpenDocument | undefined {
    return this.state.openDocuments.get(id);
  }

  /** Preview source reads inherit the lifetime of their authored editor tab. */
  getAssetLoadScope(id: string): AssetLoadScope | undefined {
    return this.assetScopes.get(id);
  }

  ensureContentBrowserTab(): void {
    if (this.state.openDocuments.has(CONTENT_BROWSER_ID)) {
      this.pinStickyTabs();
      return;
    }

    const entry: OpenDocument = {
      id: CONTENT_BROWSER_ID,
      ref: CONTENT_BROWSER_REF,
      content: null,
      layout: null,
      dirty: false,
    };

    this.state.openDocuments.set(CONTENT_BROWSER_ID, entry);
    this.state.tabOrder.unshift(CONTENT_BROWSER_ID);
    this.pinStickyTabs();
    if (!this.state.activeDocumentId) {
      this.state.activeDocumentId = CONTENT_BROWSER_ID;
    }
    this.advanceKinds(["content-browser"]);
  }

  /** Content Browser and the Scene lead the tabs; Source Control ends them. */
  private pinStickyTabs(): void {
    const sceneId = [...this.state.openDocuments.values()].find(
      (doc) => doc.ref.kind === "scene",
    )?.id;
    const rest = this.state.tabOrder.filter(
      (id) => !isChromeDocumentId(id) && id !== sceneId,
    );
    this.state.tabOrder = [
      CONTENT_BROWSER_ID,
      ...(sceneId ? [sceneId] : []),
      ...rest,
      ...(this.state.openDocuments.has(SOURCE_CONTROL_ID) ? [SOURCE_CONTROL_ID] : []),
    ];
    this.noteTabChange();
  }

  private isPinnedChromeTabId(id: string): boolean {
    if (isChromeDocumentId(id)) return true;
    return this.state.openDocuments.get(id)?.ref.kind === "scene";
  }

  /** The pinned Source Control tab shows Integrated mode's windows (Changes and Locks). */
  get sourceControlTabIntegrated(): boolean {
    return this.sourceControlIntegrated;
  }

  /**
   * Shows or hides the pinned Source Control tab, which exists while the
   * open project's mode is not Off. `integrated` picks its windows (Changes
   * and Locks, or Locks alone); a change starts its layout afresh. Returns
   * whether the tabs changed.
   */
  setSourceControlTab(shown: boolean, integrated = this.sourceControlIntegrated): boolean {
    this.sourceControlTabShown = shown;
    const existing = this.state.openDocuments.get(SOURCE_CONTROL_ID);
    if (integrated !== this.sourceControlIntegrated) {
      this.sourceControlIntegrated = integrated;
      if (existing && shown) {
        this.state.openDocuments.set(SOURCE_CONTROL_ID, { ...existing, layout: null, sourceControlIntegrated: integrated });
        delete this.state.panelPlacements[SOURCE_CONTROL_ID];
        this.advanceKinds(["source-control"]);
        return true;
      }
    }
    if (this.state.openDocuments.has(SOURCE_CONTROL_ID) === shown) return false;
    if (shown) {
      this.state.openDocuments.set(SOURCE_CONTROL_ID, {
        id: SOURCE_CONTROL_ID,
        ref: SOURCE_CONTROL_REF,
        content: null,
        layout: null,
        dirty: false,
        sourceControlIntegrated: integrated,
      });
    } else {
      this.state.openDocuments.delete(SOURCE_CONTROL_ID);
      delete this.state.panelPlacements[SOURCE_CONTROL_ID];
      if (this.state.activeDocumentId === SOURCE_CONTROL_ID) this.state.activeDocumentId = CONTENT_BROWSER_ID;
    }
    this.pinStickyTabs();
    this.advanceKinds(["source-control"]);
    return true;
  }

  async initializeFromProject(
    projectService: ProjectService,
    projectDocument: ProjectDocument,
    layouts: ProjectLayouts,
    sceneLoadOptions?: DocumentLoadOptions,
  ): Promise<void> {
    this.assertAuthoringWritable();
    const authoringLock = this.authoringLock;
    sceneLoadOptions?.signal?.throwIfAborted();
    for (const pending of this.pendingLoads.values()) for (const controller of pending) controller.abort();
    this.pendingLoads.clear();
    for (const scope of this.assetScopes.values()) scope.dispose();
    this.assetScopes.clear();
    // Text Editor tabs edit the documents of the project being dropped; no tab outlives it.
    clearTextEditorSessions();
    clearDocumentationSessions();
    const closedKinds = [...this.state.openDocuments.values()].map(
      (doc) => doc.ref.kind,
    );
    this.state = {
      openDocuments: new Map(),
      tabOrder: [],
      activeDocumentId: null,
      panelPlacements: structuredClone(layouts.panelPlacements ?? {}),
      showPluginContent: layouts.showPluginContent === true,
    };
    this.editorCameras = new EditorCameraMemory(layouts.editorCameras);
    this.editorCamerasWritten = editorCameraSnapshot(this.editorCameras.toLayout());
    this.arrangementsWritten = arrangementSnapshot(layouts);
    this.tabsWritten = assetTabs(layouts.tabOrder);
    // Every previous tab closed; each restored one advances its kind on open.
    this.advanceKinds(closedKinds);

    this.ensureContentBrowserTab();
    // Kept across a reopen of the same project; a project now Off drops it
    // here rather than flashing it until source control reconfigures.
    if (this.sourceControlTabShown && projectDocument.settings.sourceControl.mode !== "off") {
      this.setSourceControlTab(true, projectDocument.settings.sourceControl.mode === "integrated");
    }

    const savedOrder = layouts.tabOrder.filter(
      (id) => !isChromeDocumentId(id) && id.includes(":"),
    );
    const lastSceneId = [...savedOrder]
      .reverse()
      .find((id) => parseDocumentId(id)?.kind === "scene");

    const candidates = savedOrder.flatMap((id) => {
      const parsed = parseDocumentId(id);
      if (!parsed || !isAssetDocumentKind(parsed.kind)) return [];
      if (parsed.kind === "scene" && id !== lastSceneId) return [];
      return [{ id, kind: parsed.kind, path: parsed.path }];
    });
    // Saved GUIDs already moved renamed tabs to their new paths. Drop a tab
    // whose file was deleted rather than restoring one that cannot load; the
    // checks are independent, so they run together.
    const present = await Promise.all(candidates.map(({ kind, path }) =>
      kind === "trace" || !projectService.documentExists ? true : projectService.documentExists(path),
    ));
    for (const [index, { id, kind, path }] of candidates.entries()) {
      if (this.authoringLock !== authoringLock) throw new Error("Project initialization crossed an authoring lock.");
      if (!present[index]) continue;
      // Restored navigation is metadata only. Activate through openDocument to
      // acquire a scope and read the document when the user actually needs it.
      this.state.openDocuments.set(id, {
        id,
        // Labelled as openDocument labels it on load: by the asset's display name, or a plugin's Display Name (its
        // settings file is no content the registry holds).
        ref: createDocumentRef(kind, path, undefined, kind === "plugin-settings"
          ? projectService.plugins?.find((plugin) => plugin.settingsPath === path)?.settings.displayName
          : projectService.registry?.getByPath(path)?.header?.name),
        content: null,
        layout: layouts.documents[id] ?? null,
        dirty: false,
      });
      this.state.tabOrder.push(id);
      this.advanceKinds([kind]);
    }

    sceneLoadOptions?.signal?.throwIfAborted();
    if (this.authoringLock !== authoringLock) throw new Error("Project initialization crossed an authoring lock.");
    this.pinStickyTabs();

    // Always land on the Content Browser when opening a project so users
    // don't get dropped into an empty black viewport tab.
    this.state.activeDocumentId = CONTENT_BROWSER_ID;
  }

  async openDocument(
    projectService: ProjectService,
    ref: DocumentRef,
    layout: Record<string, unknown> | null = null,
    /** Activate the tab; a function is asked when the document commits, after its load. */
    setActive: boolean | (() => boolean) = true,
    options?: DocumentLoadOptions,
  ): Promise<string> {
    const activate = () => typeof setActive === "function" ? setActive() : setActive;
    options?.signal?.throwIfAborted();
    if (options?.background && !isAssetDocumentKind(ref.kind)) {
      throw new Error("Content Browser, Source Control and Text Editor tabs cannot be background documents.");
    }
    if (options?.background && isSceneWorkspaceKind(ref.kind)) {
      throw new Error("Scene workspaces cannot be background documents.");
    }
    if (isTransientDocumentKind(ref.kind)) return this.openTransientDocument(ref, activate());
    if (isChromeDocumentKind(ref.kind)) {
      if (ref.kind === "content-browser") this.ensureContentBrowserTab();
      if (setActive && this.state.openDocuments.has(ref.kind)) {
        this.state.activeDocumentId = ref.kind;
      }
      return ref.kind;
    }
    // An extension's Classes and Enums are generated from its manifest: there is nothing to edit.
    const indexed = projectService.registry?.getByPath(ref.path);
    if (indexed && isExtensionGeneratedRootId(indexed.rootId)) {
      throw new Error(`${indexed.header.name} is declared by an extension and has no graph to edit.`);
    }

    const id = documentId(ref);
    const owner = this.state;
    const existing = this.state.openDocuments.get(id);
    if (existing && existing.content !== null) {
      options?.beforeCommit?.(ref);
      options?.signal?.throwIfAborted();
      if (!options?.background) this.promoteDocument(existing);
      if (!options?.background && activate()) {
        this.state.activeDocumentId = id;
      }
      if (ref.kind === "scene") {
        this.closeOtherSceneDocuments(id);
      }
      this.pinStickyTabs();
      return id;
    }

    // The current world document is the session baseline. New asset tabs are
    // navigation, but a late Scene read must never replace that protected source.
    const authoringLock = this.authoringLock;
    if (ref.kind === "scene") this.assertAuthoringWritable();

    const controller = new AbortController();
    const pending = this.pendingLoads.get(id) ?? new Set<AbortController>();
    pending.add(controller);
    this.pendingLoads.set(id, pending);
    const abort = () => controller.abort();
    options?.signal?.addEventListener("abort", abort, { once: true });
    let scope: AssetLoadScope | undefined;
    let scopeCommitted = false;
    try {
      scope = projectService.createAssetLoadScope?.(`Asset Editor: ${id}`);
      if (options?.beforeLoad) await options.beforeLoad(ref);
      controller.signal.throwIfAborted();
      const loaded = await projectService.loadDocument(ref.kind, ref.path, { scope, signal: controller.signal, forTab: true });
      controller.signal.throwIfAborted();
      if (this.state !== owner) {
        throw new DOMException("The document's project was closed", "AbortError");
      }
      const content = editorTabContentForKind(
        ref.kind,
        loaded,
      ) as DocumentContent;
      const fullRef = createDocumentRef(ref.kind, ref.path, content, projectService.registry?.getByPath(ref.path)?.header?.name);

      const entry: OpenDocument = {
        id,
        ref: fullRef,
        content,
        layout: existing?.layout ?? layout,
        dirty: false,
        ...(options?.background ? { background: true } : {}),
      };

      if (ref.kind === "scene") {
        this.assertAuthoringWritable();
        if (this.authoringLock !== authoringLock) throw new Error("Scene loading crossed an authoring lock; retry after stopping the session.");
      }
      options?.beforeCommit?.(ref);
      controller.signal.throwIfAborted();
      if (this.state !== owner) {
        throw new DOMException("The document's project was closed", "AbortError");
      }
      // Another opener may have committed and been edited while this read was
      // pending. Keep that tab's identity, layout, content, and dirty revision.
      const current = this.state.openDocuments.get(id);
      const alreadyOpened = current !== undefined && current.content !== null;
      if (!alreadyOpened) {
        this.state.openDocuments.set(id, entry);
        this.savedContent.set(entry, content);
        if (!this.state.tabOrder.includes(id)) this.state.tabOrder.push(id);
        if (scope) this.assetScopes.set(id, scope);
        scopeCommitted = true;
        this.advanceKinds([fullRef.kind]);
      } else if (!options?.background) {
        // A foreground read can race with a sheet loading this same record.
        // Promote the canonical object, retaining any edits made during I/O.
        this.promoteDocument(this.state.openDocuments.get(id)!);
      }
      if (ref.kind === "scene") {
        this.closeOtherSceneDocuments(id);
      }
      this.pinStickyTabs();
      if (!options?.background && activate()) {
        this.state.activeDocumentId = id;
      }
      if (!alreadyOpened) this.emitIdentity({ type: "opened", id });
      return id;
    } finally {
      if (!scopeCommitted) scope?.dispose();
      options?.signal?.removeEventListener("abort", abort);
      pending.delete(controller);
      if (!pending.size && this.pendingLoads.get(id) === pending) this.pendingLoads.delete(id);
    }
  }

  private closeOtherSceneDocuments(keepId: string): void {
    const toClose: string[] = [];
    for (const [docId, doc] of this.state.openDocuments) {
      if (doc.ref.kind === "scene" && docId !== keepId) {
        toClose.push(docId);
      }
    }
    for (const docId of toClose) {
      this.closeDocument(docId);
    }
  }

  /**
   * Opens (or activates) a transient tab: no asset, no content, never dirty,
   * saved, persisted or restored. Synchronous; the tab's body reads its session
   * from `text-editor-sessions` or `documentation-sessions`. An open tab takes
   * the ref's label (a Documentation tab names the page it shows).
   */
  openTransientDocument(ref: DocumentRef, setActive = true): string {
    if (!isTransientDocumentKind(ref.kind)) throw new Error(`${ref.kind} is not a transient document kind.`);
    const id = documentId(ref);
    const open = this.state.openDocuments.get(id);
    if (!open) {
      this.state.openDocuments.set(id, { id, ref, content: null, layout: null, dirty: false });
      this.state.tabOrder.push(id);
    } else if (open.ref.label !== ref.label) {
      this.state.openDocuments.set(id, { ...open, ref: { ...open.ref, label: ref.label } });
    }
    if (setActive) this.state.activeDocumentId = id;
    this.pinStickyTabs();
    this.advanceKinds([ref.kind]);
    return id;
  }

  closeDocument(id: string): void {
    if (isChromeDocumentId(id)) {
      return;
    }
    this.assertDocumentCanClose(id);

    this.abortPendingLoad(id);
    this.assetScopes.get(id)?.dispose();
    this.assetScopes.delete(id);

    const closed = this.state.openDocuments.get(id);
    this.state.openDocuments.delete(id);
    this.state.tabOrder = this.state.tabOrder.filter((tabId) => tabId !== id);
    delete this.state.panelPlacements[id];
    const transient = closed !== undefined && isTransientDocumentKind(closed.ref.kind);
    const returnTo = transient ? transientReturnDocumentId(closed.ref) : null;
    if (closed?.ref.kind === "text-editor") removeTextEditorSession(closed.ref.path);
    if (closed?.ref.kind === "documentation") removeDocumentationSession(closed.ref.path);
    if (this.state.activeDocumentId === id) {
      // A closed Text Editor tab returns to the document its field belongs to; a Documentation tab to the tab it
      // opened from.
      const source = returnTo ? this.state.openDocuments.get(returnTo) : undefined;
      this.state.activeDocumentId = source && !source.background && (source.content !== null || !isAssetDocumentKind(source.ref.kind))
        ? source.id
        : this.state.tabOrder.find((tabId) => !this.state.openDocuments.get(tabId)?.background) ?? CONTENT_BROWSER_ID;
    }
    this.pinStickyTabs();
    if (closed) this.advanceKinds([closed.ref.kind]);
  }

  /** A read still pending for `id` commits no tab: the document closed, or its file is moved or deleted. */
  abortPendingLoad(id: string): void {
    for (const controller of this.pendingLoads.get(id) ?? []) controller.abort();
    this.pendingLoads.delete(id);
  }

  /**
   * Close every open asset tab whose file path is in `paths`.
   * Content Browser stays open. Returns the closed document ids.
   */
  closeDocumentsForPaths(paths: Iterable<string>): string[] {
    this.assertAuthoringWritable();
    const pathSet = paths instanceof Set ? paths : new Set(paths);
    const ids: string[] = [];
    for (const doc of this.state.openDocuments.values()) {
      if (!isAssetDocumentKind(doc.ref.kind)) continue;
      if (pathSet.has(doc.ref.path)) ids.push(doc.id);
    }
    for (const id of ids) this.closeDocument(id);
    return ids;
  }

  /**
   * Retarget an open tab after a registry move/rename. Guids stay stable; only
   * path-based document ids and layout keys change. `repathed` is emitted even
   * when the document is not open, so session state kept for closed tabs
   * follows the asset too. Returns the ids, or null when the path is unchanged.
   */
  repathDocument(
    kind: AssetDocumentKind,
    oldPath: string,
    newPath: string,
  ): { oldId: string; newId: string } | null {
    if (oldPath === newPath) return null;
    this.assertAuthoringWritable();
    const oldId = documentId({ kind, path: oldPath });
    const newId = documentId({ kind, path: newPath });
    this.abortPendingLoad(oldId);
    this.retargetOpenDocument(kind, oldId, newId, newPath);
    this.retargetTextEditorTabs(oldId, newId, newPath);
    this.emitIdentity({ type: "repathed", oldId, newId });
    return { oldId, newId };
  }

  /** Text Editor tabs on a moved document keep editing it: their sessions and tab ids follow the path. */
  private retargetTextEditorTabs(oldSourceId: string, newSourceId: string, newPath: string): void {
    const moved = repathTextEditorSessions(oldSourceId, newSourceId, newPath);
    if (moved.length === 0) return;
    for (const { oldId: oldSession, newId: newSession } of moved) {
      const oldId = documentId({ kind: "text-editor", path: oldSession });
      const doc = this.state.openDocuments.get(oldId);
      if (!doc) continue;
      const newId = documentId({ kind: "text-editor", path: newSession });
      this.state.openDocuments.delete(oldId);
      // Named after the field and its document, as when it opened.
      const title = getTextEditorSession(newSession)?.title;
      const source = this.state.openDocuments.get(newSourceId)?.ref.label;
      const label = title && source ? `${title}: ${source}` : doc.ref.label;
      this.state.openDocuments.set(newId, { ...doc, id: newId, ref: { ...doc.ref, path: newSession, label } });
      this.state.tabOrder = this.state.tabOrder.map((id) => id === oldId ? newId : id);
      if (this.state.activeDocumentId === oldId) this.state.activeDocumentId = newId;
      const placements = this.state.panelPlacements[oldId];
      if (placements) {
        this.state.panelPlacements[newId] = placements;
        delete this.state.panelPlacements[oldId];
      }
    }
    this.advanceKinds(["text-editor"]);
  }

  private retargetOpenDocument(
    kind: AssetDocumentKind,
    oldId: string,
    newId: string,
    newPath: string,
  ): void {
    const doc = this.state.openDocuments.get(oldId);
    if (!doc) return;
    const scope = this.assetScopes.get(oldId);
    if (scope) {
      this.assetScopes.delete(oldId);
      this.assetScopes.set(newId, scope);
    }
    this.state.openDocuments.delete(oldId);
    const next: OpenDocument = {
      ...doc,
      id: newId,
      // A move keeps the asset's display name; a rename retitles the tab (`applyAssetRename`).
      ref: createDocumentRef(kind, newPath, doc.content ?? undefined, doc.ref.label),
    };
    this.state.openDocuments.set(newId, next);
    const saved = this.savedContent.get(doc);
    if (saved !== undefined) this.savedContent.set(next, saved);
    const origin = this.origins.get(doc);
    if (origin) this.origins.set(next, origin);
    this.state.tabOrder = this.state.tabOrder.map((id) =>
      id === oldId ? newId : id,
    );
    this.pinStickyTabs();
    if (this.state.activeDocumentId === oldId) {
      this.state.activeDocumentId = newId;
    }
    const placements = this.state.panelPlacements[oldId];
    if (placements) {
      this.state.panelPlacements[newId] = placements;
      delete this.state.panelPlacements[oldId];
    }
    this.advanceKinds([kind]);
  }

  setActiveDocument(id: string): void {
    const doc = this.state.openDocuments.get(id);
    if (doc) {
      if (isAssetDocumentKind(doc.ref.kind) && doc.content === null) {
        throw new Error("Open the restored document asynchronously before activating it");
      }
      this.promoteDocument(doc);
      this.state.activeDocumentId = id;
    }
  }

  private promoteDocument(doc: OpenDocument): void {
    if (!doc.background) return;
    delete doc.background;
    this.advanceKinds([doc.ref.kind]);
    this.noteTabChange();
  }

  reorderClosableTabs(fromClosableIndex: number, toClosableIndex: number): void {
    const scrollable = this.getScrollableDocumentsOrdered();
    const fromDoc = scrollable[fromClosableIndex];
    const toDoc = scrollable[toClosableIndex];
    if (!fromDoc || !toDoc) return;
    this.reorderTabs(
      this.state.tabOrder.indexOf(fromDoc.id),
      this.state.tabOrder.indexOf(toDoc.id),
    );
  }

  reorderTabs(fromIndex: number, toIndex: number): void {
    const fromId = this.state.tabOrder[fromIndex];
    const toId = this.state.tabOrder[toIndex];
    if (
      fromId === undefined ||
      toId === undefined ||
      fromIndex === toIndex ||
      this.isPinnedChromeTabId(fromId) ||
      this.isPinnedChromeTabId(toId) ||
      this.state.openDocuments.get(fromId)?.background ||
      this.state.openDocuments.get(toId)?.background
    ) {
      return;
    }

    const next = [...this.state.tabOrder];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    this.state.tabOrder = next;
    this.pinStickyTabs();
    // Readers of the moved document's kind see its documents in a new order.
    const movedKind = this.state.openDocuments.get(moved)?.ref.kind;
    if (movedKind) this.advanceKinds([movedKind]);
  }

  /** `removed`: the rows its instances now lack, when `scene` was synced with their templates (`syncOpenSceneInstances`). */
  updateScene(id: string, scene: SerializedScene, removed?: readonly SerializedActor[]): void {
    this.assertAuthoringWritable();
    const doc = this.state.openDocuments.get(id);
    if (!doc || !isSceneWorkspaceKind(doc.ref.kind)) return;
    doc.content = scene;
    if (removed) setRemovedInstanceRows(doc, removed, doc.removedInstanceRows?.saved ?? NO_ROWS);
    this.advanceKinds([doc.ref.kind]);
    this.updateDirty(doc);
    doc.ref = createDocumentRef(doc.ref.kind, doc.ref.path, scene, doc.ref.label);
  }

  /**
   * Bring an open Scene's or Scene Layer's Class and Prefab instances up to
   * their templates (`sync`). Not an edit: the copies follow their Class, so
   * the saved content is brought up to them too and the dirty state stays as
   * it was. A Save writes them with the Scene's next edit; until then the file
   * keeps older copies, which every open, Play and export refresh the same way.
   * Only the rows of a removed component that return after a save left them out
   * are unsaved. A dirty document's caller journals the refresh; a clean one,
   * and one an Undo leaves clean later, is marked for a checkpoint instead.
   * Returns whether the content changed.
   */
  refreshSceneInstances(id: string, sync: (scene: SerializedScene, removed: readonly SerializedActor[]) => OpenInstanceSync): boolean {
    const doc = this.state.openDocuments.get(id);
    if (!doc || !isSceneWorkspaceKind(doc.ref.kind) || !doc.content) return false;
    const scene = doc.content as SerializedScene;
    const removed = doc.removedInstanceRows ?? { content: NO_ROWS, saved: NO_ROWS };
    const next = sync(scene, removed.content);
    const saved = this.savedContent.get(doc) as SerializedScene | undefined;
    const nextSaved = saved === undefined || (saved === scene && removed.saved === removed.content) ? next : sync(saved, removed.saved);
    if (saved !== undefined) this.savedContent.set(doc, nextSaved.scene);
    if (nextSaved.scene !== saved) doc.refreshPastFile ??= "recorded";
    setRemovedInstanceRows(doc, next.removed, nextSaved.removed);
    if (next.scene === scene) return false;
    doc.content = next.scene;
    if (!doc.dirty) this.updateDirty(doc);
    doc.ref = createDocumentRef(doc.ref.kind, doc.ref.path, next.scene, doc.ref.label);
    this.advanceKinds([doc.ref.kind]);
    return true;
  }

  /**
   * Whether the next journal records of a document need a checkpoint of the
   * content they were made on, because it was clean with instances its file
   * lacks. An edit that leaves it clean needs none. Asking clears the mark, so
   * there is one checkpoint however often they were refreshed.
   */
  takeUnrecordedRefresh(id: string): boolean {
    const doc = this.state.openDocuments.get(id);
    if (!doc?.dirty || doc.refreshPastFile !== "unrecorded") return false;
    doc.refreshPastFile = "recorded";
    return true;
  }

  updateGraph(id: string, graph: SerializedGraph): void {
    this.assertAuthoringWritable();
    const doc = this.state.openDocuments.get(id);
    if (!doc || doc.ref.kind !== "graph") return;
    doc.content = graph;
    this.advanceKinds([doc.ref.kind]);
    this.updateDirty(doc);
  }

  updateAssetDocument(id: string, content: Record<string, unknown>): void {
    this.assertAuthoringWritable();
    const doc = this.state.openDocuments.get(id);
    if (
      !doc ||
      !isAssetDocumentKind(doc.ref.kind) ||
      isSceneWorkspaceKind(doc.ref.kind) ||
      doc.ref.kind === "graph"
    ) {
      return;
    }
    doc.content = content;
    this.advanceKinds([doc.ref.kind]);
    this.updateDirty(doc);
    // Only a plugin's Display Name, which Save writes as its header name, retitles the tab; a payload `name` never does.
    if (doc.ref.kind === "plugin-settings") doc.ref = createDocumentRef(doc.ref.kind, doc.ref.path, content);
  }

  setLayout(id: string, layout: Record<string, unknown> | null): void {
    const doc = this.state.openDocuments.get(id);
    // Tab switches and saves capture every docked layout again; an unchanged
    // capture changes nothing a reader sees.
    if (!doc || sameLayout(doc.layout, layout)) return;
    doc.layout = layout;
    this.advanceKinds([doc.ref.kind]);
  }

  setPanelPlacement(
    documentId: string,
    panelId: string,
    placement: PanelPlacement,
  ): void {
    const current = this.state.panelPlacements[documentId] ?? {};
    this.state.panelPlacements[documentId] = {
      ...current,
      [panelId]: placement,
    };
  }

  /** Forgets a document's remembered placements whose keys start with `prefix` (a Scene mode's `design:`), or all. */
  clearPanelPlacements(documentId: string, prefix = ""): void {
    const current = this.state.panelPlacements[documentId];
    if (!current) return;
    const kept = Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(prefix)));
    if (Object.keys(kept).length > 0) this.state.panelPlacements[documentId] = kept;
    else delete this.state.panelPlacements[documentId];
  }

  getPanelPlacements(
    documentId: string,
  ): Record<string, PanelPlacement> {
    return this.state.panelPlacements[documentId] ?? {};
  }

  /** Clear only revisions whose content was actually written by this save. */
  markAllClean(saved: readonly OpenDocument[]): void {
    const changed: DocumentKind[] = [];
    for (const snapshot of saved) {
      const doc = this.state.openDocuments.get(snapshot.id);
      if (doc && isAssetDocumentKind(doc.ref.kind) && doc.ref.path === snapshot.ref.path) {
        if (snapshot.content) {
          this.savedContent.set(doc, snapshot.content);
          const origin = this.origins.get(doc);
          if (origin) origin.saves += 1;
        }
        if (doc.removedInstanceRows) setRemovedInstanceRows(doc, doc.removedInstanceRows.content, NO_ROWS);
        delete doc.refreshPastFile;
        const dirty = !sameDocumentContent(snapshot.content, doc.content);
        if (doc.dirty !== dirty) changed.push(doc.ref.kind);
        doc.dirty = dirty;
      }
    }
    this.advanceKinds(changed);
  }

  /** The reading of its file that the tab's content goes back to: the same object until the file is read into the tab again. */
  tabOrigin(id: string): TabOrigin | undefined {
    const doc = this.state.openDocuments.get(id);
    if (!doc?.content) return undefined;
    let origin = this.origins.get(doc);
    if (!origin) this.origins.set(doc, origin = { saves: 0 });
    return origin;
  }

  /** What the document's file holds, as last read or written: what its tab returns to when its edits are discarded. */
  getSavedContent(id: string): DocumentContent | undefined {
    const doc = this.state.openDocuments.get(id);
    return doc && this.savedContent.get(doc);
  }

  /** Whether `content`, just read from the tab's file, is what the tab last read or wrote there. */
  isSavedContent(id: string, content: DocumentContent): boolean {
    const doc = this.state.openDocuments.get(id);
    const saved = doc && this.savedContent.get(doc);
    return saved !== undefined && sameDocumentContent(saved, content);
  }

  replaceLoadedContent(id: string, content: DocumentContent): void {
    this.assertAuthoringWritable();
    const doc = this.state.openDocuments.get(id);
    if (!doc || !isAssetDocumentKind(doc.ref.kind)) return;
    doc.content = content;
    this.savedContent.set(doc, content);
    this.origins.delete(doc);
    delete doc.removedInstanceRows;
    delete doc.refreshPastFile;
    doc.dirty = false;
    this.advanceKinds([doc.ref.kind]);
  }

  /**
   * Follow a rewrite of the document's file outside Save All (a repaired or
   * replaced reference): `rewrite`, what it changed in the file, applies to the
   * saved content and to the tab's, unsaved edits included, so dirty still
   * means the tab differs from its file. `written` false: the file kept its
   * content (a lock, a failed write), so the change is unsaved. Returns
   * whether the tab's content changed. `side` is the content `rewrite` is given:
   * the tab's or its file's.
   */
  applyFileRewrite(id: string, rewrite: (content: DocumentContent, side: "tab" | "file") => DocumentContent, written = true): boolean {
    return this.followRewrite(id, rewrite, written, () => this.assertAuthoringWritable());
  }

  /**
   * As `applyFileRewrite`, for a part of the file the editor itself just added or removed (an MSDF atlas imported into a
   * Font, the bones a rig adds to its Skeleton). It is no edit, so the tab takes it while documents are read-only too:
   * left out, it would be undone by the tab's next save.
   */
  followFileWrite(id: string, rewrite: (content: DocumentContent) => DocumentContent): boolean {
    return this.followRewrite(id, rewrite, true, () => {});
  }

  /** `admit` runs once the rewrite is known to change something, before it does; throwing refuses it. */
  private followRewrite(id: string, rewrite: (content: DocumentContent, side: "tab" | "file") => DocumentContent, written: boolean, admit: () => void): boolean {
    const doc = this.state.openDocuments.get(id);
    if (!doc?.content || !isAssetDocumentKind(doc.ref.kind)) return false;
    const before = doc.content;
    const saved = this.savedContent.get(doc);
    if (doc.removedInstanceRows) {
      // Rows that may return follow it as the instances they left do.
      const follow = (rows: readonly SerializedActor[], side: "tab" | "file") =>
        rows.length > 0 ? (rewrite({ ...before, actors: [...rows] }, side) as SerializedScene).actors : rows;
      const { content, saved: savedRows } = doc.removedInstanceRows;
      doc.removedInstanceRows = { content: follow(content, "tab"), saved: written ? follow(savedRows, "file") : savedRows };
    }
    const next = rewrite(before, "tab");
    const nextSaved = !written || saved === undefined ? saved : saved === before ? next : rewrite(saved, "file");
    if (next === before && nextSaved === saved) return false;
    admit();
    doc.content = next;
    if (nextSaved !== undefined) this.savedContent.set(doc, nextSaved);
    this.advanceKinds([doc.ref.kind]);
    this.updateDirty(doc);
    return next !== before;
  }

  /**
   * Follow a registry rename: the tab takes the asset's new display name, and a
   * payload that carries a `name` (written back on save) takes it too, as the
   * registry stamped the file. Returns whether the payload took it: its Undo
   * history holds the old one.
   */
  applyAssetRename(id: string, name: string): boolean {
    const doc = this.state.openDocuments.get(id);
    if (!doc || !isAssetDocumentKind(doc.ref.kind)) return false;
    if (doc.ref.kind !== "plugin-settings" && doc.ref.label !== name) {
      doc.ref = { ...doc.ref, label: name };
      this.advanceKinds([doc.ref.kind]);
    }
    // An extension asset's payload holds its fields' values: a field named `name` is the user's, not the asset's name.
    if (isSceneWorkspaceKind(doc.ref.kind) || isExtensionDocumentKind(doc.ref.kind)) return false;
    return this.applyFileRewrite(id, (content) => {
      const current = (content as { name?: unknown }).name;
      return typeof current !== "string" || current === name ? content : { ...content, name } as DocumentContent;
    });
  }

  /** Whether `layout.json` keeps a tab: background and transient (Text Editor) documents are left out. */
  private isPersistedTab(id: string): boolean {
    return !isTransientDocumentId(id) && !this.state.openDocuments.get(id)?.background;
  }

  /** The open tabs `layout.json` keeps, in order. */
  private persistedTabs(): string[] {
    return this.state.tabOrder.filter((id) => this.isPersistedTab(id));
  }

  buildLayouts(): ProjectLayouts {
    const persisted = (id: string) => this.isPersistedTab(id);
    const documents: Record<string, Record<string, unknown>> = {};
    for (const [id, doc] of this.state.openDocuments) {
      if (doc.layout && persisted(id)) {
        documents[id] = doc.layout;
      }
    }
    const panelPlacements = Object.fromEntries(
      Object.entries(this.state.panelPlacements).filter(
        ([id, placements]) => persisted(id) && Object.keys(placements).length > 0,
      ),
    );
    const tabOrder = this.persistedTabs();
    let activeDocumentId = this.state.activeDocumentId;
    if (activeDocumentId && isTransientDocumentId(activeDocumentId)) {
      // An active Text Editor tab saves its field's document as active instead, a Documentation tab the tab it
      // opened from.
      const ref = this.state.openDocuments.get(activeDocumentId)?.ref;
      const source = ref ? transientReturnDocumentId(ref) : null;
      activeDocumentId = source && tabOrder.includes(source) ? source : CONTENT_BROWSER_ID;
    }
    const editorCameras = this.editorCameras.toLayout();
    return {
      documents,
      tabOrder,
      activeDocumentId,
      showPluginContent: this.state.showPluginContent,
      ...(Object.keys(panelPlacements).length > 0 ? { panelPlacements } : {}),
      ...(editorCameras ? { editorCameras } : {}),
    };
  }

  setShowPluginContent(show: boolean): void {
    this.state.showPluginContent = show;
  }

  getDirtyDocuments(): OpenDocument[] {
    return [...this.state.openDocuments.values()].filter(
      (doc) => doc.dirty && isAssetDocumentKind(doc.ref.kind),
    );
  }
}
