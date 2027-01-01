/**
 * Shared `vi.mock` module for `context/document-context`. Load it inside the
 * factory so mock hoisting cannot reorder it:
 *
 *   vi.mock("../context/document-context", async () =>
 *     (await import("../testing/document-context-mock")).documentContextMock(
 *       () => ({ openDocuments: harness.documents }),
 *     ),
 *   );
 *
 * `useValue` runs inside every mocked hook call (it may call hooks) and returns
 * the fields the test controls. A component can call several document hooks,
 * so keep state the test changes in `sharedMockState`, not `useState`. The returned object is used as-is: getters and
 * later mutations stay live, and returning the same object keeps the value's
 * identity. Fields it does not define read inert defaults: no project, no
 * open documents, actions that do nothing, and loaders that find nothing.
 * Defaults that would have to invent project content reject instead.
 *
 * Besides the document context's fields, the value holds the open-document
 * state the real subscription hooks read from DocumentService:
 * `openDocuments` (tab order, also what `getOpenDocuments()` returns),
 * `tabOrder` and `documentRevisions`. Unless the test supplies them,
 * `documentRevisions` (every kind) advance whenever the value's
 * `openDocuments` array is replaced, so memos keyed on revisions follow the
 * test's documents as they would follow edits in the real provider.
 *
 * `useDocumentActions()` returns that same value (it carries every action) and
 * `useAppRoute()` its `route`. The slice hooks (`useRegistryState`,
 * `useProjectState`, `useSaveState`, …) return objects with the value's own
 * field names, so they return the same value, as does any `use…` hook added
 * later without an entry here. Hooks returning one field or one document
 * (`useActiveDocumentId`, `useOpenDocument`, …) read it from the value; add an
 * entry for any new such hook.
 */
import { useSyncExternalStore, type ReactNode } from "react";
import { ASSET_DOCUMENT_KINDS, type DocumentKind } from "@haptic/core";
import { createThumbnailVersionStore } from "@haptic/editor-kit";
import type { DocumentContextValue } from "../context/document-context-types";
import { documentKindsRevision, type DocumentRevisions, type OpenDocument } from "../services/document-service";
import type { ExtensionSnapshot } from "../services/editor-extension-service";
import { SourceControlService } from "../services/source-control-service";
import { SourceControlSyncService } from "../services/source-control-sync";
import { documentSceneMode } from "../shell/scene-document-layout";

type DocumentContextModule = typeof import("../context/document-context");
/** What every mocked hook reads: the context's fields plus the open-document state behind the subscription hooks. */
export type DocumentsValue = DocumentContextValue & {
  /** Open documents in tab order. */
  openDocuments: OpenDocument[];
  tabOrder: string[];
  documentRevisions: DocumentRevisions;
};
/** Fields a test supplies; anything else falls back to the inert default. */
export type DocumentsOverrides = { readonly [K in keyof DocumentsValue]?: unknown };

function unavailable(name: string): () => Promise<never> {
  return async () => {
    throw new Error(`${name} is not mocked in this test.`);
  };
}

const noop = () => {};
const resolved = async () => {};
const unsubscribe = () => noop;

function inertExtensionService(): DocumentsValue["extensionService"] {
  const snapshot: ExtensionSnapshot = { entries: [], commands: [], assetTypes: [], graphTypes: [], uiRevision: 0, diagnostics: [], trusted: false, untrusted: [], untrustedNodes: [], trustRefusals: 0 };
  const service: { [K in keyof DocumentsValue["extensionService"]]: DocumentsValue["extensionService"][K] } = {
    subscribe: unsubscribe,
    getSnapshot: () => snapshot,
    setEngineStorage: noop,
    setAssetWriteGuard: noop,
    setPaletteStore: noop,
    projectTrustKey: () => null,
    noteCreatedProject: noop,
    createdHere: () => false,
    forgetCreatedProject: noop,
    assertTrustGatedNodesAllowed: noop,
    setTrustSource: noop,
    revokeTrust: noop,
    clearRevocation: noop,
    refresh: resolved,
    close: resolved,
    create: unavailable("extensionService.create"),
    readFiles: unavailable("extensionService.readFiles"),
    save: resolved,
    remove: resolved,
    export: unavailable("extensionService.export"),
    import: unavailable("extensionService.import"),
    getOverrides: () => ({}),
    gameLibraries: async () => [],
    getGameplayExtensions: () => [],
    offExtensionWith: () => null,
    setSettingValues: noop,
    run: async () => undefined,
    propertyEditor: () => undefined,
    nodeBody: () => undefined,
  };
  // The class's private fields are not part of the public contract.
  return service as unknown as DocumentsValue["extensionService"];
}

const KINDS: readonly DocumentKind[] = ["content-browser", "source-control", "text-editor", "documentation", ...ASSET_DOCUMENT_KINDS];

/** One revision per `openDocuments` array: replacing the array advances every kind. */
function revisionsFollowingDocuments(): (documents: unknown) => DocumentRevisions {
  const byDocuments = new WeakMap<object, DocumentRevisions>();
  const none = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as DocumentRevisions;
  let sequence = 0;
  return (documents) => {
    if (typeof documents !== "object" || documents === null) return none;
    let revisions = byDocuments.get(documents);
    if (!revisions) {
      sequence += 1;
      revisions = Object.fromEntries(KINDS.map((kind) => [kind, sequence])) as DocumentRevisions;
      byDocuments.set(documents, revisions);
    }
    return revisions;
  };
}

const NO_ENCODING_TEXTURES: ReadonlySet<string> = new Set();

// useSyncExternalStore requires a stable snapshot.
const UNLOCKED_AUTHORING = Object.freeze({ readOnly: false, reason: null, revision: 0 } as const);

function inertDocuments(current: () => DocumentsValue | undefined): DocumentsValue {
  const revisionsFor = revisionsFollowingDocuments();
  return {
    lockAuthoring: unsubscribe,
    beginSimulationDocument: () => { throw new Error("No Simulation document in this fixture"); },
    getAuthoringLock: () => UNLOCKED_AUTHORING,
    getSaveRefusal: () => null,
    subscribeAuthoringLock: unsubscribe,
    lockAuthoringWrites: () => ({ ready: Promise.resolve(true), release: noop }),
    registerBeforeTransition: () => noop,
    withSceneWrite: async work => work({
      writeSceneNavmeshChunk: (...args) => current()?.writeSceneNavmeshChunk(...args) ?? Promise.resolve(),
      writeSceneAudioReverbChunk: (...args) => current()?.writeSceneAudioReverbChunk(...args) ?? Promise.resolve(),
    }),
    route: "home",
    projectDocument: null,
    projectName: null,
    assetRegistry: null,
    createAssetLoadScope: () => { throw new Error("createAssetLoadScope is not mocked in this test."); },
    getAssetLoadState: () => "unloaded",
    onAssetFailuresForgotten: () => () => {},
    extensionService: inertExtensionService(),
    projectGuid: null,
    registryEpoch: 0,
    encodingTextures: NO_ENCODING_TEXTURES,
    refreshAssetRegistry: resolved,
    noteAssetsCreated: noop,
    pluginDescriptors: [],
    pluginDiagnostics: [],
    showPluginContent: false,
    setShowPluginContent: noop,
    applyPluginOverrides: resolved,
    createProjectPlugin: unavailable("createProjectPlugin"),
    deleteProjectPlugin: resolved,
    exportPlugin: unavailable("exportPlugin"),
    importPlugin: unavailable("importPlugin"),
    reloadEnginePlugins: unavailable("reloadEnginePlugins"),
    repathDocument: noop,
    repathProjectFolder: noop,
    renameAsset: unavailable("renameAsset"),
    subscribeDocumentIdentity: unsubscribe,
    rememberedEditorCamera: () => null,
    rememberEditorCamera: noop,
    registerEditorCameraSource: () => noop,
    noteEditorCameraMoved: noop,
    subscribeLayoutActivity: unsubscribe,
    writeLayout: async () => true,
    readProjectDerivedText: async () => null,
    writeProjectDerivedText: async () => {},
    retryFailedTextureEncoding: async () => 0,
    reclaimUnusedProjectStorage: async () => ({ status: "reclaimed", files: 0, bytes: 0, stopped: false }),
    prepareAreaEmission: resolved,
    reconvertHdrEnvironment: async () => true,
    collectEditorAreaEmissions: async () => new Map(),
    retryTextureEncoding: async () => false,
    textureAlignmentStale: async () => false,
    textureUsageBlockedReason: () => null,
    onSessionDiagnostic: unsubscribe,
    openDocuments: [],
    // Live like the provider's: reads the latest value's open documents.
    getOpenDocuments: () => current()?.openDocuments ?? [],
    get documentRevisions() {
      return revisionsFor(current()?.openDocuments);
    },
    tabOrder: [],
    activeDocumentId: null,
    listedProjects: [],
    needsReconnect: false,
    recoveryAvailable: false,
    recoveryDocuments: [],
    recoveryNotice: null,
    journalPaused: false,
    dirtyDocuments: [],
    unsavedAssets: [],
    projectDirty: false,
    autoSaveStatus: null,
    saveFailed: null,
    templates: [],
    homepageReady: false,
    refreshTemplates: resolved,
    openProject: resolved,
    createEmptyProject: resolved,
    createFromTemplate: resolved,
    openListedProject: resolved,
    updateListedProject: resolved,
    removeListedProject: resolved,
    reconnectProject: resolved,
    setAutoSavePaused: noop,
    saveAll: async () => "saved",
    dismissSaveFailed: noop,
    discardUnsavedAssets: noop,
    discardDocumentChanges: async () => true,
    restoreCodeSource: async () => {},
    closeProject: async () => ({ outcome: "closed" }),
    releaseSessionsForProjectClose: async () => true,
    forceCloseProject: async () => true,
    exportProject: async () => new Uint8Array(),
    exportGameArtifact: unavailable("exportGameArtifact"),
    zipExportedGame: async () => new Uint8Array(),
    dismissRecovery: resolved,
    keepRecovery: noop,
    dismissRecoveryNotice: noop,
    openDocument: resolved,
    ensureAssetDocument: unavailable("ensureAssetDocument"),
    saveRecordedTrace: async () => null,
    openRecordedTrace: resolved,
    listRecentTraces: async () => [],
    openTraceDocument: resolved,
    pendingExclusiveScene: null,
    sceneDocumentLoading: false,
    confirmExclusiveSceneOpen: resolved,
    cancelExclusiveSceneOpen: noop,
    openTransientDocument: (ref) => `${ref.kind}:${ref.path}`,
    closeDocument: noop,
    documentCloseRefusal: () => null,
    closeDocumentsForPaths: noop,
    replaceClassReferencesBeforeDelete: resolved,
    deleteTypeMember: async () => ({ assets: 0, keptMapKeys: 0 }),
    repairAfterAssetDelete: resolved,
    setActiveDocument: noop,
    reorderTabs: noop,
    reorderClosableTabs: noop,
    applyGraphChange: async () => false,
    reparentClassDocument: async () => null,
    applySceneChange: async () => false,
    applyAssetDocumentChange: async () => false,
    readAssetChunk: async () => null,
    writeAudioClipChunk: resolved,
    removeAudioClipChunk: resolved,
    followReplacedFolder: resolved,
    onSceneLoadDismissed: () => noop,
    writeSceneNavmeshChunk: resolved,
    writeSceneAudioReverbChunk: resolved,
    stageSceneAudioReverb: noop,
    stagedSceneAudioReverb: () => null,
    updateProjectVersion: noop,
    updateProjectSettings: noop,
    sourceControl: new SourceControlService(),
    // Idle: no mode is Integrated until a test configures it.
    sourceControlSync: new SourceControlSyncService(),
    prefillSourceControlFromGit: unavailable("prefillSourceControlFromGit"),
    readSourceControlFolder: async () => ({ tier: null, hasGit: false }),
    withProjectWrites: (work) => work(),
    applyPulledChanges: async () => null,
    cloneProject: unavailable("cloneProject"),
    publishToNewRepository: unavailable("publishToNewRepository"),
    summarizeProjectForPublish: unavailable("summarizeProjectForPublish"),
    setSourceControlAdoption: unavailable("setSourceControlAdoption"),
    externalChangePrompt: null,
    confirmExternalChangeReloadProject: async () => null,
    confirmExternalChangeReloadDocs: async () => [],
    dismissExternalChange: noop,
    undoActiveDocument: noop,
    redoActiveDocument: noop,
    canUndoActiveDocument: false,
    canRedoActiveDocument: false,
    undoHistoryNotice: null,
    dismissUndoHistoryNotice: noop,
    publishNotice: null,
    dismissPublishNotice: noop,
    registerDockviewApi: noop,
    unregisterDockviewApi: noop,
    captureLayoutForId: noop,
    sceneMode: "design",
    setSceneMode: noop,
    activateDockPanel: noop,
    toggleDockWindow: noop,
    resetDockLayout: noop,
    isDockWindowOpen: () => false,
    getOpenDockWindowCount: () => 0,
    isLayoutFocused: false,
    toggleLayoutFocus: noop,
    loadAssetThumbnail: async () => null,
    writeAssetThumbnail: resolved,
    thumbnailVersions: createThumbnailVersionStore(),
    thumbnailsEnabled: false,
    compileGameScripts: async () => ({ bundles: [], diagnostics: [] }),
    checkPlayContent: async () => [],
    checkOpenGraphs: async () => [],
    subscribeGraphChecks: unsubscribe,
    compileEditorUtilityScripts: async () => ({ scripts: [], sources: [], failures: new Map() }),
    loadAssetDocument: async () => null,
    collectEditorSpritePayloads: async () => new Map(),
    collectEditorWaterContent: async () => new Map(),
    collectEditorRenderTargets: async () => ({ renderTargets: new Map(), renderTargetTextures: new Map() }),
    collectEditorTilemapContent: async () => ({ tilemaps: new Map(), tilesets: new Map() }),
    collectEditorTextureBytes: async () => new Map(),
    collectEditorTexturePixelSizes: () => new Map(),
    collectEditorFontFacetypeBytes: async () => new Map(),
    collectEditorFontMsdfPair: async () => new Map(),
    collectEditorFontFaceEntries: async () => [],
    collectEditorFontCssStacks: () => ({ fontDefaultGuid: null, fontCssStack: "sans-serif", fontCssStackByGuid: new Map(), fontPixelSize: 0, fontPixelSizeByGuid: new Map() }),
    collectEditorModelBytes: async () => new Map(),
    collectEditorModelPayloads: async () => new Map(),
    collectPlayInputAssets: async () => [],
    collectEditorAudio: unavailable("collectEditorAudio"),
    collectEditorMaterialLibrary: async () => ({ documents: new Map(), functions: new Map(), textureGuids: [] }),
    loadGraphDocument: async () => null,
    graphsNeedCompile: false,
    searchIndex: null,
  };
}

/** Reads the test's own fields first and the inert defaults for the rest. */
function withDefaults(overrides: object, defaults: DocumentsValue): DocumentsValue {
  return new Proxy(overrides, {
    get: (target, key, receiver) =>
      Reflect.has(target, key)
        ? Reflect.get(target, key, receiver)
        : Reflect.get(defaults, key),
    has: (target, key) => Reflect.has(target, key) || Reflect.has(defaults, key),
    ownKeys: (target) => [
      ...new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(defaults)]),
    ],
    getOwnPropertyDescriptor: (target, key) => {
      const own = Reflect.getOwnPropertyDescriptor(target, key);
      if (own || !Reflect.has(defaults, key)) return own;
      return { configurable: true, enumerable: true, writable: true, value: Reflect.get(defaults, key) };
    },
  }) as DocumentsValue;
}

/**
 * State a `useValue` callback reads and an action it returns updates. A
 * component may call several document hooks (`useDocumentActions`,
 * `useProjectState`, …) and each runs the callback, so `useState` there would
 * give each call its own copy; this store is shared by all of them. It starts
 * from `initial()` again once its last subscriber unmounts.
 */
export function sharedMockState<T>(initial: () => T): {
  use: () => [T, (update: (current: T) => T) => void];
} {
  let state: { value: T } | null = null;
  const listeners = new Set<() => void>();
  const get = () => (state ??= { value: initial() }).value;
  const set = (update: (current: T) => T) => {
    state = { value: update(get()) };
    for (const listener of [...listeners]) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) state = null;
    };
  };
  return { use: () => [useSyncExternalStore(subscribe, get), set] };
}

function isHookName(key: string | symbol): key is string {
  return typeof key === "string" && /^use[A-Z]/.test(key);
}

/** A complete `context/document-context` module for `vi.mock`. */
export function documentContextMock(
  useValue: () => DocumentsOverrides = () => ({}),
  options: { useDockWindowTick?: () => number } = {},
): DocumentContextModule {
  let current: DocumentsValue | undefined;
  let defaults: DocumentsValue | undefined;
  const values = new WeakMap<object, DocumentsValue>();
  const useMockValue = (): DocumentsValue => {
    const overrides = useValue();
    defaults ??= inertDocuments(() => current);
    let value = values.get(overrides);
    if (!value) {
      value = withDefaults(overrides, defaults);
      values.set(overrides, value);
    }
    current = value;
    return value;
  };
  const moduleExports = {
    DocumentProvider: ({ children }: { children: ReactNode }) => children,
    // The value carries every action, so it serves the actions hook.
    useDocumentActions: useMockValue,
    useAppRoute: () => useMockValue().route,
    useDockWindowTick: options.useDockWindowTick ?? (() => 0),
    // Slices use the value's field names, so the value serves them as-is.
    useProjectState: useMockValue,
    useRegistryState: useMockValue,
    useActiveDocumentState: useMockValue,
    useSaveState: useMockValue,
    useCompileState: useMockValue,
    useEditorShellState: useMockValue,
    useSourceControl: useMockValue,
    useIntegratedSync: () => useMockValue().sourceControlSync,
    useIntegratedSyncState: () => {
      const sync = useMockValue().sourceControlSync;
      return useSyncExternalStore(sync.subscribe, sync.getSnapshot);
    },
    // Single-value narrow hooks read their field of the same value.
    useActiveDocumentId: () => useMockValue().activeDocumentId,
    useTabOrder: () => useMockValue().tabOrder,
    useOpenDocumentTabs: () => useMockValue().openDocuments,
    useOpenDocumentValue: <T,>(id: string | null | undefined, select: (document: OpenDocument | undefined) => T): T => {
      const { openDocuments } = useMockValue();
      return select(id ? openDocuments.find((doc) => doc.id === id) : undefined);
    },
    useOpenDocument: (id: string | null | undefined) => {
      const { openDocuments } = useMockValue();
      return id ? openDocuments.find((doc) => doc.id === id) : undefined;
    },
    useDocumentDirty: (id: string | null | undefined) => {
      const { openDocuments } = useMockValue();
      return Boolean(id && openDocuments.find((doc) => doc.id === id)?.dirty);
    },
    useDocumentSceneMode: (
      id: string | null | undefined,
      select: (mode: ReturnType<typeof documentSceneMode>) => unknown = (mode) => mode,
    ) => {
      const { openDocuments } = useMockValue();
      const doc = id ? openDocuments.find((entry) => entry.id === id) : undefined;
      return select(doc ? documentSceneMode(doc.ref.kind, doc.layout) : undefined);
    },
    useDocumentKindsRevision: (kinds: readonly DocumentKind[]) =>
      documentKindsRevision(useMockValue().documentRevisions, kinds),
    useThumbnailVersions: () => useMockValue().thumbnailVersions,
  };
  return new Proxy(moduleExports, {
    has: (target, key) => Reflect.has(target, key) || isHookName(key),
    get: (target, key) => {
      if (Reflect.has(target, key)) return Reflect.get(target, key);
      return isHookName(key) ? useMockValue : undefined;
    },
  }) as DocumentContextModule;
}
