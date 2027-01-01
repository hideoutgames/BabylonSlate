import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { createDockview } from "dockview-react";
import { MultilineTextField, useThumbnailVersion } from "@haptic/editor-kit";
import {
  ASSET_DOCUMENT_KINDS,
  MAIN_SCENE_FILE,
  SOURCE_CONTROL_ID,
  PROJECT_FILE,
  createActor,
  createMeshComponent,
  documentId,
  isProjectOpenElsewhere,
  SourceRevisionChangedError,
  StorageNotFoundError,
  type DataDefinitionAsset,
  type DocumentKind,
  type DocumentRef,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import {
  DEFAULT_UNDO_BYTE_BUDGET,
  MemoryStorageAdapter,
  OpfsStorageAdapter,
  PROJECT_TAKEN_MESSAGE,
  takeProjectFromSilentHolder,
  createAppSettingsStore,
  createDerivedStorage,
} from "@haptic/vfs";
import { MANUAL_SOURCE_CONTROL, signedInHosts } from "../testing/source-control-hosts";
import { FakeLockProvider } from "@haptic/source-control";
import { createFakeWebLocks } from "@haptic/vfs/test-support/fake-web-locks";
import { createFakeBroadcastChannels } from "@haptic/vfs/test-support/fake-broadcast-channel";
import {
  AssetRegistry, AUDIO_REVERB_CHUNK_ID, appendJournalLines, createDefaultPluginSettings, createFontPayload, decodeAssetDocument, encodeAssetDocument,
  normalizeAudioPayload, readJournalLines, sealJournalForRecovery, writeProjectPlugin,
} from "@haptic/assets";
import { readHassetHeader } from "@haptic/assets/hasset";
import { SetActorTransformCommand, SetSceneNameCommand, commandToJournalPayload, journalCheckpointLine, replayJournalLines, resolveJournalLines, serializeJournalLine } from "@haptic/edit";
import { UndoHistoryNotice } from "../components/undo-history-notice";
import { createProjectAsset } from "../lib/create-project-asset";
import { subscribeModelThumbnailJobs } from "../lib/model-thumbnail-queue";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { JOURNAL_FLUSH_DELAY_MS } from "../lib/journal-buffer";
import { registerNavBakeSaveFlush } from "../lib/nav-bake-save";
import { EDITOR_UTILITY_EVENTS, EDITOR_UTILITY_LIFECYCLE_EVENT } from "../lib/editor-utility-scripts";
import { registerAudioReverbSaveFlush } from "../lib/audio-reverb-bake";
import { setEditorQuiet } from "../lib/editor-quiet";
import { receiveActiveAppSettingsUpdate } from "./app-settings-context";
import { subscribeEditorViewportFrameHold } from "../lib/editor-frame-hold";
import { onEncodeQueuePause } from "../services/encode-queue-pause";
import { DocumentService, type OpenDocument } from "../services/document-service";
import { ProjectService } from "../services/project-service";
import { BASIC_2D_CLASS_FILE } from "../services/project-scaffold";
import { classIdForGraphPath } from "../services/script-compiler";
import { SourceControlSyncService } from "../services/source-control-sync";
import {
  installMemoryOpfs,
  unmountDocumentProvider,
} from "../testing/real-document-provider";
import { useDocumentStateProbe, type DocumentStateProbe } from "../testing/document-state-probe";
import type { PulledReloadFailure, SaveAllOutcome } from "./document-context-types";
import type { ProjectFolderPresence } from "../lib/project-folder-presence";
import { useProjectFolderPresence } from "./project-folder-presence-context";
import {
  DocumentProvider,
  useActiveDocumentId,
  useAppRoute,
  useDocumentActions,
  useDocumentDirty,
  useDocumentKindsRevision,
  useEditorShellState,
  useOpenDocument,
  useOpenDocumentTabs,
  useRegistryState,
  useSaveState,
  useThumbnailVersions,
  type AppRoute,
  type DocumentActions,
  type EditorShellState,
} from "./document-context";

// Stand-ins shared by real-provider tests: see ../testing/real-document-provider.
const provider = vi.hoisted(() => () => import("../testing/real-document-provider"));
vi.mock("../lib/engine-plugins", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugins")>()),
  ensureEnginePluginStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-plugin-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-plugin-library")>()),
  ensureEnginePluginLibrary: (await provider()).emptyEngineLibrary,
}));
vi.mock("../lib/engine-extensions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extensions")>()),
  ensureEngineExtensionStorage: (await provider()).emptyEngineStorage,
}));
vi.mock("../lib/engine-extension-library", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/engine-extension-library")>()),
  ensureEngineExtensionLibrary: (await provider()).emptyEngineLibrary,
}));
// Desktop's project folder watch (`project:changed`): tests fire it as the watch does.
const folderWatch = vi.hoisted(() => new Set<() => void>());
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  getProjectFilesHost: () => ({
    openExternally: async () => {},
    subscribeExternalChanges: (listener: () => void) => {
      folderWatch.add(listener);
      return () => folderWatch.delete(listener);
    },
  }),
}));
vi.mock("@haptic/render/scene-load-readiness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render/scene-load-readiness")>()),
  waitForSceneLoadingPaint: async () => {},
}));

type Documents = DocumentStateProbe;

const CLASS_KINDS = ["graph"] as const;
const SCENE_KINDS = ["scene"] as const;
const EVERY_KIND: readonly DocumentKind[] = ["content-browser", ...ASSET_DOCUMENT_KINDS];

/** `useDocumentKindsRevision` for each kind set a test compares. */
type Revisions = { scene: number; graph: number; every: number };

const seen: {
  actions: DocumentActions | null;
  documents: Documents | null;
  route: AppRoute | null;
  /** What a Class-keyed memo (palettes, prefab ancestors) is keyed on. */
  classDocuments: OpenDocument[] | null;
  revisions: Revisions | null;
} = { actions: null, documents: null, route: null, classDocuments: null, revisions: null };

function Probe() {
  seen.actions = useDocumentActions();
  seen.documents = useDocumentStateProbe();
  seen.route = useAppRoute();
  seen.classDocuments = useOpenDocumentsOfKinds(CLASS_KINDS);
  seen.revisions = {
    scene: useDocumentKindsRevision(SCENE_KINDS),
    graph: useDocumentKindsRevision(CLASS_KINDS),
    every: useDocumentKindsRevision(EVERY_KIND),
  };
  return null;
}

function revisions(): Revisions {
  if (!seen.revisions) throw new Error("DocumentProvider has not rendered.");
  return seen.revisions;
}

function documents(): Documents {
  if (!seen.documents) throw new Error("DocumentProvider has not rendered.");
  return seen.documents;
}

const MAIN_SCENE_ID = documentId({ kind: "scene", path: MAIN_SCENE_FILE });

function sceneRef(path: string): DocumentRef {
  return { kind: "scene", path, label: path.split("/").pop() ?? path };
}

function openScene(id: string): SerializedScene {
  const doc = documents().openDocuments.find((entry) => entry.id === id);
  if (!doc?.content) throw new Error(`${id} is not open.`);
  return doc.content as SerializedScene;
}

/** The scene with its first actor moved along X. */
function movedScene(scene: SerializedScene, dx: number): SerializedScene {
  const next = structuredClone(scene);
  const [x, y, z] = next.actors[0]!.transform.position;
  next.actors[0]!.transform.position = [x + dx, y, z];
  return next;
}

/** Mounts the real provider and creates a 2D project with its Main scene. */
async function openProject(children?: React.ReactNode): Promise<DocumentActions> {
  render(
    <DocumentProvider>
      <Probe />
      {children}
    </DocumentProvider>,
  );
  await waitFor(() => expect(documents().homepageReady).toBe(true));
  const actions = seen.actions!;
  await act(() => actions.createEmptyProject("Stable", { kind: "2d" }));
  return actions;
}

/** Creates a Scene asset in the project root, as Content Browser New Asset does. */
async function createScene(actions: DocumentActions, name: string) {
  const scene = await act(() =>
    createProjectAsset({
      registry: documents().assetRegistry!,
      rootId: "project",
      folderRelative: "",
      type: "Scene",
      name,
    }),
  );
  act(() => actions.noteAssetsCreated());
  return scene;
}

/** Saves the unsaved Main scene and opens `path`, which closes Main. */
async function saveAndSwitchScene(actions: DocumentActions, path: string) {
  await act(async () => {
    await actions.openDocument(sceneRef(path));
    await actions.confirmExclusiveSceneOpen("save");
  });
  expect(documents().openDocuments.some((doc) => doc.id === MAIN_SCENE_ID)).toBe(false);
}

function openSceneLabel(id = MAIN_SCENE_ID): string {
  return documents().openDocuments.find((entry) => entry.id === id)!.ref.label;
}

function firstActorPosition(id: string) {
  return openScene(id).actors[0]!.transform.position;
}

beforeEach(installMemoryOpfs);

afterEach(async () => {
  await unmountDocumentProvider(seen.documents, seen.actions);
  seen.actions = null;
  seen.documents = null;
  seen.route = null;
  seen.classDocuments = null;
  seen.revisions = null;
});

describe("DocumentProvider actions and route", () => {
  it("reports a new project's progress from 0 to 100, and reaches 100 just before the open phase", async () => {
    render(
      <DocumentProvider>
        <Probe />
      </DocumentProvider>,
    );
    await waitFor(() => expect(documents().homepageReady).toBe(true));
    const events: Array<number | string> = [];
    await act(() =>
      seen.actions!.createEmptyProject("Progress", {
        kind: "2d",
        onProgress: (percent) => events.push(percent),
        onPhase: (phase) => events.push(phase),
      }),
    );
    expect(events[0]).toBe(0);
    expect(events.at(-2)).toBe(100);
    expect(events.at(-1)).toBe("opening");
    const percents = events.filter((event): event is number => typeof event === "number");
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(new Set(percents).size).toBe(percents.length);
  });

  it("a Save All that writes the open Scene tells Editor Utilities once, and one with nothing to save does not", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const events: string[] = [];
    const listen = (event: Event) => events.push(String((event as CustomEvent<{ event?: string }>).detail?.event));
    window.addEventListener(EDITOR_UTILITY_LIFECYCLE_EVENT, listen);
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
      expect(await act(() => actions.saveAll())).toBe("saved");
      expect(events).toEqual([EDITOR_UTILITY_EVENTS.sceneSaved]);
      expect(await act(() => actions.saveAll())).toBe("saved");
      expect(events).toEqual([EDITOR_UTILITY_EVENTS.sceneSaved]);
    } finally {
      window.removeEventListener(EDITOR_UTILITY_LIFECYCLE_EVENT, listen);
    }
  });

  it("Save All commits a draft still being typed in an Inspector field before it saves", async () => {
    function SceneNameField() {
      const { applySceneChange } = useDocumentActions();
      const scene = useOpenDocument(MAIN_SCENE_ID)?.content as SerializedScene | null | undefined;
      if (!scene) return null;
      return <MultilineTextField label="Name" value={scene.name} data-testid="scene-name"
        onChange={(name) => void applySceneChange(MAIN_SCENE_ID, { ...scene, name })} />;
    }
    const actions = await openProject(<SceneNameField />);
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const editor = await screen.findByTestId("scene-name-editor");
    act(() => editor.focus());
    // Typed but not committed: focus is still in the field, as when Ctrl/Cmd+S is pressed.
    fireEvent.change(editor, { target: { value: "Typed Name" } });
    expect(openScene(MAIN_SCENE_ID).name).not.toBe("Typed Name");
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect(openScene(MAIN_SCENE_ID).name).toBe("Typed Name");
    expect(documents().dirtyDocuments).toEqual([]);
    expect(document.activeElement).toBe(editor);
  });

  it("Save All lists what a Behaviour Tree's and a Scene's values name by the types saved with them, whichever tab opened first", async () => {
    const actions = await openProject();
    const create = async (type: "Class" | "Blackboard" | "BehaviourTree", name: string) => {
      const asset = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type, name, ...(type === "Class" ? { parentClass: "Actor" } : {}) }));
      act(() => actions.noteAssetsCreated());
      return { path: asset.path, guid: asset.header.guid };
    };
    const goblin = await create("Class", "Goblin"), hero = await create("Class", "Hero"), board = await create("Blackboard", "Board"), hunt = await create("BehaviourTree", "Hunt");
    const open = async (kind: DocumentRef["kind"], path: string) => {
      const ref: DocumentRef = { kind, path, label: path };
      await act(() => actions.openDocument(ref));
      return documentId(ref);
    };
    const content = (id: string) => actions.getOpenDocuments().find((doc) => doc.id === id)!.content as Record<string, unknown>;
    // The tabs that hold the values open first.
    await open("scene", MAIN_SCENE_FILE);
    const huntId = await open("behaviour-tree", hunt.path), boardId = await open("blackboard", board.path), heroId = await open("graph", hero.path);
    const declare = async (typeId: "string" | "class") => {
      const type = typeId === "class" ? { kind: "classRef", classId: "Actor" } : { kind: "string" };
      await act(() => actions.applyAssetDocumentChange(boardId, { ...content(boardId), keys: [{ name: "Prey", type }] }));
      await act(() => actions.applyGraphChange(heroId, { ...content(heroId), members: [{ id: "prey", kind: "variable", name: "Prey", typeId, ...(typeId === "class" ? { typeClassId: "Actor" } : {}) }] } as unknown as SerializedGraph));
    };
    await declare("string");
    await act(() => actions.saveAll());
    // Both become Classes, and both holders name one.
    await declare("class");
    await act(() => actions.applyAssetDocumentChange(huntId, { ...content(huntId), blackboardGuid: board.guid, nodes: [
      { id: "set", kind: "task", classId: "bt.task.setBlackboard", children: [], decorators: [], services: [], properties: { key: "Prey", value: "Goblin" } },
    ] }));
    const scene = openScene(MAIN_SCENE_ID);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...scene, actors: [...scene.actors, { ...createActor("hero", "Hero", { classId: "Hero" }), variables: { prey: "Goblin" } }] }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    const registry = documents().assetRegistry!;
    const loadsGoblin = (path: string) => registry.requiredDependenciesFor(registry.getByPath(path)!.header.guid).includes(goblin.guid);
    expect([loadsGoblin(hunt.path), loadsGoblin(MAIN_SCENE_FILE)]).toEqual([true, true]);
  });

  it("Save All lists what a Class's values name by the variables its parent and its components' Classes gained in the same save", async () => {
    const actions = await openProject();
    const create = async (name: string, parentClass: string) => {
      const asset = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "Class", name, parentClass }));
      act(() => actions.noteAssetsCreated());
      const ref: DocumentRef = { kind: "graph", path: asset.path, label: name };
      return { guid: asset.header.guid, id: documentId(ref), open: () => act(() => actions.openDocument(ref)) };
    };
    const goblin = await create("Goblin", "Actor"), wolf = await create("Wolf", "Actor");
    const hero = await create("Hero", "Actor"), knight = await create("Knight", "Hero"), nose = await create("Nose", "ActorComponent"), hound = await create("Hound", "Actor");
    // The Classes that hold the values open before the ones that declare the variables.
    for (const asset of [knight, hound, hero, nose]) await asset.open();
    const change = (id: string, next: object) => act(() =>
      actions.applyGraphChange(id, { ...actions.getOpenDocuments().find((doc) => doc.id === id)!.content as SerializedGraph, ...next }));
    const prey = { members: [{ id: "prey", kind: "variable", name: "Prey", typeId: "class", typeClassId: "Actor" }] };
    await change(hero.id, prey);
    await change(nose.id, prey);
    await change(knight.id, { classDefaults: { prey: "Goblin" } });
    await change(hound.id, { components: [{ ...createMeshComponent("nose", "box"), classId: "Nose", properties: {}, variables: { prey: "Wolf" } }] });
    expect(await act(() => actions.saveAll())).toBe("saved");
    const loads = (asset: { guid: string }) => documents().assetRegistry!.requiredDependenciesFor(asset.guid);
    expect(loads(knight)).toContain(goblin.guid);
    expect(loads(hound)).toContain(wolf.guid);
  });

  it("Save All remembers an open viewport's editor camera in layout.json, keeps the Scene clean and restores it on reopen", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const guid = documents().assetRegistry!.getByPath(MAIN_SCENE_FILE)!.header.guid;
    const pose = { pose3d: null, pose2d: { target: { x: 3, y: -2, z: 0 }, orthoHalfHeight: 2.5, pixelZoom: 1 } };
    const unregister = actions.registerEditorCameraSource(MAIN_SCENE_ID, () => pose);
    expect(await act(() => actions.saveAll())).toBe("saved");
    unregister();
    expect(documents().dirtyDocuments).toEqual([]);
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const layout = JSON.parse(await storage.readText("layout.json")) as { editorCameras?: Record<string, unknown> };
    expect(layout.editorCameras).toEqual({ [guid]: pose });

    // A forced close writes no layout, so what reopens is what Save All wrote.
    const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
    await act(() => actions.forceCloseProject());
    await act(() => actions.openListedProject(listed));
    expect(seen.actions!.rememberedEditorCamera(MAIN_SCENE_ID)).toEqual(pose);
  });

  it("remembers a closed tab without a Save All, so the project reopens without it", async () => {
    const actions = await openProject();
    const classRef = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.openDocument(classRef));
    await act(() => actions.saveAll());
    const activity = vi.fn();
    const writes = vi.spyOn(ProjectService.prototype, "saveLayouts");
    const unsubscribe = actions.subscribeLayoutActivity(activity);
    try {
      // Going to another tab changes nothing a reopened project restores.
      act(() => actions.setActiveDocument(MAIN_SCENE_ID));
      await act(() => actions.writeLayout());
      expect(writes).not.toHaveBeenCalled();
      expect(activity).not.toHaveBeenCalled();
      act(() => actions.closeDocument(documentId(classRef)));
      expect(activity).toHaveBeenCalledExactlyOnceWith("changed");
      await act(() => actions.writeLayout());
      expect(writes).toHaveBeenCalledOnce();
      await act(() => actions.writeLayout());
      expect(writes).toHaveBeenCalledOnce();
    } finally {
      unsubscribe();
      writes.mockRestore();
    }
    // A forced close writes no layout, as a reload does not.
    const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
    await act(() => actions.forceCloseProject());
    await act(() => actions.openListedProject(listed));
    expect(documents().openDocuments.map((doc) => doc.id)).toContain(MAIN_SCENE_ID);
    expect(documents().openDocuments.map((doc) => doc.id)).not.toContain(documentId(classRef));
  });

  it("remembers a window arrangement without a Save All, so the project reopens with it", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const host = document.createElement("div"), dock = createDockview(host, { createComponent: () => ({ element: document.createElement("div"), init() {} }) });
    onTestFinished(() => dock.dispose());
    dock.layout(1200, 800);
    dock.addPanel({ id: "viewport", component: "viewport" });
    dock.addPanel({ id: "scene-outliner", component: "scene-outliner", position: { referencePanel: "viewport", direction: "left" } });
    act(() => actions.registerDockviewApi(MAIN_SCENE_ID, dock, "design"));
    await act(() => actions.writeLayout());
    const writes = vi.spyOn(ProjectService.prototype, "saveLayouts");
    onTestFinished(() => writes.mockRestore());
    await act(() => actions.writeLayout());
    expect(writes).not.toHaveBeenCalled();
    act(() => dock.getPanel("scene-outliner")!.group.api.setSize({ width: 345 }));
    await act(() => actions.writeLayout());
    await act(() => actions.writeLayout());
    expect(writes).toHaveBeenCalledOnce();
    expect(documents().dirtyDocuments).toEqual([]);
    // A forced close writes no layout, as a reload does not.
    const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
    act(() => actions.unregisterDockviewApi(MAIN_SCENE_ID, "design"));
    await act(() => actions.forceCloseProject());
    await act(() => actions.openListedProject(listed));
    expect(JSON.stringify(documents().openDocuments.find((doc) => doc.id === MAIN_SCENE_ID)!.layout)).toContain('"size":345');
  });

  it("writes a camera-only change to layout.json without a Save All, only when it changed and only while writes are allowed", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const guid = documents().assetRegistry!.getByPath(MAIN_SCENE_FILE)!.header.guid;
    let pose = { pose3d: { target: { x: 1, y: 2, z: 3 }, alpha: 0.4, beta: 1, radius: 20 }, pose2d: null };
    const unregister = actions.registerEditorCameraSource(MAIN_SCENE_ID, () => pose);
    const writes = vi.spyOn(ProjectService.prototype, "saveLayouts");
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const storedCameras = async () =>
      (JSON.parse(await storage.readText("layout.json")) as { editorCameras?: Record<string, unknown> }).editorCameras;
    try {
      await act(() => actions.writeLayout());
      expect(await storedCameras()).toEqual({ [guid]: pose });
      expect(documents().dirtyDocuments).toEqual([]);
      expect(documents().projectDirty).toBe(false);
      // Unchanged: nothing to write.
      await act(() => actions.writeLayout());
      expect(writes).toHaveBeenCalledOnce();
      // Requests made while one waits in the queue share it.
      pose = { ...pose, pose3d: { ...pose.pose3d, radius: 30 } };
      await act(() => Promise.all([actions.writeLayout(), actions.writeLayout()]));
      expect(writes).toHaveBeenCalledTimes(2);
      expect(await storedCameras()).toEqual({ [guid]: pose });
      // Blocked project writes (as in a Simulation) write nothing.
      const release = actions.lockAuthoring("Read-only for this test");
      pose = { ...pose, pose3d: { ...pose.pose3d, radius: 40 } };
      try {
        await act(() => actions.writeLayout());
      } finally { release(); }
      expect(writes).toHaveBeenCalledTimes(2);
    } finally {
      writes.mockRestore();
      unregister();
    }
  });

  it("clears a recovered journal that returns to saved content without another Save", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const originalName = openScene(MAIN_SCENE_ID).name;
    const derived = await createDerivedStorage();
    const guid = documents().projectGuid!;
    await appendJournalLines(derived, guid, [
      new SetSceneNameCommand(originalName, "Temporary"),
      new SetSceneNameCommand("Temporary", originalName),
    ].map((command) => serializeJournalLine({
      v: 1, docId: MAIN_SCENE_ID, at: new Date().toISOString(), command: commandToJournalPayload(command),
    })));
    // Opening the project seals what an earlier session left behind.
    await sealJournalForRecovery(derived, guid);
    act(() => actions.keepRecovery());
    await waitFor(async () => expect(await readJournalLines(derived, guid)).toEqual([]));
    expect(openScene(MAIN_SCENE_ID).name).toBe(originalName);
    expect(documents().dirtyDocuments).toEqual([]);
  });

  it("replays a recovery request after an in-flight scene read settles", async () => {
    const actions = await openProject();
    const target = await createScene(actions, "RecoverTarget");
    const targetId = documentId({ kind: "scene", path: target.path });
    await act(() => actions.saveAll());
    const derived = await createDerivedStorage();
    const guid = documents().projectGuid!;
    await appendJournalLines(derived, guid, [serializeJournalLine({
      v: 1, docId: targetId, at: new Date().toISOString(),
      command: commandToJournalPayload(new SetSceneNameCommand("RecoverTarget", "Recovered Scene")),
    })]);
    await sealJournalForRecovery(derived, guid);
    let finishRead!: () => void;
    const heldRead = new Promise<void>((resolve) => { finishRead = resolve; });
    const realLoad = ProjectService.prototype.loadDocument;
    let started = false;
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(async function(this: ProjectService, kind, path) {
      if (path === target.path) {
        started = true;
        await heldRead;
      }
      return realLoad.call(this, kind, path);
    });
    let opening!: Promise<unknown>;
    try {
      act(() => { opening = actions.openDocument(sceneRef(target.path)); });
      await waitFor(() => expect(started).toBe(true));
      act(() => actions.keepRecovery());
      expect(documents().openDocuments.some((doc) => doc.id === targetId)).toBe(false);
      await act(async () => { finishRead(); await opening; });
      await waitFor(() => expect(openScene(targetId).name).toBe("Recovered Scene"));
      expect(documents().dirtyDocuments.some((doc) => doc.id === targetId)).toBe(true);
    } finally {
      finishRead();
      read.mockRestore();
    }
  });

  it("keeps an open scene's unsaved edits and Class binding after renaming its Class", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const original = openScene(MAIN_SCENE_ID);
    const edited = { ...original, actors: [...original.actors, createActor("hero", "Unsaved Hero", { classId: "Hero" })] };
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, edited));
    await act(() => actions.renameAsset(asset.header.guid, "Champion"));
    expect(openScene(MAIN_SCENE_ID).actors.find(actor => actor.id === "hero")).toMatchObject({ name: "Unsaved Hero", classId: "Champion" });
    expect(documents().dirtyDocuments.some(doc => doc.id === MAIN_SCENE_ID)).toBe(true);
    await act(() => actions.saveAll());
    const saved = await actions.loadAssetDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(saved.actors.find(actor => actor.id === "hero")?.classId).toBe("Champion");
    expect(documents().assetRegistry?.getByGuid(asset.header.guid)?.path).toBe("assets/Champion.class.hasset");
  });

  it("reads nothing, and reports no failure, for an asset deleted while it is read", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const deleted = registry.deleteAsset(asset.header.guid);
    expect(await actions.loadAssetDocument("graph", asset.path)).toBeNull();
    await deleted;
    expect(errors).not.toHaveBeenCalled();
    // A file that is not there for any other reason still says so.
    expect(await actions.loadAssetDocument("graph", asset.path)).toBeNull();
    expect(errors).toHaveBeenCalledWith(`[editor] failed to load graph ${asset.path}`, expect.anything());
    errors.mockRestore();
  });

  it("renames a Class in an open Code tab's unsaved source without Undo bringing the old name back, and refuses a rename that source cannot follow", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const hero = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    const code = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Code", name: "Spawner", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: "code" as const, path: code.path, label: "Spawner" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const content = () => actions.getOpenDocuments().find((doc) => doc.id === id)!.content as { source: string };
    const spawner = (name: string, field = "") => `export default class Spawner extends Actor {\n  kind = ${name}; // Hero\n${field}}\n`;
    // Typed, never saved: the file still holds the template, which names no Class.
    await act(() => actions.applyAssetDocumentChange(id, { ...content(), source: spawner("Hero") }));

    await act(() => actions.renameAsset(hero.header.guid, "Champion"));
    expect(content().source).toBe(spawner("Champion"));
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([id]);
    act(() => actions.setActiveDocument(id));
    act(() => actions.undoActiveDocument());
    expect(content().source).toBe(spawner("Champion"));

    const taken = spawner("Champion", "  next: Legend | null = null;\n");
    await act(() => actions.applyAssetDocumentChange(id, { ...content(), source: taken }));
    await act(async () => {
      await expect(actions.renameAsset(hero.header.guid, "Legend")).rejects.toThrow(`${code.path} names Champion in its code, which cannot become Legend`);
    });
    expect(content().source).toBe(taken);
    expect(documents().assetRegistry?.getByGuid(hero.header.guid)?.path).toBe("assets/Champion.class.hasset");
  });

  it("offers no recovery after renaming a Class a saved, open Scene uses, and keeps it for one with unsaved edits", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const original = openScene(MAIN_SCENE_ID);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...original, actors: [...original.actors, createActor("hero", "Hero", { classId: "Hero" })] }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    await act(() => actions.renameAsset(asset.header.guid, "Champion"));
    // The rename rewrote the saved Scene on disk, so nothing is unsaved and nothing is left to recover.
    expect(documents().dirtyDocuments).toEqual([]);
    const guid = documents().projectGuid!;
    const derived = await createDerivedStorage();
    // Read at once, before the journal's batch timer: a reload right after the rename finds the same.
    expect(resolveJournalLines(await readJournalLines(derived, guid))).toEqual([]);

    // With an edit made before the rename, the Scene stays recoverable.
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    await act(() => actions.renameAsset(asset.header.guid, "Hero"));
    await act(() => new Promise((resolve) => setTimeout(resolve, JOURNAL_FLUSH_DELAY_MS * 2)));
    expect(resolveJournalLines(await readJournalLines(derived, guid)).map((line) => line.docId)).toContain(MAIN_SCENE_ID);
  });

  it("recovers an Undo made while the save was writing the edit it undid", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const [x] = firstActorPosition(MAIN_SCENE_ID);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    let finishWrite = () => {};
    const saveDocument = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(async function(this: ProjectService, ...args) {
      await new Promise<void>((resolve) => { finishWrite = resolve; });
      return saveDocument.apply(this, args);
    });
    try {
      let saving: Promise<unknown> = Promise.resolve();
      act(() => { saving = actions.saveAll(); });
      await waitFor(() => expect(save).toHaveBeenCalled());
      // Back at what the file held before the save, for a moment nothing is unsaved.
      act(() => actions.undoActiveDocument());
      expect(firstActorPosition(MAIN_SCENE_ID)[0]).toBe(x);
      await act(async () => { finishWrite(); await saving; });
    } finally {
      save.mockRestore();
    }
    // The file holds the edit, the tab does not.
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
    await act(() => new Promise((resolve) => setTimeout(resolve, JOURNAL_FLUSH_DELAY_MS * 2)));
    const lines = await readJournalLines(await createDerivedStorage(), documents().projectGuid!);
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const outside = new ProjectService(storage);
    await outside.loadCurrentProject();
    const file = await outside.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(file.actors[0]!.transform.position[0]).toBe(x + 1);
    const { documents: recovered } = replayJournalLines(lines, new Map([[MAIN_SCENE_ID, file]]));
    expect(recovered.get(MAIN_SCENE_ID)!.actors[0]!.transform.position[0]).toBe(x);
  });

  it("counts an asset edit that changes nothing as held, and leaves the tab clean", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    for (const type of ["Material", "Tilemap"] as const) {
      const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type, name: `Same ${type}` }));
      const ref = { kind: type === "Material" ? "material" : "tilemap", path: asset.path, label: type } as const;
      await act(() => actions.openDocument(ref));
      const open = () => documents().openDocuments.find((doc) => doc.id === documentId(ref))!;
      expect(await act(() => actions.applyAssetDocumentChange(documentId(ref), { ...open().content as Record<string, unknown> })), type).toBe(true);
      expect(open().dirty, type).toBe(false);
    }
    // A closed tab holds nothing.
    expect(await act(() => actions.applyAssetDocumentChange("material:assets/Gone.material.hasset", {}))).toBe(false);
  });

  it("queues thumbnails for a saved Tileset and the Tilemaps that draw it, keyed by their saved revisions", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const tileset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Tileset", name: "Ground" }));
    for (const [guid, dependencies] of [["level-map", [tileset.header.guid]], ["other-map", []]] as const) {
      await registry.createAsset("project", `${guid}.tilemap.hasset`, {
        guid, type: "Tilemap", name: guid, version: 1, dependencies: [...dependencies], payload: {}, chunks: [],
      });
    }
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument({ kind: "tileset", path: tileset.path, label: "Ground" }));
    const id = documentId({ kind: "tileset", path: tileset.path });
    const content = documents().openDocuments.find((doc) => doc.id === id)!.content as Record<string, unknown>;
    await act(() => actions.applyAssetDocumentChange(id, { ...content, margin: 1 }));
    const jobs = vi.fn();
    const unsubscribe = subscribeModelThumbnailJobs(jobs);
    try {
      expect(await act(() => actions.saveAll())).toBe("saved");
      await waitFor(() => expect(jobs.mock.calls.flat(1).flat().length).toBeGreaterThan(0));
    } finally { unsubscribe(); }
    const queued = (jobs.mock.calls.flat(1).flat() as Array<{ guid: string; type: string; cacheKey: string; projectGuid: string }>)
      .map(({ guid, type, cacheKey, projectGuid }) => ({ guid, type, revision: cacheKey.startsWith(`${guid}.preview-v1.`), projectGuid }))
      .sort((a, b) => a.guid.localeCompare(b.guid));
    expect(queued).toEqual([
      { guid: "level-map", type: "Tilemap", revision: true, projectGuid: documents().projectGuid },
      { guid: tileset.header.guid, type: "Tileset", revision: true, projectGuid: documents().projectGuid },
    ].sort((a, b) => a.guid.localeCompare(b.guid)));
  });

  it("queues thumbnails for a saved Material and the actor Class that shows it, keyed by their saved revisions", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const material = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Shiny" }));
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Dull" }));
    // Crate shows the Material; Helper has no Prefab, so it has no thumbnail to draw.
    for (const [guid, parentClass] of [["crate", "Actor"], ["helper", "Object"]] as const) {
      await registry.createAsset("project", `${guid}.class.hasset`, {
        guid, type: "Class", name: guid, version: 1, parentClass, dependencies: [material.header.guid], payload: {}, chunks: [],
      });
    }
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument({ kind: "material", path: material.path, label: "Shiny" }));
    const id = documentId({ kind: "material", path: material.path });
    const content = documents().openDocuments.find((doc) => doc.id === id)!.content as Record<string, unknown>;
    await act(() => actions.applyAssetDocumentChange(id, { ...content, notes: "one" }));
    const jobs = vi.fn();
    const unsubscribe = subscribeModelThumbnailJobs(jobs);
    try {
      expect(await act(() => actions.saveAll())).toBe("saved");
      await waitFor(() => expect(jobs.mock.calls.flat(1).flat().length).toBeGreaterThan(0));
    } finally { unsubscribe(); }
    const queued = (jobs.mock.calls.flat(1).flat() as Array<{ guid: string; type: string; cacheKey: string; projectGuid: string }>)
      .map(({ guid, type, cacheKey, projectGuid }) => ({ guid, type, revision: cacheKey.startsWith(`${guid}.preview-v1.`), projectGuid }));
    // The saved Material first, then what shows it.
    expect(queued).toEqual([
      { guid: material.header.guid, type: "Material", revision: true, projectGuid: documents().projectGuid },
      { guid: "crate", type: "Class", revision: true, projectGuid: documents().projectGuid },
    ]);
  });

  it("queues a new Material's thumbnail with its first save, though its tab was never edited", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const material = await act(() => createProjectAsset({ registry, pending: true, rootId: "project", folderRelative: "", type: "Material", name: "Fresh" }));
    act(() => actions.noteAssetsCreated());
    const jobs = vi.fn();
    const unsubscribe = subscribeModelThumbnailJobs(jobs);
    try {
      expect(await act(() => actions.saveAll())).toBe("saved");
      await waitFor(() => expect(jobs.mock.calls.flat(1).flat().length).toBeGreaterThan(0));
    } finally { unsubscribe(); }
    expect((jobs.mock.calls.flat(1).flat() as Array<{ guid: string }>).map(({ guid }) => guid)).toEqual([material.header.guid]);
  });

  it("retitles an open Material's tab and payload name when its asset is renamed, and Undo keeps the new name", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Shiny" }));
    act(() => actions.noteAssetsCreated());
    const ref: DocumentRef = { kind: "material", path: asset.path, label: "Shiny Material" };
    await act(() => actions.openDocument(ref));
    const oldId = documentId({ kind: "material", path: asset.path });
    const content = () => documents().openDocuments.find((doc) => doc.ref.kind === "material")!.content as Record<string, unknown>;
    expect(content().name).toBe("Shiny");
    await act(() => actions.applyAssetDocumentChange(oldId, { ...content(), notes: "one" }));
    await act(() => actions.saveAll());

    const renamed = await act(() => actions.renameAsset(asset.header.guid, "Glossy"));
    act(() => actions.repathDocument("material", asset.path, renamed.path));

    const id = documentId({ kind: "material", path: renamed.path });
    expect(documents().openDocuments.find((doc) => doc.id === id)?.ref.label).toBe("Glossy");
    act(() => actions.setActiveDocument(id));
    act(() => actions.undoActiveDocument());
    expect(content().name).toBe("Glossy");
    expect(documents().dirtyDocuments).toEqual([]);
  });

  it.each([
    // [type, kind, typed name]: a Material's payload carries a `name`, a Sprite's does not.
    ["Material", "material", "My Material"],
    ["Sprite", "sprite", "Player Sprite"],
  ] as const)("labels a new %s's tab with its registry name, before and after the first save", async (type, kind, name) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type, name }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument({ kind, path: asset.path, label: "Provisional" }));
    const id = documentId({ kind, path: asset.path });
    const label = () => documents().openDocuments.find((doc) => doc.id === id)?.ref.label;
    expect([label(), registry.getByGuid(asset.header.guid)?.header.name]).toEqual([name, name]);
    // A payload `name` is not the asset's name: changing it does not retitle the tab.
    const content = documents().openDocuments.find((doc) => doc.id === id)!.content as Record<string, unknown>;
    await act(() => actions.applyAssetDocumentChange(id, { ...content, name: "Other Name" }));
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect([label(), registry.getByGuid(asset.header.guid)?.header.name]).toEqual([name, name]);
  });

  it.each([false, true])("recovers unsaved Class instances after a rename and crash (rolled back: %s)", async (failRename) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID), actors: [createActor("saved", "Saved Hero", { classId: "Hero" })],
    }));
    await act(() => actions.saveAll());
    const handle = await new OpfsStorageAdapter().openDocumentsProject("Stable");
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID), actors: [...openScene(MAIN_SCENE_ID).actors, createActor("unsaved", "Unsaved Hero", { classId: "Hero" })],
    }));
    if (failRename) {
      const write = OpfsStorageAdapter.prototype.writeBinary;
      let fail = true;
      const blocked = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary").mockImplementation(async function(this: OpfsStorageAdapter, path, bytes) {
        if (path === MAIN_SCENE_FILE && fail) { fail = false; throw new Error("Scene write failed"); }
        return write.call(this, path, bytes);
      });
      try { await act(async () => { await expect(actions.renameAsset(asset.header.guid, "Champion")).rejects.toThrow("Scene write failed"); }); }
      finally { blocked.mockRestore(); }
    } else await act(() => actions.renameAsset(asset.header.guid, "Champion"));
    // Unmount without Close/Save to preserve the crash-recovery journal.
    cleanup();
    render(<DocumentProvider><Probe /></DocumentProvider>);
    await waitFor(() => expect(documents().homepageReady).toBe(true));
    const reopened = seen.actions!;
    await act(() => reopened.openListedProject(handle));
    act(() => reopened.keepRecovery());
    await waitFor(() => expect(openScene(MAIN_SCENE_ID).actors.find(actor => actor.id === "unsaved")).toMatchObject({
      name: "Unsaved Hero", classId: failRename ? "Hero" : "Champion",
    }));
    expect(openScene(MAIN_SCENE_ID).actors.find(actor => actor.id === "saved")?.classId).toBe(failRename ? "Hero" : "Champion");
    expect(documents().dirtyDocuments.some(doc => doc.id === MAIN_SCENE_ID)).toBe(true);
  });

  it.each([
    ["Code", { source: "export default class Door extends Actor {}\n" }],
    ["GlobalEvent", { fields: [{ id: "amount", name: "Amount", typeId: "float" }] }],
  ] as const)("needs a compile after an edit to an open %s, and none once one has read it", async (type, patch) => {
    const actions = await openProject();
    const asset = await act(() => createProjectAsset({
      registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type, name: "Door", ...(type === "Code" ? { parentClass: "Actor" } : {}),
    }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: type === "Code" ? "code" as const : "global-event" as const, path: asset.path, label: "Door" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    await act(() => actions.compileGameScripts());
    expect(documents().graphsNeedCompile).toBe(false);

    const content = actions.getOpenDocuments().find((doc) => doc.id === id)!.content as Record<string, unknown>;
    await act(() => actions.applyAssetDocumentChange(id, { ...content, ...patch }));
    expect(documents().graphsNeedCompile).toBe(true);
    await act(() => actions.compileGameScripts());
    expect(documents().graphsNeedCompile).toBe(false);
  });

  it("writes a Class reparent with the saved graph and keeps the tab's unsaved edits unsaved", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const graph = actions.getOpenDocuments().find((doc) => doc.id === id)!.content as SerializedGraph;
    await act(() => actions.applyGraphChange(id, { ...graph, members: [
      ...(graph.members ?? []), { id: "speed", kind: "variable", name: "Speed", typeId: "float", defaultValue: 3 },
    ] }));
    await act(() => actions.compileGameScripts());
    expect(documents().graphsNeedCompile).toBe(false);

    expect(await act(() => actions.reparentClassDocument(id, "Hero"))).toBeNull();
    expect(registry.getByPath(BASIC_2D_CLASS_FILE)?.header.parentClass).toBe("Hero");
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([id]);
    // The new parent reaches Compile, though the graph is unchanged.
    expect(documents().graphsNeedCompile).toBe(true);

    // Discard: the unsaved member never reached disk.
    act(() => actions.closeDocument(id));
    const stored = await actions.loadAssetDocument("graph", BASIC_2D_CLASS_FILE) as SerializedGraph;
    expect(stored.members ?? []).not.toContainEqual(expect.objectContaining({ id: "speed" }));
    expect(registry.getByPath(BASIC_2D_CLASS_FILE)?.header.parentClass).toBe("Hero");
  });

  it("offers no File Changed on Disk on returning to the app after reparenting a Class with unsaved edits", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const graph = actions.getOpenDocuments().find((doc) => doc.id === id)!.content as SerializedGraph;
    await act(() => actions.applyGraphChange(id, { ...graph, members: [
      ...(graph.members ?? []), { id: "speed", kind: "variable", name: "Speed", typeId: "float", defaultValue: 3 },
    ] }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(await act(() => actions.reparentClassDocument(id, "Hero"))).toBeNull();

    const before = documents().assetRegistry;
    act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
    act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
    await waitFor(() => expect(documents().assetRegistry).not.toBe(before));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(documents().externalChangePrompt).toBeNull();
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([id]);
  });

  it("drops a deleted parent Class's rows from the open instances of a subclass that never authored components", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const gone = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Gone", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const goneRef = { kind: "graph" as const, path: gone.path, label: "Gone" };
    await act(() => actions.openDocument(goneRef));
    const goneGraph = actions.getOpenDocuments().find((doc) => doc.id === documentId(goneRef))!.content as SerializedGraph;
    await act(() => actions.applyGraphChange(documentId(goneRef), { ...goneGraph, components: [createMeshComponent("gone-mesh", "cone")] }));
    await act(() => actions.saveAll());
    act(() => actions.closeDocument(documentId(goneRef)));
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const scene = openScene(MAIN_SCENE_ID);
    // An Actor Class created under a parent Class whose lineage authored components authors none of its own, as New
    // Asset does; reparenting keeps a Class's kind, so Sidekick is an Actor Class like Gone.
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Base", parentClass: "Actor" }));
    const sidekick = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Sidekick", parentClass: "Base",
      parentGraphs: { Base: { nodes: [], edges: [], components: [] } } }));
    act(() => actions.noteAssetsCreated());
    const mainClassId = classIdForGraphPath(sidekick.path);
    // The instance also has a component of its own, which no Class sync touches.
    const own = { ...createMeshComponent("hero-own", "sphere") };
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...scene, actors: [...scene.actors, { ...createActor("hero", "Hero", { classId: mainClassId }), components: [own] }] }));
    const mainRef = { kind: "graph" as const, path: sidekick.path, label: "Sidekick" };
    await act(() => actions.openDocument(mainRef));
    // Sidekick never authored components: Gone is the only Class of its lineage with any.
    expect(await act(() => actions.reparentClassDocument(documentId(mainRef), "Gone"))).toBeNull();
    const heroRows = () => openScene(MAIN_SCENE_ID).actors.find((actor) => actor.id === "hero")!.components.map((component) => component.sourceId ?? component.id);
    expect(heroRows()).toEqual(["gone-mesh", "hero-own"]);

    // The Content Browser's delete, with Replace Class left on None.
    await act(async () => {
      const deleting = new Set([gone.header.guid]);
      await actions.replaceClassReferencesBeforeDelete([{ guid: gone.header.guid, classId: "Gone", replacement: null }], deleting);
      await registry.deleteAsset(gone.header.guid);
      await actions.repairAfterAssetDelete(deleting, new Set(["Gone"]));
    });

    expect(documents().assetRegistry!.getByPath(sidekick.path)?.header.parentClass).toBe("Actor");
    // Sidekick left a lineage with components: it is an empty template, not a Class without a list of its own.
    expect((actions.getOpenDocuments().find((doc) => doc.id === documentId(mainRef))!.content as SerializedGraph).components).toEqual([]);
    expect(heroRows()).toEqual(["hero-own"]);
  });

  it("records a SceneLayer switcher entries edit for Undo and crash recovery", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID), actors: [createActor("switcher", "Switcher", { classId: "SceneLayerActorSwitcher" })],
    }));
    await act(() => actions.saveAll());
    const handle = await new OpfsStorageAdapter().openDocumentsProject("Stable");
    const properties = { sceneLayerActors: [{ classId: "HudLayer", defaults: { title: "Paused" } }] };
    let applied = false;
    await act(async () => {
      const saved = openScene(MAIN_SCENE_ID);
      applied = await actions.applySceneChange(MAIN_SCENE_ID, { ...saved, actors: saved.actors.map(actor => ({ ...actor, properties })) });
    });
    expect(applied).toBe(true);
    act(() => actions.undoActiveDocument());
    expect(openScene(MAIN_SCENE_ID).actors).toMatchObject([{ id: "switcher" }]);
    expect(openScene(MAIN_SCENE_ID).actors[0]!.properties).toBeUndefined();
    act(() => actions.redoActiveDocument());
    expect(openScene(MAIN_SCENE_ID).actors[0]!.properties).toEqual(properties);
    // Unmount without Close/Save to preserve the crash-recovery journal.
    cleanup();
    render(<DocumentProvider><Probe /></DocumentProvider>);
    await waitFor(() => expect(documents().homepageReady).toBe(true));
    const reopened = seen.actions!;
    await act(() => reopened.openListedProject(handle));
    act(() => reopened.keepRecovery());
    await waitFor(() => expect(openScene(MAIN_SCENE_ID).actors[0]?.properties).toEqual(properties));
  });

  it("applies an edit larger than a lowered Undo memory limit, clears Undo and notifies once per gesture", async () => {
    const actions = await openProject(<UndoHistoryNotice documentId={MAIN_SCENE_ID} />);
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    expect(documents().canUndoActiveDocument).toBe(true);
    const settings = createAppSettingsStore();
    try {
      // The preference reaches the Main scene's existing history.
      await act(() => settings.update((current) => { current.undoByteBudget = 1_048_576; }));
      const withBlob = (blob: string): SerializedScene => {
        const scene = openScene(MAIN_SCENE_ID);
        return { ...scene, actors: scene.actors.map((actor, index) => index === 0 ? { ...actor, properties: { blob } } : actor) };
      };
      // Two steps of one gesture, each about 1.2 MB.
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, withBlob("a".repeat(1_200_000))));
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, withBlob("b".repeat(1_200_000))));
      expect(openScene(MAIN_SCENE_ID).actors[0]!.properties).toEqual({ blob: "b".repeat(1_200_000) });
      expect(documents().canUndoActiveDocument).toBe(false);
      expect(documents().undoHistoryNotice).toEqual({ documentId: MAIN_SCENE_ID, sequence: 1 });
      expect(screen.getByTestId("undo-history-notice").textContent).toContain("can't be undone");
      fireEvent.click(screen.getByTestId("undo-history-notice-dismiss"));
      expect(screen.queryByTestId("undo-history-notice")).toBeNull();
      expect(documents().undoHistoryNotice).toBeNull();
    } finally {
      await act(() => settings.update((current) => { current.undoByteBudget = DEFAULT_UNDO_BYTE_BUDGET; }));
    }
  });

  it("applies a Game Instance Defaults edit to a Class as one undoable change", async () => {
    const actions = await openProject();
    const classDocId = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const classGraph = () => documents().openDocuments.find((doc) => doc.id === classDocId)!.content as SerializedGraph;
    let applied = false;
    await act(async () => {
      applied = await actions.applyGraphChange(classDocId, { ...classGraph(), gameInstanceDefaults: { tickOnPause: true } });
    });
    expect(applied).toBe(true);
    expect(classGraph().gameInstanceDefaults).toEqual({ tickOnPause: true });
    expect(documents().dirtyDocuments.some((doc) => doc.id === classDocId)).toBe(true);
    act(() => actions.undoActiveDocument());
    expect(classGraph().gameInstanceDefaults).toBeUndefined();
    act(() => actions.redoActiveDocument());
    expect(classGraph().gameInstanceDefaults).toEqual({ tickOnPause: true });
  });

  it("stamps Prefab overrides against a Class edited after an earlier Scene edit", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const classDocId = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const classGraph = () => documents().openDocuments.find((doc) => doc.id === classDocId)!.content as SerializedGraph;
    const sprite = (flipX: boolean): SerializedComponent => ({
      id: "component-sprite", classId: "SpriteComponent", properties: { flipX }, parentId: null,
    });
    await act(() => actions.applyGraphChange(classDocId, { ...classGraph(), components: [sprite(false)] }));
    const instance = createActor("actor-main-instance", "Main Instance", {
      classId: classIdForGraphPath(BASIC_2D_CLASS_FILE),
      components: [{ ...sprite(false), id: "instance-sprite", sourceId: "component-sprite" }],
    });
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...openScene(MAIN_SCENE_ID), actors: [instance] }));
    const editInstanceSprite = (properties: Record<string, unknown>) => {
      const scene = openScene(MAIN_SCENE_ID);
      return actions.applySceneChange(MAIN_SCENE_ID, {
        ...scene,
        actors: scene.actors.map((actor) => ({
          ...actor,
          components: actor.components.map((component) => ({
            ...component, properties: { ...component.properties, ...properties },
          })),
        })),
      });
    };
    await act(() => editInstanceSprite({ flipX: true }));
    const instanceSprite = () => openScene(MAIN_SCENE_ID).actors[0]!.components[0]!;
    expect(instanceSprite().overrideKeys).toEqual(["flipX"]);
    // The Class now matches the instance, so the next Scene edit drops that override.
    await act(() => actions.applyGraphChange(classDocId, { ...classGraph(), components: [sprite(true)] }));
    await act(() => editInstanceSprite({ flipY: true }));
    expect(instanceSprite()).toMatchObject({ properties: { flipX: true, flipY: true }, overrideKeys: ["flipY"] });
  });

  it("waits for an in-flight save before renaming a Class used by that save", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID), actors: [createActor("hero", "Hero", { classId: "Hero" })],
    }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    const original = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(async function(this: ProjectService, kind, path, content, options) {
      if (path === MAIN_SCENE_FILE && !started) { started = true; await held; }
      return original.call(this, kind, path, content, options);
    });
    try {
      let saving!: Promise<SaveAllOutcome>;
      act(() => { saving = actions.saveAll(); });
      await waitFor(() => expect(started).toBe(true));
      let renaming!: ReturnType<DocumentActions["renameAsset"]>;
      act(() => { renaming = actions.renameAsset(asset.header.guid, "Champion"); });
      await act(async () => { release(); await saving; await renaming; });
      const saved = await actions.loadAssetDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
      expect(saved.actors.find(actor => actor.id === "hero")?.classId).toBe("Champion");
      expect(openScene(MAIN_SCENE_ID).actors.find(actor => actor.id === "hero")?.classId).toBe("Champion");
    } finally { release(); save.mockRestore(); }
  });

  it.each([true, false])("keeps a scene edit made while a Class rename writes its files (scene referenced the Class before: %s)", async (referencedBefore) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const before = referencedBefore ? ["hero"] : [];
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID), actors: before.map((id) => createActor(id, "Hero", { classId: "Hero" })),
    }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    const original = ProjectService.prototype.renameAsset;
    const rename = vi.spyOn(ProjectService.prototype, "renameAsset").mockImplementation(async function(this: ProjectService, ...args) {
      started = true;
      await held;
      return original.apply(this, args);
    });
    try {
      let renaming!: ReturnType<DocumentActions["renameAsset"]>;
      act(() => { renaming = actions.renameAsset(asset.header.guid, "Champion"); });
      await waitFor(() => expect(started).toBe(true));
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
        ...openScene(MAIN_SCENE_ID), actors: [...openScene(MAIN_SCENE_ID).actors, createActor("late", "Late Hero", { classId: "Hero" })],
      }));
      await act(async () => { release(); await renaming; });
    } finally { release(); rename.mockRestore(); }
    expect(openScene(MAIN_SCENE_ID).actors.map(({ id, classId }) => ({ id, classId })))
      .toEqual([...before, "late"].map((id) => ({ id, classId: "Champion" })));
    expect(documents().dirtyDocuments.some(doc => doc.id === MAIN_SCENE_ID)).toBe(true);
  });

  it("does not write back an asset the Content Browser deletes between two Save All writes", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const stats = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));
    await act(() => actions.applyAssetDocumentChange(documentId({ kind: "data-definition", path: stats.path }), {
      kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue: 10 }],
    }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    const original = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(async function(this: ProjectService, kind, path, content, options) {
      if (path === MAIN_SCENE_FILE && !started) { started = true; await held; }
      return original.call(this, kind, path, content, options);
    });
    try {
      let saving!: Promise<SaveAllOutcome>;
      act(() => { saving = actions.saveAll(); });
      await waitFor(() => expect(started).toBe(true));
      // As Content Browser Delete does: close the tab, then delete the file.
      act(() => actions.closeDocumentsForPaths([stats.path]));
      await act(() => registry.deleteAsset(stats.header.guid));
      await act(async () => { release(); await saving; });
    } finally { release(); save.mockRestore(); }
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    expect(await storage.exists(stats.path)).toBe(false);
    expect(documents().assetRegistry!.getByGuid(stats.header.guid)).toBeUndefined();
  });

  it("brings no file back for an asset deleted while its tab is still loading", async () => {
    const actions = await openProject();
    const stats = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let reading = false;
    const original = ProjectService.prototype.loadDocument;
    const load = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(async function(this: ProjectService, kind, path, options) {
      const content = await original.call(this, kind, path, options);
      if (path === stats.path) { reading = true; await held; }
      return content;
    });
    try {
      let opening!: Promise<unknown>;
      act(() => { opening = actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }).catch(() => undefined); });
      await waitFor(() => expect(reading).toBe(true));
      // As Content Browser Delete does.
      act(() => actions.closeDocumentsForPaths([stats.path]));
      await act(() => documents().assetRegistry!.deleteAsset(stats.header.guid));
      await act(async () => { release(); await opening; });
    } finally { release(); load.mockRestore(); }
    expect(documents().openDocuments.map((doc) => doc.ref.path)).not.toContain(stats.path);
  });

  it("leaves no copy at the old path when a Save All runs before the tab of an asset in a moved folder follows it", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    await act(async () => { await registry.createFolder("project", "Dest"); await registry.createFolder("project", "Box"); });
    const stats = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "Box", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));
    await act(() => actions.applyAssetDocumentChange(documentId({ kind: "data-definition", path: stats.path }), {
      kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue: 10 }],
    }));
    const movedPath = stats.path.replace("assets/Box", "assets/Dest/Box");
    // The Content Browser moves the files first, then its tabs.
    await act(() => registry.moveFolder("project", "Box", "Dest"));
    await act(() => actions.saveAll());
    act(() => actions.repathDocument("data-definition", stats.path, movedPath));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    expect(await storage.exists(stats.path)).toBe(false);
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect((await registry.readAssetDocument(stats.header.guid)).payload).toMatchObject({ fields: [{ name: "HP" }] });
    expect(documents().dirtyDocuments).toEqual([]);
  });

  it("writes a delete repair's Project Settings after a Save All already running", async () => {
    const actions = await openProject();
    const level = await createScene(actions, "Level");
    act(() => actions.updateProjectSettings({ startupSceneGuid: level.header.guid }));
    await act(() => actions.saveAll());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    const originalSave = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(async function(this: ProjectService, kind, path, content, options) {
      if (path === MAIN_SCENE_FILE && !started) { started = true; await held; }
      return originalSave.call(this, kind, path, content, options);
    });
    const startupScenes: Array<string | null | undefined> = [];
    const originalProject = ProjectService.prototype.saveProject;
    const project = vi.spyOn(ProjectService.prototype, "saveProject").mockImplementation(function(this: ProjectService, document, layouts) {
      startupScenes.push(document.settings.startupSceneGuid);
      return originalProject.call(this, document, layouts);
    });
    try {
      let saving!: Promise<SaveAllOutcome>;
      act(() => { saving = actions.saveAll(); });
      await waitFor(() => expect(started).toBe(true));
      await act(() => documents().assetRegistry!.deleteAsset(level.header.guid));
      let repairing!: Promise<void>;
      act(() => { repairing = actions.repairAfterAssetDelete(new Set([level.header.guid])); });
      // Time for a repair that does not wait to write its settings.
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
      await act(async () => { release(); await saving; await repairing; });
    } finally { release(); save.mockRestore(); project.mockRestore(); }
    expect(startupScenes).toEqual([level.header.guid, null]);
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const manifest = JSON.parse(await storage.readText(PROJECT_FILE)) as { settings: { startupSceneGuid?: string | null } };
    expect(manifest.settings.startupSceneGuid ?? null).toBeNull();
  });

  it.each(["Parent Class change", "Class replacement", "delete repair"] as const)("keeps an edit saved while a %s has read its file and not yet written it", async (operation) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const hero = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    const paint = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Paint" }));
    act(() => actions.noteAssetsCreated());
    const ref: DocumentRef = operation === "Parent Class change" ? { kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" } : sceneRef(MAIN_SCENE_FILE);
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const wall = createMeshComponent("mesh", "box");
    wall.properties.materialGuid = paint.header.guid;
    if (ref.kind === "scene") {
      await act(() => actions.applySceneChange(id, { ...openScene(id), actors: [{ ...createActor("hero", "Hero", { classId: "Hero" }), components: [wall] }] }));
      await act(() => actions.saveAll());
      await act(() => actions.applySceneChange(id, { ...openScene(id), actors: [{ ...openScene(id).actors[0]!, name: "Edited" }] }));
    } else {
      const graph = actions.getOpenDocuments().find((doc) => doc.id === id)!.content as SerializedGraph;
      await act(() => actions.applyGraphChange(id, { ...graph, members: [{ id: "speed", kind: "variable", name: "Edited", typeId: "float" }] }));
    }
    if (operation === "delete repair") await act(() => registry.deleteAsset(paint.header.guid));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let writing = false;
    const original = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(async function(this: ProjectService, kind, path, content, options) {
      if (path === ref.path && !writing) { writing = true; await held; }
      return original.call(this, kind, path, content, options);
    });
    try {
      let running!: Promise<unknown>;
      act(() => {
        running = operation === "Parent Class change" ? actions.reparentClassDocument(id, "Hero")
          : operation === "Class replacement" ? actions.replaceClassReferencesBeforeDelete([{ guid: hero.header.guid, classId: "Hero", replacement: null }], new Set([hero.header.guid]))
            : actions.repairAfterAssetDelete(new Set([paint.header.guid]));
      });
      await waitFor(() => expect(writing).toBe(true));
      let saving!: Promise<SaveAllOutcome>;
      act(() => { saving = actions.saveAll(); });
      // Time for a save that does not wait to write the edit.
      await act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
      await act(async () => { release(); await running; await saving; });
    } finally { release(); save.mockRestore(); }
    expect(documents().dirtyDocuments).toEqual([]);
    const stored = (await registry.readAssetDocument(registry.getByPath(ref.path)!.header.guid)).payload as unknown as SerializedScene & SerializedGraph;
    expect((ref.kind === "scene" ? stored.actors : stored.members!).map((entry) => entry.name)).toEqual(["Edited"]);
  });

  it.each([false, true])("refuses Class renames when a referring scene is locked by another user (open: %s)", async (keepOpen) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID), actors: [createActor("hero", "Hero", { classId: "Hero" })],
    }));
    await act(() => actions.saveAll());
    if (!keepOpen) act(() => actions.closeDocument(MAIN_SCENE_ID));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const sceneBytes = await storage.readBinary(MAIN_SCENE_FILE);
    const classBytes = await storage.readBinary(asset.path);
    const fake = new FakeLockProvider();
    fake.addTheirs(MAIN_SCENE_FILE, "Teammate");
    const hosts = await signedInHosts();
    await act(() => documents().sourceControl.configure({
      settings: MANUAL_SOURCE_CONTROL, projectKey: documents().projectGuid,
      platform: "electron", testMode: true, hosts, fake,
    }));
    // Source control sync pins the Source Control tab last while the mode is not Off.
    expect(documents().tabOrder.at(-1)).toBe(SOURCE_CONTROL_ID);
    await act(() => documents().sourceControl.refresh());
    await act(async () => { await expect(actions.renameAsset(asset.header.guid, "Champion")).rejects.toThrow("Locked by Teammate"); });
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(sceneBytes);
    expect(await storage.readBinary(asset.path)).toEqual(classBytes);
    expect(await storage.exists("assets/Champion.class.hasset")).toBe(false);
    expect(documents().assetRegistry!.getByGuid(asset.header.guid)?.path).toBe(asset.path);
    await act(() => documents().sourceControl.configure({
      settings: { ...MANUAL_SOURCE_CONTROL, mode: "off" }, projectKey: documents().projectGuid,
      platform: "electron", testMode: true, hosts, fake,
    }));
    expect(documents().tabOrder).not.toContain(SOURCE_CONTROL_ID);
  });

  it("refuses a Parent Class change of a Class someone else has locked, also after Edit Anyway", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const bytes = await storage.readBinary(BASIC_2D_CLASS_FILE);
    const fake = new FakeLockProvider();
    fake.addTheirs(BASIC_2D_CLASS_FILE, "Teammate");
    const hosts = await signedInHosts();
    await act(() => documents().sourceControl.configure({
      settings: MANUAL_SOURCE_CONTROL, projectKey: documents().projectGuid, platform: "electron", testMode: true, hosts, fake,
    }));
    await act(() => documents().sourceControl.refresh());
    act(() => documents().sourceControl.setEditAnyway(BASIC_2D_CLASS_FILE));
    // The tab itself can be edited now; the file cannot be written.
    const graph = actions.getOpenDocuments().find((doc) => doc.id === id)!.content as SerializedGraph;
    expect(await act(() => actions.applyGraphChange(id, { ...graph, members: [{ id: "speed", kind: "variable", name: "Speed", typeId: "float" }] }))).toBe(true);
    expect(await act(() => actions.reparentClassDocument(id, "Hero"))).toBe("Locked by Teammate. You can't save it until they release the lock.");
    expect(await storage.readBinary(BASIC_2D_CLASS_FILE)).toEqual(bytes);
    expect(documents().assetRegistry!.getByPath(BASIC_2D_CLASS_FILE)?.header.parentClass).toBe("Actor");
  });

  it("asks Lock on Edit for a Parent Class change, which is the Class's first edit, and not for a refused one", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero", parentClass: "Actor" }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const hosts = await signedInHosts();
    await act(() => documents().sourceControl.configure({
      settings: { ...MANUAL_SOURCE_CONTROL, lockOnEdit: "ask" }, projectKey: documents().projectGuid,
      platform: "electron", testMode: true, hosts, fake: new FakeLockProvider(),
    }));
    expect(await act(() => actions.reparentClassDocument(id, "Missing"))).not.toBeNull();
    expect(documents().sourceControl.lockPrompt).toEqual([]);
    expect(await act(() => actions.reparentClassDocument(id, "Hero"))).toBeNull();
    expect(documents().sourceControl.lockPrompt).toEqual([BASIC_2D_CLASS_FILE]);
  });

  it("refuses to rewrite a Scene someone else has locked when a Class or Material it uses is deleted", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const hero = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    const shiny = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Shiny" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.materialGuid = shiny.header.guid;
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, {
      ...openScene(MAIN_SCENE_ID),
      actors: [createActor("hero", "Hero", { classId: "Hero" }), { ...createActor("wall", "Wall"), components: [mesh] }],
    }));
    await act(() => actions.saveAll());
    act(() => actions.closeDocument(MAIN_SCENE_ID));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const sceneBytes = await storage.readBinary(MAIN_SCENE_FILE);
    const fake = new FakeLockProvider();
    fake.addTheirs(MAIN_SCENE_FILE, "Teammate");
    const hosts = await signedInHosts();
    await act(() => documents().sourceControl.configure({
      settings: MANUAL_SOURCE_CONTROL, projectKey: documents().projectGuid, platform: "electron", testMode: true, hosts, fake,
    }));
    await act(() => documents().sourceControl.refresh());
    // A Class delete's replacement is refused before any file changes, as a rename is.
    await act(async () => {
      await expect(actions.replaceClassReferencesBeforeDelete(
        [{ guid: hero.header.guid, classId: "Hero", replacement: null }], new Set([hero.header.guid]),
      )).rejects.toThrow(`${MAIN_SCENE_FILE}: Locked by Teammate`);
    });
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(sceneBytes);
    // After a Material delete the Scene keeps its reference and is reported.
    await act(() => registry.deleteAsset(shiny.header.guid));
    await act(async () => {
      await expect(actions.repairAfterAssetDelete(new Set([shiny.header.guid])))
        .rejects.toThrow(`References to the deleted assets remain in ${MAIN_SCENE_FILE}: Locked by Teammate`);
    });
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(sceneBytes);
  });

  it("finishes an admitted Save All including its bake writes before a file lock and defers later saves", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 5)));
    const authored = openScene(MAIN_SCENE_ID);
    let finishBake!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const waiting = new Promise<void>(resolve => { finishBake = resolve; });
    const unregister = registerNavBakeSaveFlush(async writer => {
      entered();
      await waiting;
      if (!writer) throw new Error("Save did not provide its admitted writer.");
      await writer.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([7, 3, 1]), authored as unknown as Record<string, unknown>);
    });
    let lease: ReturnType<DocumentActions["lockAuthoringWrites"]> | undefined;
    try {
      let saving!: Promise<SaveAllOutcome>;
      act(() => { saving = actions.saveAll(); });
      await started;
      lease = actions.lockAuthoringWrites("Simulation is preparing");
      expect(await actions.saveAll()).toBe("authoring-locked");
      await act(async () => { finishBake(); expect(await saving).toBe("saved"); });
      expect(await lease.ready).toBe(true);
      expect(documents().dirtyDocuments).toEqual([]);
      const stored = await actions.loadAssetDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
      expect(stored.actors[0]!.transform.position).toEqual(authored.actors[0]!.transform.position);
      expect(await actions.readAssetChunk(MAIN_SCENE_FILE, "navmesh")).toEqual(new Uint8Array([7, 3, 1]));
    } finally {
      finishBake?.();
      unregister();
      lease?.release();
    }
  });

  it("makes an explicit Save All during a commit wait for it, then save, never refusing it", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 7)));
    const authored = openScene(MAIN_SCENE_ID);
    // The provider's ProjectService, as Source Control's commit reaches it.
    const lockSpy = vi.spyOn(ProjectService.prototype, "lockAuthoringWrites");
    actions.lockAuthoringWrites("Finding the project service").release();
    const service = lockSpy.mock.contexts[0] as ProjectService;
    lockSpy.mockRestore();
    let saving!: Promise<SaveAllOutcome>;
    let settled = false;
    await service.withExclusiveWrites("Read-only while committing", async () => {
      act(() => { saving = actions.saveAll(); });
      void saving.then(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 30));
      // Waiting, not refused: nothing written yet, nothing reported, and the viewports keep drawing meanwhile.
      expect(settled).toBe(false);
      expect(documents().dirtyDocuments).not.toEqual([]);
      let framesHeld: boolean | null = null;
      subscribeEditorViewportFrameHold((held) => { framesHeld = held; })();
      expect(framesHeld).toBe(false);
    }, undefined, { queueWrites: true });
    await act(async () => { expect(await saving).toBe("saved"); });
    expect(documents().dirtyDocuments).toEqual([]);
    const stored = await actions.loadAssetDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(stored.actors[0]!.transform.position).toEqual(authored.actors[0]!.transform.position);
  });

  it("preserves authored content and existing Redo when authoring rejects edits and history actions", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const baseline = openScene(MAIN_SCENE_ID);
    const edited = movedScene(baseline, 2);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, edited));
    act(() => actions.undoActiveDocument());
    expect(documents().canRedoActiveDocument).toBe(true);
    const restored = openScene(MAIN_SCENE_ID);
    const revision = revisions().every;
    const settings = documents().projectDocument!.settings;
    let release!: () => void;
    act(() => { release = actions.lockAuthoring("Read-only during a session."); });
    expect(() => actions.closeDocument(MAIN_SCENE_ID)).toThrow("Read-only during a session.");
    expect(() => actions.closeDocumentsForPaths([MAIN_SCENE_FILE])).toThrow("Read-only during a session.");
    expect(() => actions.repathDocument("scene", MAIN_SCENE_FILE, "assets/Renamed.hasset")).toThrow("Read-only during a session.");
    expect(documents().canUndoActiveDocument).toBe(false);
    expect(documents().canRedoActiveDocument).toBe(false);
    await act(async () => {
      expect(await actions.applySceneChange(MAIN_SCENE_ID, movedScene(restored, 20))).toBe(false);
      actions.undoActiveDocument();
      actions.redoActiveDocument();
      actions.updateProjectSettings({ compileOnSave: !settings.compileOnSave });
      await actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]);
    });
    expect(openScene(MAIN_SCENE_ID)).toBe(restored);
    expect(revisions().every).toBe(revision);
    expect(documents().projectDocument!.settings).toBe(settings);
    act(release);
    expect(documents().canRedoActiveDocument).toBe(true);
    act(() => actions.redoActiveDocument());
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(edited.actors[0]!.transform.position);
    act(() => actions.undoActiveDocument());
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(baseline.actors[0]!.transform.position);
  });

  it("closes a tab whose file was deleted on disk when its external change is reloaded", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const load = vi.spyOn(ProjectService.prototype, "loadDocument").mockRejectedValue(new Error("File not found"));
    const exists = vi.spyOn(ProjectService.prototype, "documentExists").mockResolvedValue(false);
    try {
      await act(() => actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]));
      expect(documents().openDocuments.some((doc) => doc.id === MAIN_SCENE_ID)).toBe(false);
    } finally {
      load.mockRestore();
      exists.mockRestore();
    }
  });

  /** An open Scene and an open Data Definition, both saved; `changeOutside` is another app rewriting a file. */
  async function openSceneAndStats() {
    const actions = await openProject();
    const stats = await act(() => createProjectAsset({ registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const statsId = documentId({ kind: "data-definition", path: stats.path });
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));
    await act(() => actions.saveAll());
    const hp = (defaultValue: number) => ({ kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue }] });
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const outside = new ProjectService(storage);
    await outside.loadCurrentProject();
    /** A later file time than the editor's own write, without a timer (some callers fake them). */
    const nextFileTime = async () => {
      const from = Date.now();
      while (Date.now() - from < 5) await new Promise((resolve) => setImmediate(resolve));
    };
    const sceneOutside = async (dx: number) => {
      await nextFileTime();
      const moved = movedScene(await outside.loadDocument("scene", MAIN_SCENE_FILE) as SerializedScene, dx);
      await outside.saveDocument("scene", MAIN_SCENE_FILE, moved);
      return moved;
    };
    const statsOutside = async () => {
      await nextFileTime();
      await storage.writeBinary(stats.path, await storage.readBinary(stats.path));
    };
    const rescan = async () => {
      act(() => { for (const listener of folderWatch) listener(); });
      for (let i = 0; i < 500 && !documents().externalChangePrompt; i++) {
        await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
      }
    };
    return { actions, stats, statsId, hp, outside, sceneOutside, statsOutside, rescan };
  }

  it.each(["Reload From Disk", "Keep Edits"])("asks about the changed documents without unsaved edits after %s answers for the unsaved ones", async (answer) => {
    const { actions, stats, statsId, hp, sceneOutside, statsOutside, rescan } = await openSceneAndStats();
    await act(() => actions.applyAssetDocumentChange(statsId, hp(10)));
    const moved = await sceneOutside(5);
    await statsOutside();
    await rescan();
    expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [stats.path], cleanChangedPaths: [MAIN_SCENE_FILE] });

    if (answer === "Keep Edits") act(() => actions.dismissExternalChange());
    else await act(() => actions.confirmExternalChangeReloadDocs([stats.path]));
    expect(actions.getOpenDocuments().find((doc) => doc.id === statsId)!.dirty).toBe(answer === "Keep Edits");
    // The Scene still shows its old content, so it is asked about instead of being forgotten.
    expect(documents().externalChangePrompt).toEqual({ kind: "reload-clean", changedPaths: [MAIN_SCENE_FILE], dirtyChangedPaths: [], cleanChangedPaths: [MAIN_SCENE_FILE] });
    await act(() => actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]));
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(moved.actors[0]!.transform.position);
    expect(documents().externalChangePrompt).toBeNull();
  });

  it("reports a change outside the editor while a file the editor wrote during the rescan is being written again", async () => {
    const { actions, stats, statsId, hp, sceneOutside } = await openSceneAndStats();
    await sceneOutside(5);
    await act(() => actions.applyAssetDocumentChange(statsId, hp(10)));
    const readdir = OpfsStorageAdapter.prototype.readdir;
    let scanned!: () => void, scanning = false;
    const held = new Promise<void>((resolve) => { scanned = resolve; });
    vi.spyOn(OpfsStorageAdapter.prototype, "readdir").mockImplementation(async function (this: OpfsStorageAdapter, path) {
      if (path === "assets" && !scanning) { scanning = true; await held; }
      return readdir.call(this, path);
    });
    act(() => { for (const listener of folderWatch) listener(); });
    await act(() => vi.waitFor(() => expect(scanning).toBe(true)));
    await act(() => actions.saveAll());
    const readRange = OpfsStorageAdapter.prototype.readBinaryRange;
    vi.spyOn(OpfsStorageAdapter.prototype, "readBinaryRange").mockImplementation(async function (this: OpfsStorageAdapter, ...args) {
      if (args[0] === stats.path) throw new SourceRevisionChangedError(`Source revision changed: ${stats.path}`);
      return readRange.apply(this, args);
    });
    scanned();
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-clean", cleanChangedPaths: [MAIN_SCENE_FILE] }));
    vi.restoreAllMocks();
  });

  it("reports a change outside the editor at the next rescan when storage failed the first", async () => {
    const { sceneOutside } = await openSceneAndStats();
    await sceneOutside(5);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failed = vi.spyOn(OpfsStorageAdapter.prototype, "readdir").mockRejectedValue(new Error("The disk is busy."));
    act(() => { for (const listener of folderWatch) listener(); });
    await act(() => vi.waitFor(() => expect(warned).toHaveBeenCalled()));
    failed.mockRestore();
    act(() => { for (const listener of folderWatch) listener(); });
    await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-clean", cleanChangedPaths: [MAIN_SCENE_FILE] }));
    warned.mockRestore();
  });

  it("keeps asking about a changed document when a lock that came and went kept it from being reloaded", async () => {
    const { actions, sceneOutside, rescan } = await openSceneAndStats();
    const moved = await sceneOutside(5);
    await rescan();
    const asked = documents().externalChangePrompt;
    expect(asked).toMatchObject({ kind: "reload-clean", cleanChangedPaths: [MAIN_SCENE_FILE] });
    await act(async () => {
      const reload = actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]);
      actions.lockAuthoring("Read-only during a session.")();
      expect(await reload).toBeNull();
    });
    expect(documents().externalChangePrompt).toEqual(asked);
    await act(() => actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]));
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(moved.actors[0]!.transform.position);
    expect(documents().externalChangePrompt).toBeNull();
  });

  it.each(["Reload From Disk", "Keep Edits"])("still asks about a changed document a later rescan did not find again, answered with %s", async (answer) => {
    const { actions, stats, statsId, hp, sceneOutside, statsOutside, rescan } = await openSceneAndStats();
    await act(() => actions.applyAssetDocumentChange(statsId, hp(10)));
    await statsOutside();
    await rescan();
    expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [stats.path], cleanChangedPaths: [] });

    // Another app writes the Scene while the prompt is open; the folder watch rescans.
    const moved = await sceneOutside(5);
    act(() => { for (const listener of folderWatch) listener(); });
    await waitFor(() => expect(documents().externalChangePrompt?.changedPaths).toContain(MAIN_SCENE_FILE));
    expect(documents().externalChangePrompt).toEqual({
      kind: "dirty-disk", changedPaths: [stats.path, MAIN_SCENE_FILE], dirtyChangedPaths: [stats.path], cleanChangedPaths: [MAIN_SCENE_FILE],
    });

    if (answer === "Keep Edits") act(() => actions.dismissExternalChange());
    else await act(() => actions.confirmExternalChangeReloadDocs([stats.path]));
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-clean", cleanChangedPaths: [MAIN_SCENE_FILE] });
    await act(() => actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]));
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(moved.actors[0]!.transform.position);
    expect(documents().externalChangePrompt).toBeNull();

    // Answered, a file is asked about again only when it changes again.
    await sceneOutside(5);
    await rescan();
    expect(documents().externalChangePrompt).toEqual({ kind: "reload-clean", changedPaths: [MAIN_SCENE_FILE], dirtyChangedPaths: [], cleanChangedPaths: [MAIN_SCENE_FILE] });
  });

  it("keeps an unanswered Reload Project when a later rescan finds one changed document", async () => {
    const { actions, outside, sceneOutside, rescan } = await openSceneAndStats();
    const { document, layouts } = await outside.loadCurrentProject();
    await outside.saveProject({ ...document, metadata: { ...document.metadata, version: "9.9" } }, layouts);
    await rescan();
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-project" });
    const moved = await sceneOutside(5);
    act(() => { for (const listener of folderWatch) listener(); });
    await waitFor(() => expect(documents().externalChangePrompt?.changedPaths).toContain(MAIN_SCENE_FILE));
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-project" });

    await act(() => actions.confirmExternalChangeReloadProject());
    expect(documents().projectDocument?.metadata.version).toBe("9.9");
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(moved.actors[0]!.transform.position);
    expect(documents().externalChangePrompt).toBeNull();
  });

  it("says why Reload Project could not read project.json, keeps the project as it was, and reloads it once the file is repaired", async () => {
    const { actions, stats, statsId, hp, rescan } = await openSceneAndStats();
    await act(() => actions.applyAssetDocumentChange(statsId, hp(10)));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const good = await storage.readText(PROJECT_FILE);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await storage.writeText(PROJECT_FILE, good.slice(0, 40));
    await rescan();
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-project" });
    const before = documents().projectDocument;

    await act(async () => {
      expect(await actions.confirmExternalChangeReloadProject()).toMatch(/^The project could not be read: .*JSON/);
    });
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-project", error: expect.stringMatching(/^The project could not be read: .*JSON/) });
    expect(documents().projectDocument).toBe(before);
    expect(actions.getOpenDocuments().find((doc) => doc.id === statsId)).toMatchObject({ content: hp(10), dirty: true });
    expect(documents().assetRegistry!.getByPath(stats.path)).toBeDefined();

    await storage.writeText(PROJECT_FILE, good);
    await act(() => actions.confirmExternalChangeReloadProject());
    expect(documents().projectDocument).not.toBe(before);
    expect(documents().externalChangePrompt).toBeNull();
    expect(await act(() => actions.saveAll())).toBe("saved");
  });

  it("keeps documents with unsaved edits on Reload Project, and asks about the one whose file changed", async () => {
    const { actions, statsId, hp, outside, sceneOutside, rescan } = await openSceneAndStats();
    await act(() => actions.applyAssetDocumentChange(statsId, hp(10)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
    const edited = openScene(MAIN_SCENE_ID);
    await sceneOutside(5);
    const { document, layouts } = await outside.loadCurrentProject();
    await outside.saveProject({ ...document, metadata: { ...document.metadata, version: "9.9" } }, layouts);
    await rescan();
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-project", dirtyChangedPaths: [MAIN_SCENE_FILE] });

    await act(() => actions.confirmExternalChangeReloadProject());
    expect(documents().projectDocument?.metadata.version).toBe("9.9");
    // Stats did not change on disk: its edit stays, with its history.
    expect(actions.getOpenDocuments().find((doc) => doc.id === statsId)).toMatchObject({ content: hp(10), dirty: true });
    // The Scene did: the edit stays until File Changed on Disk is answered.
    expect(openScene(MAIN_SCENE_ID)).toBe(edited);
    expect(documents().canUndoActiveDocument).toBe(true);
    expect(documents().externalChangePrompt).toEqual({ kind: "dirty-disk", changedPaths: [MAIN_SCENE_FILE], dirtyChangedPaths: [MAIN_SCENE_FILE], cleanChangedPaths: [] });
  });

  it("holds Auto-Save while File Changed on Disk is open, so Reload From Disk still finds the other app's file", async () => {
    const { actions, outside, sceneOutside, rescan } = await openSceneAndStats();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      const moved = await sceneOutside(5);
      await rescan();
      expect(documents().externalChangePrompt).toMatchObject({ kind: "dirty-disk", dirtyChangedPaths: [MAIN_SCENE_FILE] });
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      expect(((await outside.loadDocument("scene", MAIN_SCENE_FILE)) as SerializedScene).actors[0]!.transform.position)
        .toEqual(moved.actors[0]!.transform.position);

      // Keep Edits: the edit saves a fresh interval later.
      act(() => actions.dismissExternalChange());
      await act(() => vi.advanceTimersByTimeAsync(119_000));
      expect(documents().autoSaveStatus).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores an external reload that crosses an authoring lease even when it finishes after release", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const stored = openScene(MAIN_SCENE_ID);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(stored, 4)));
    const authored = openScene(MAIN_SCENE_ID);
    let finishRead!: (content: Awaited<ReturnType<ProjectService["loadDocument"]>>) => void;
    const original = ProjectService.prototype.loadDocument;
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(function (this: ProjectService, kind, path) {
      if (kind === "scene" && path === MAIN_SCENE_FILE) {
        return new Promise<Awaited<ReturnType<ProjectService["loadDocument"]>>>(resolve => { finishRead = resolve; });
      }
      return original.call(this, kind, path);
    });
    try {
      let pending!: Promise<string[] | null>;
      act(() => { pending = actions.confirmExternalChangeReloadDocs([MAIN_SCENE_FILE]); });
      await waitFor(() => expect(finishRead).toBeTypeOf("function"));
      act(() => {
        const release = actions.lockAuthoring("Read-only during a session.");
        release();
      });
      await act(async () => {
        finishRead(stored);
        expect(await pending).toBeNull();
      });
      expect(openScene(MAIN_SCENE_ID)).toBe(authored);
      expect(documents().canUndoActiveDocument).toBe(true);
      act(() => actions.undoActiveDocument());
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(stored.actors[0]!.transform.position);
    } finally {
      read.mockRestore();
    }
  });

  it("asks the Git sync for no status when a remount only re-read the files, and still for a new asset", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry;
    const noteSaved = vi.spyOn(SourceControlSyncService.prototype, "noteSaved");
    try {
      // Coming back to the app rescans the project; the foreground refresh reads the status itself.
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
      await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
      await act(async () => { await Promise.resolve(); });
      // A pull's reload: the pull read the status after writing.
      let release!: () => void;
      act(() => { release = actions.lockAuthoring("Read-only while pulling"); });
      await act(() => actions.applyPulledChanges([MAIN_SCENE_FILE], { lock: actions.getAuthoringLock(), release }));
      expect(noteSaved).not.toHaveBeenCalled();
      // The remount after an import follows the editor's own writes.
      await act(() => actions.refreshAssetRegistry());
      expect(noteSaved).toHaveBeenCalledTimes(1);
      await createScene(actions, "Second");
      expect(noteSaved).toHaveBeenCalledTimes(2);
    } finally {
      noteSaved.mockRestore();
    }
  });

  it("offers no Reload From Disk on returning to the app for a reverb bake the editor wrote into the open clean Scene", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    expect(documents().openDocuments.find((doc) => doc.id === MAIN_SCENE_ID)!.dirty).toBe(false);
    // The background bake finishes a moment after the save.
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    const payload = openScene(MAIN_SCENE_ID) as unknown as Record<string, unknown>;
    await act(() => actions.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([3, 1]), payload));
    expect(await actions.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toEqual(new Uint8Array([3, 1]));

    const registry = documents().assetRegistry;
    act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
    act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
    await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(documents().externalChangePrompt).toBeNull();
  });

  it("offers no Reload Project on returning to the app after importing and enabling a plugin with many assets", async () => {
    // A plugin with eight assets, off by default, as another project exports it.
    const source = new MemoryStorageAdapter("documents");
    await source.openDocumentsProject("Source.hproject");
    const exporter = new ProjectService(source);
    await exporter.loadCurrentProject();
    await writeProjectPlugin(source, "pack", createDefaultPluginSettings({ pluginGuid: "pack-guid", displayName: "Pack" }));
    for (let index = 0; index < 8; index += 1) {
      await source.writeBinary(`plugins/pack/assets/Rain${index}.material.hasset`, await encodeAssetDocument({ type: "Material", name: `Rain${index}`, guid: `rain-${index}`, version: 1, payload: {} }));
    }
    await exporter.remountRegistry();
    const zip = await exporter.exportPlugin("pack-guid");
    await exporter.closeProject();

    const actions = await openProject();
    // What Engine Settings > Engine Plugins' Project Only does for a plugin the project does not have yet.
    await act(async () => {
      expect((await actions.importPlugin(zip)).status).toBe("imported");
      await actions.applyPluginOverrides({ "pack-guid": { enabled: true } });
    });
    expect(documents().assetRegistry!.list({ rootId: "plugin:pack-guid" })).toHaveLength(8);

    const registry = documents().assetRegistry;
    act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
    act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
    await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(documents().externalChangePrompt).toBeNull();
  });

  it("offers no File Changed on Disk when the folder watch reports the editor's own navmesh bake of the open Scene, yet still for another app's change", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const payload = openScene(MAIN_SCENE_ID) as unknown as Record<string, unknown>;
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    await act(() => actions.withSceneWrite((writer) => writer.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([4, 2]), payload)));
    expect(await actions.readAssetChunk(MAIN_SCENE_FILE, "navmesh")).toEqual(new Uint8Array([4, 2]));
    /** What the watch's `project:changed` does: the same rescan as returning to the app. */
    const watchReports = async () => {
      const registry = documents().assetRegistry;
      act(() => { for (const listener of folderWatch) listener(); });
      await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    expect(folderWatch.size).toBe(1);
    await watchReports();
    expect(documents().externalChangePrompt).toBeNull();

    // Another app rewrites the Scene.
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    await storage.writeBinary(MAIN_SCENE_FILE, await storage.readBinary(MAIN_SCENE_FILE));
    await watchReports();
    expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-clean", cleanChangedPaths: [MAIN_SCENE_FILE] });
  });

  it.each(["while the files are scanned", "after the scan"])("reports another app's change when a Save All runs beside the rescan and ends %s, and not the save's own file", async (ends) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const stats = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));
    await act(() => actions.saveAll());
    await act(() => actions.applyAssetDocumentChange(documentId({ kind: "data-definition", path: stats.path }), {
      kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue: 10 }],
    }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    await storage.writeBinary(MAIN_SCENE_FILE, await storage.readBinary(MAIN_SCENE_FILE));

    const gate = () => {
      let open!: () => void;
      const held = new Promise<void>((resolve) => { open = resolve; });
      return { open, held, reached: false };
    };
    const scan = gate();
    const write = gate();
    // The new catalog holds every file as the scan found it, the Stats of before the save included.
    const originalMount = AssetRegistry.prototype.mountRoot;
    const mount = vi.spyOn(AssetRegistry.prototype, "mountRoot").mockImplementation(async function(this: AssetRegistry, root) {
      await originalMount.call(this, root);
      if (root.kind === "project" && !scan.reached) { scan.reached = true; await scan.held; }
    });
    const originalSave = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(async function(this: ProjectService, kind, path, content, options) {
      if (path === stats.path && !write.reached) { write.reached = true; await write.held; }
      return originalSave.call(this, kind, path, content, options);
    });
    try {
      act(() => { for (const listener of folderWatch) listener(); });
      await waitFor(() => expect(scan.reached).toBe(true));
      let saving!: Promise<SaveAllOutcome>;
      act(() => { saving = actions.saveAll(); });
      await waitFor(() => expect(write.reached).toBe(true));
      if (ends === "after the scan") {
        await act(async () => { scan.open(); await new Promise((resolve) => setTimeout(resolve, 20)); });
        await act(async () => { write.open(); await saving; });
      } else {
        await act(async () => { write.open(); await saving; });
        act(() => scan.open());
      }
      await waitFor(() => expect(documents().externalChangePrompt).toMatchObject({ kind: "reload-clean", changedPaths: [MAIN_SCENE_FILE], cleanChangedPaths: [MAIN_SCENE_FILE] }));
    } finally { scan.open(); write.open(); mount.mockRestore(); save.mockRestore(); }
  });

  describe("after a pull", () => {
    /** Main as another Git client writes it into the folder: what a pull's checkout does. */
    async function pullChangesMain(): Promise<SerializedScene> {
      const storage = new OpfsStorageAdapter();
      await storage.openDocumentsProject("Stable");
      const other = new ProjectService(storage);
      await other.loadCurrentProject();
      const changed = movedScene((await other.loadDocument("scene", MAIN_SCENE_FILE)) as SerializedScene, 7);
      await other.saveDocument("scene", MAIN_SCENE_FILE, changed);
      await other.closeProject();
      return changed;
    }

    /** The pull flow's hold: documents read-only from the pull until its reload. */
    function holdForPull(actions: DocumentActions) {
      let release!: () => void;
      act(() => { release = actions.lockAuthoring("Read-only while pulling"); });
      return { lock: actions.getAuthoringLock(), release };
    }

    it("reloads a pulled Scene under the pull's own read-only hold, then releases it", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const pulled = await pullChangesMain();
      const hold = holdForPull(actions);
      await act(() => actions.applyPulledChanges([MAIN_SCENE_FILE], hold));
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(pulled.actors[0]!.transform.position);
      expect(documents().openDocuments.find((doc) => doc.id === MAIN_SCENE_ID)!.dirty).toBe(false);
      expect(actions.getAuthoringLock().readOnly).toBe(false);
      expect(documents().externalChangePrompt).toBeNull();
    });

    it("reloads the whole project under the hold when the pull changed project.json, then releases it", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const storage = new OpfsStorageAdapter();
      await storage.openDocumentsProject("Stable");
      const other = new ProjectService(storage);
      const { document, layouts } = await other.loadCurrentProject();
      const changed = movedScene((await other.loadDocument("scene", MAIN_SCENE_FILE)) as SerializedScene, 5);
      await other.saveDocument("scene", MAIN_SCENE_FILE, changed);
      await other.saveProject({ ...document, metadata: { ...document.metadata, version: "9.9" } }, layouts);
      await other.closeProject();
      const hold = holdForPull(actions);
      await act(() => actions.applyPulledChanges([PROJECT_FILE, MAIN_SCENE_FILE], hold));
      expect(documents().projectDocument?.metadata.version).toBe("9.9");
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(changed.actors[0]!.transform.position);
      expect(actions.getAuthoringLock().readOnly).toBe(false);
      expect(documents().externalChangePrompt).toBeNull();
    });

    it("never replaces a document with unsaved edits when project.json changed, and leaves the project reload to the prompt", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const stored = openScene(MAIN_SCENE_ID);
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(stored, 4)));
      const edited = openScene(MAIN_SCENE_ID);
      // Only project.json changes on disk (another branch's settings, a revert of it).
      const storage = new OpfsStorageAdapter();
      await storage.openDocumentsProject("Stable");
      const other = new ProjectService(storage);
      const { document, layouts } = await other.loadCurrentProject();
      await other.saveProject({ ...document, metadata: { ...document.metadata, version: "9.9" } }, layouts);
      await other.closeProject();
      const hold = holdForPull(actions);
      await act(() => actions.applyPulledChanges([PROJECT_FILE], hold));
      // The unsaved edit and its history stay; the user decides about the reload.
      expect(openScene(MAIN_SCENE_ID)).toBe(edited);
      expect(documents().openDocuments.find((doc) => doc.id === MAIN_SCENE_ID)!.dirty).toBe(true);
      expect(documents().canUndoActiveDocument).toBe(true);
      expect(documents().projectDocument?.metadata.version).not.toBe("9.9");
      expect(documents().externalChangePrompt?.kind).toBe("reload-project");
      expect(actions.getAuthoringLock().readOnly).toBe(false);
    });

    it("keeps unsaved Project Settings when project.json changed, leaving the project reload to the prompt", async () => {
      const actions = await openProject();
      const compileOnSave = documents().projectDocument!.settings.compileOnSave;
      act(() => actions.updateProjectSettings({ compileOnSave: !compileOnSave }));
      expect(documents().projectDirty).toBe(true);
      const storage = new OpfsStorageAdapter();
      await storage.openDocumentsProject("Stable");
      const other = new ProjectService(storage);
      const { document, layouts } = await other.loadCurrentProject();
      await other.saveProject({ ...document, metadata: { ...document.metadata, version: "9.9" } }, layouts);
      await other.closeProject();
      const hold = holdForPull(actions);
      await act(() => actions.applyPulledChanges([PROJECT_FILE], hold));
      expect(documents().projectDocument!.settings.compileOnSave).toBe(!compileOnSave);
      expect(documents().projectDocument!.metadata.version).not.toBe("9.9");
      expect(documents().projectDirty).toBe(true);
      expect(documents().externalChangePrompt?.kind).toBe("reload-project");
      expect(actions.getAuthoringLock().readOnly).toBe(false);
    });

    it("reloads the pulled Scene even when a foreground rescan during the pull already took its new time", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const pulled = await pullChangesMain();
      // Back from another app while the pull's transfer still runs.
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
      await waitFor(() => expect(documents().externalChangePrompt?.cleanChangedPaths).toEqual([MAIN_SCENE_FILE]));
      const hold = holdForPull(actions);
      await act(() => actions.applyPulledChanges([MAIN_SCENE_FILE], hold));
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(pulled.actors[0]!.transform.position);
    });

    it("asks Lock on Edit again for a file a pull or another app changed", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const hosts = await signedInHosts();
      await act(() => documents().sourceControl.configure({
        settings: { ...MANUAL_SOURCE_CONTROL, lockOnEdit: "ask" }, projectKey: documents().projectGuid,
        platform: "electron", testMode: true, hosts, fake: new FakeLockProvider(),
      }));
      const asked = async () => {
        await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
        const paths = documents().sourceControl.lockPrompt;
        await act(() => documents().sourceControl.answerLockPrompt(paths, false));
        return paths;
      };
      expect(await asked()).toEqual([MAIN_SCENE_FILE]);
      expect(await asked()).toEqual([]);
      await act(() => actions.saveAll());

      await pullChangesMain();
      await act(() => actions.applyPulledChanges([MAIN_SCENE_FILE], holdForPull(actions)));
      expect(await asked()).toEqual([MAIN_SCENE_FILE]);
      await act(() => actions.saveAll());

      // Another app changes it; coming back to the editor rescans the project.
      await pullChangesMain();
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
      await waitFor(() => expect(documents().externalChangePrompt?.cleanChangedPaths).toEqual([MAIN_SCENE_FILE]));
      expect(await asked()).toEqual([MAIN_SCENE_FILE]);
    });

    /** project.json on disk as another Git client wrote it, with Project Settings' version `version`. */
    async function pullChangesProjectVersion(version: string) {
      const storage = new OpfsStorageAdapter();
      await storage.openDocumentsProject("Stable");
      const other = new ProjectService(storage);
      const { document, layouts } = await other.loadCurrentProject();
      await other.saveProject({ ...document, metadata: { ...document.metadata, version } }, layouts);
      await other.closeProject();
    }

    async function projectVersionOnDisk(): Promise<string> {
      const storage = new OpfsStorageAdapter();
      await storage.openDocumentsProject("Stable");
      return (JSON.parse(await storage.readText(PROJECT_FILE)) as { metadata: { version: string } }).metadata.version;
    }

    it("holds a pulled Scene it could not read, names it, refuses Save All, and loads it when retried", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const before = firstActorPosition(MAIN_SCENE_ID);
      const pulled = await pullChangesMain();
      const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockRejectedValue(new Error("Storage unavailable"));
      let failure: PulledReloadFailure | null;
      try {
        failure = await act(() => actions.applyPulledChanges([MAIN_SCENE_FILE], holdForPull(actions)));
      } finally {
        read.mockRestore();
      }
      expect(failure).toMatchObject({ files: [{ path: MAIN_SCENE_FILE, reason: "could not be read: Storage unavailable" }], message: null });
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(before);
      // The old content can be neither edited nor saved over the pulled file.
      expect(actions.getAuthoringLock()).toMatchObject({ readOnly: true, reason: "Read-only until the changed files are reloaded" });
      expect(await act(() => actions.saveAll())).toBe("authoring-locked");

      const retried = await act(() => actions.applyPulledChanges(failure!.files.map((file) => file.path), failure!));
      expect(retried).toBeNull();
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(pulled.actors[0]!.transform.position);
      expect(actions.getAuthoringLock().readOnly).toBe(false);
    });

    it("never lets Save All write the old Project Settings over a pulled project.json the reload could not load", async () => {
      const actions = await openProject();
      await pullChangesProjectVersion("9.9");
      const load = vi.spyOn(ProjectService.prototype, "loadCurrentProject").mockRejectedValueOnce(new Error("Storage unavailable"));
      let failure: PulledReloadFailure | null;
      try {
        failure = await act(() => actions.applyPulledChanges([PROJECT_FILE], holdForPull(actions)));
      } finally {
        load.mockRestore();
      }
      expect(failure).toMatchObject({ files: [{ path: PROJECT_FILE, reason: "was not loaded because the reload stopped: Storage unavailable" }], message: "Storage unavailable" });
      expect(documents().projectDocument!.metadata.version).not.toBe("9.9");
      expect(await act(() => actions.saveAll())).toBe("authoring-locked");
      expect(await projectVersionOnDisk()).toBe("9.9");

      expect(await act(() => actions.applyPulledChanges(failure!.files.map((file) => file.path), failure!))).toBeNull();
      expect(documents().projectDocument!.metadata.version).toBe("9.9");
      expect(actions.getAuthoringLock().readOnly).toBe(false);
    });

    it("leaves a pulled change it could not reload for the next foreground rescan", async () => {
      const actions = await openProject();
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      const before = firstActorPosition(MAIN_SCENE_ID);
      await pullChangesMain();
      const hold = holdForPull(actions);
      // Another owner takes the documents while the pull runs.
      let releaseOther!: () => void;
      act(() => { releaseOther = actions.lockAuthoring("Read-only during Simulation Play"); });
      await act(() => actions.applyPulledChanges([MAIN_SCENE_FILE], hold));
      expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(before);
      act(() => {
        releaseOther();
        hold.release();
      });
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: false } })); });
      act(() => { window.dispatchEvent(new CustomEvent("haptic:appstate", { detail: { isActive: true } })); });
      await waitFor(() => expect(documents().externalChangePrompt?.cleanChangedPaths).toEqual([MAIN_SCENE_FILE]));
    });
  });

  it("awaits a session transition owner before closing a scene and preserves the project when Stop is refused", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const original = openScene(MAIN_SCENE_ID);
    let resolve!: (allowed: boolean) => void;
    const unregister = actions.registerBeforeTransition(() => new Promise<boolean>(done => { resolve = done; }));
    act(() => actions.closeDocument(MAIN_SCENE_ID));
    expect(openScene(MAIN_SCENE_ID)).toBe(original);
    await act(async () => { resolve(false); await Promise.resolve(); });
    expect(openScene(MAIN_SCENE_ID)).toBe(original);
    let closing!: Promise<boolean>;
    act(() => { closing = actions.forceCloseProject(); });
    await act(async () => { resolve(false); expect(await closing).toBe(false); });
    expect(seen.route).toBe("editor");
    expect(openScene(MAIN_SCENE_ID)).toBe(original);
    act(() => actions.closeDocument(MAIN_SCENE_ID));
    await act(async () => { resolve(true); await Promise.resolve(); });
    expect(documents().openDocuments.some(doc => doc.id === MAIN_SCENE_ID)).toBe(false);
    unregister();
  });

  it("loads a restored cold document before replaying its recovery journal", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const original = openScene(MAIN_SCENE_ID);
    const recovered = movedScene(original, 7);
    await act(() => actions.saveAll());
    const guid = documents().projectGuid!;
    const listed = documents().listedProjects.find(project => project.label === "Stable")!;
    await act(() => actions.forceCloseProject());

    // Simulate an edit persisted by crash recovery, after the last saved layout.
    const derived = await createDerivedStorage();
    await appendJournalLines(derived, guid, [JSON.stringify({
      v: 1, docId: MAIN_SCENE_ID, at: new Date().toISOString(),
      command: commandToJournalPayload(new SetActorTransformCommand(
        original.actors[0]!.id, original.actors[0]!.transform, recovered.actors[0]!.transform,
      )),
    }), serializeJournalLine(journalCheckpointLine("material:assets/Never.material.hasset", {}, new Date().toISOString()))]);
    await act(() => actions.openListedProject(listed));
    expect(documents().openDocuments.find(doc => doc.id === MAIN_SCENE_ID)?.content).toBeNull();
    expect(documents().recoveryAvailable).toBe(true);
    // The Scene by its name; an asset that was never saved has nothing to be restored to.
    expect(documents().recoveryDocuments).toEqual([openSceneLabel()]);
    act(() => actions.keepRecovery());
    await waitFor(() => expect(openScene(MAIN_SCENE_ID).actors[0]!.transform.position).toEqual(recovered.actors[0]!.transform.position));
    expect(documents().dirtyDocuments.map(doc => doc.id)).toContain(MAIN_SCENE_ID);
    expect(documents().recoveryAvailable).toBe(false);
  });

  /** Reopens "Stable" with a Material tab restored but not yet read. */
  async function reopenWithRestoredMaterialTab(actions: DocumentActions) {
    const registry = documents().assetRegistry!;
    const asset = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Shiny" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument({ kind: "material", path: asset.path, label: "Shiny Material" }));
    await act(() => actions.saveAll());
    const listed = documents().listedProjects.find(project => project.label === "Stable")!;
    await act(() => actions.forceCloseProject());
    await act(() => actions.openListedProject(listed));
    const id = documentId({ kind: "material", path: asset.path });
    expect(documents().openDocuments.find(doc => doc.id === id)?.content).toBeNull();
    return { asset, id };
  }

  it("reports a restored tab whose asset cannot be read when the tab is selected", async () => {
    const actions = await openProject();
    const { asset, id } = await reopenWithRestoredMaterialTab(actions);
    const realLoad = ProjectService.prototype.loadDocument;
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(async function(this: ProjectService, kind, path, options) {
      if (path === asset.path) throw new Error("The Material could not be decoded.");
      return realLoad.call(this, kind, path, options);
    });
    try {
      act(() => actions.setActiveDocument(id));
      expect((await screen.findByTestId("document-open-error")).textContent).toContain("The Material could not be decoded.");
    } finally { read.mockRestore(); }
    fireEvent.click(screen.getByTestId("document-open-error-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("document-open-error")).toBeNull());
  });

  it("reports nothing for a restored tab closed while its first read is pending", async () => {
    const actions = await openProject();
    const { asset, id } = await reopenWithRestoredMaterialTab(actions);
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let started = false;
    let settled = false;
    const realLoad = ProjectService.prototype.loadDocument;
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(async function(this: ProjectService, kind, path, options) {
      if (path !== asset.path) return realLoad.call(this, kind, path, options);
      started = true;
      try {
        await held;
        return await realLoad.call(this, kind, path, options);
      } finally { settled = true; }
    });
    try {
      act(() => actions.setActiveDocument(id));
      await waitFor(() => expect(started).toBe(true));
      act(() => actions.closeDocument(id));
      release();
      await waitFor(() => expect(settled).toBe(true));
      // A macrotask: the rejection has reached the provider and any dialog has rendered.
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    } finally { release(); read.mockRestore(); }
    expect(documents().openDocuments.some(doc => doc.id === id)).toBe(false);
    expect(screen.queryByTestId("document-open-error")).toBeNull();
  });

  /** Reopens "Stable" after a session that never saved `name`, with its edit in the journal. */
  async function reopenAfterUnsavedSession(actions: DocumentActions, name: string) {
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const original = openScene(MAIN_SCENE_ID);
    const guid = documents().projectGuid!;
    const listed = documents().listedProjects.find(project => project.label === "Stable")!;
    await act(() => actions.forceCloseProject());
    const derived = await createDerivedStorage();
    const unsaved = serializeJournalLine({
      v: 1, docId: MAIN_SCENE_ID, at: new Date().toISOString(),
      command: commandToJournalPayload(new SetSceneNameCommand(original.name, name)),
    });
    await appendJournalLines(derived, guid, [unsaved]);
    const reopen = async () => {
      await act(() => actions.openListedProject(listed));
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    };
    await reopen();
    return { derived, guid, original, unsaved, reopen };
  }

  const settleJournal = () => act(() => new Promise((resolve) => setTimeout(resolve, JOURNAL_FLUSH_DELAY_MS * 2)));

  it("writes nothing while the recovery choice is open, keeps the offer through a close, and replays onto the original saved file", async () => {
    const actions = await openProject();
    const { derived, guid, original, unsaved, reopen } = await reopenAfterUnsavedSession(actions, "Recovered Name");
    expect(documents().recoveryAvailable).toBe(true);
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const savedBytes = await storage.readBinary(MAIN_SCENE_FILE);

    // An open-time automatic update (as a Prefab sync makes) leaves the Scene dirty: neither Save All nor Auto-Save writes it.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 5)));
      expect(await act(() => actions.saveAll())).toBe("recovery-pending");
      await act(() => vi.advanceTimersByTimeAsync(240_000));
    } finally {
      vi.useRealTimers();
    }
    expect(documents().autoSaveStatus).toBeNull();
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(savedBytes);

    // Closing without the choice keeps the offer: it returns on reopen, and the file is still the original.
    await act(() => actions.forceCloseProject());
    expect(await readJournalLines(derived, guid)).toContain(unsaved);
    await reopen();
    expect(documents().recoveryAvailable).toBe(true);
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(savedBytes);

    // The last session's rename is never replayed onto an edit made since this open: Recover asks first.
    const saved = openScene(MAIN_SCENE_ID);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(saved, 2)));
    act(() => actions.keepRecovery());
    await waitFor(() => expect(documents().recoveryNotice).toEqual({ kind: "changed", documents: [openSceneLabel()] }));
    expect(documents().recoveryAvailable).toBe(true);
    expect(openScene(MAIN_SCENE_ID).actors[0]!.transform.position[0]).toBe(saved.actors[0]!.transform.position[0] + 2);

    // Confirmed, the rename replays onto the original saved file, replacing what changed since opening.
    act(() => actions.keepRecovery({ replaceChanged: true }));
    await waitFor(() => expect(documents().recoveryAvailable).toBe(false));
    expect(documents().recoveryNotice).toBeNull();
    const recovered = openScene(MAIN_SCENE_ID);
    expect(recovered.name).toBe("Recovered Name");
    expect(recovered.actors[0]!.transform.position[0]).toBe(original.actors[0]!.transform.position[0]);
    expect(documents().dirtyDocuments.map(doc => doc.id)).toContain(MAIN_SCENE_ID);

    // One checkpoint of the recovered Scene stands for the sealed records until saved.
    await settleJournal();
    const kept = resolveJournalLines(await readJournalLines(derived, guid));
    expect(kept.map((line) => [line.docId, line.command.type])).toEqual([[MAIN_SCENE_ID, "document.checkpoint"]]);
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect(await storage.readBinary(MAIN_SCENE_FILE)).not.toEqual(savedBytes);
    await settleJournal();
    expect(await readJournalLines(derived, guid)).toEqual([]);
  });

  it("starts the Auto-Save the recovery choice held once it is made", async () => {
    const actions = await openProject();
    await reopenAfterUnsavedSession(actions, "Recovered Name");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(documents().dirtyDocuments.map(doc => doc.id)).toContain(MAIN_SCENE_ID);
      await act(() => actions.dismissRecovery());
      expect(documents().recoveryAvailable).toBe(false);
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
    } finally {
      vi.useRealTimers();
    }
    expect(documents().autoSaveStatus).toEqual({ state: "saved" });
    expect(documents().dirtyDocuments).toEqual([]);
  });

  it("opens a project whose recovery journal cannot be read, discards it and says so", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    const guid = documents().projectGuid!;
    const listed = documents().listedProjects.find(project => project.label === "Stable")!;
    await act(() => actions.forceCloseProject());
    const derived = await createDerivedStorage();
    // Unreadable: the seal marker's path holds a folder, so sealing the journal fails.
    await appendJournalLines(derived, guid, ["{}"]);
    await derived.mkdir(`derived/${guid}/journal/sealed.json`, true);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await act(() => actions.openListedProject(listed));
    } finally {
      error.mockRestore();
    }
    expect(seen.route).toBe("editor");
    expect(documents().recoveryAvailable).toBe(false);
    expect(documents().recoveryNotice).toEqual({ kind: "unreadable" });
    expect(await derived.exists(`derived/${guid}/journal`)).toBe(false);
    // The session journals again from the files it opened.
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    await settleJournal();
    expect(await readJournalLines(derived, guid)).toHaveLength(1);
    act(() => actions.dismissRecoveryNotice());
    expect(documents().recoveryNotice).toBeNull();
  });

  it("discards only the edits of the last session and keeps the ones made since the reopen", async () => {
    const actions = await openProject();
    const { derived, guid, unsaved } = await reopenAfterUnsavedSession(actions, "Recovered Name");
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 3)));
    await settleJournal();
    await act(() => actions.dismissRecovery());
    expect(documents().recoveryAvailable).toBe(false);
    const remaining = await readJournalLines(derived, guid);
    expect(remaining).toHaveLength(1);
    expect(remaining).not.toContain(unsaved);
  });

  it("compiles the launch snapshot after an open Class is edited again", async () => {
    const actions = await openProject();
    const ref = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    await act(() => actions.openDocument(ref));
    const id = documentId(ref);
    const graph = actions.getOpenDocuments().find(document => document.id === id)!.content as SerializedGraph;
    const withSpeed = (speed: number): SerializedGraph => ({ ...graph, members: [
      ...(graph.members ?? []), { id: "speed", kind: "variable", name: "Speed", typeId: "float", defaultValue: speed },
    ] });
    await act(() => actions.applyGraphChange(id, withSpeed(7)));
    const snapshot = actions.getOpenDocuments().map(document => ({ ...document }));
    await act(() => actions.applyGraphChange(id, withSpeed(19)));
    const guid = documents().assetRegistry!.list().find(asset => asset.path === BASIC_2D_CLASS_FILE)!.header.guid;
    const required = new Set([guid]);
    const captured = await actions.compileGameScripts(required, snapshot);
    const current = await actions.compileGameScripts(required);
    expect(captured.bundles.find(bundle => bundle.classId === classIdForGraphPath(BASIC_2D_CLASS_FILE))?.variables)
      .toContainEqual({ id: expect.any(String), name: "Speed", type: "float", defaultValue: 7 });
    expect(current.bundles.find(bundle => bundle.classId === classIdForGraphPath(BASIC_2D_CLASS_FILE))?.variables)
      .toContainEqual({ id: expect.any(String), name: "Speed", type: "float", defaultValue: 19 });
    expect(actions.getOpenDocuments().find(document => document.id === id)?.dirty).toBe(true);
  });

  it("keeps unrequested scene, script, and resource payloads unread during selected Play collection", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    await createScene(actions, "Deferred");
    await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "DeferredClass" }));
    for (const type of ["Water", "RenderTarget", "Audio", "ParticleEmitter", "Font", "DataDefinition", "Model"]) {
      await registry.createAsset("project", `Deferred-${type}.hasset`, {
        guid: `deferred-${type}`, type, name: `Deferred ${type}`, version: 1,
        dependencies: [], payload: {},
        chunks: [{ id: "source", kind: "source", mime: "application/octet-stream", data: new Uint8Array(128 * 1024) }],
      });
    }
    const storage = registry.storageFor("project");
    const before = storage.getReadMetrics!().actualBytesRead;
    const required = new Set<string>();
    expect(await actions.compileGameScripts(required)).toEqual({ bundles: [], diagnostics: [] });
    expect(await actions.compileEditorUtilityScripts()).toEqual({ scripts: [], sources: [], failures: new Map() });
    expect(await actions.collectEditorFontFaceEntries(required)).toEqual([]);
    expect((await actions.collectEditorWaterContent(required)).size).toBe(0);
    const targets = await actions.collectEditorRenderTargets(required);
    expect(targets.renderTargets.size).toBe(0);
    expect(targets.renderTargetTextures.size).toBe(0);
    await actions.collectEditorAudio(required);
    const thumbnails = vi.fn();
    const unsubscribe = subscribeModelThumbnailJobs(thumbnails);
    try {
      expect(await actions.loadAssetThumbnail("deferred-Model")).toBeNull();
      expect(thumbnails).not.toHaveBeenCalled();
    } finally { unsubscribe(); }
    expect(storage.getReadMetrics!().actualBytesRead).toBe(before);
  });

  it.each(["delete", "replace"] as const)("repairs nested data defaults in open documents during Class %s using live and saved schemas", async (operation) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const create = (type: "Class" | "DataDefinition", name: string, dataDefinition?: DataDefinitionAsset, typeSchemas?: Parameters<typeof createProjectAsset>[0]["typeSchemas"]) =>
      act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type, name, dataDefinition, typeSchemas }));
    const target = await create("Class", "Disposable");
    const replacement = operation === "replace" ? await create("Class", "Replacement") : null;
    const typedFields = [
      { id: "target", name: "Target", typeId: "asset", typeClassId: "Class", defaultValue: "" },
      { id: "note", name: "Note", typeId: "string", defaultValue: "" },
    ];
    const storedFields = typedFields.map(field => ({ ...field, typeId: "string", typeClassId: undefined }));
    const saved = await create("DataDefinition", "Saved", { kind: "dataDefinition", fields: typedFields });
    const live = await create("DataDefinition", "Live", { kind: "dataDefinition", fields: storedFields });
    const payload: DataDefinitionAsset = { kind: "dataDefinition", fields: [
      { id: "saved", name: "Saved", typeId: "struct", typeClassId: saved.header.guid, defaultValue: { target: target.header.guid, note: target.header.guid } },
      { id: "live", name: "Live", typeId: "struct", typeClassId: live.header.guid, defaultValue: { target: target.header.guid, note: target.header.guid } },
    ] };
    const parent = await create("DataDefinition", "Parent", payload, {
      structs: {}, enums: {}, dataDefinitions: {
        [saved.header.guid]: { name: "Saved", fields: typedFields },
        [live.header.guid]: { name: "Live", fields: storedFields },
      },
    });
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument({ kind: "data-definition", path: live.path, label: "Live" }));
    await act(() => actions.applyAssetDocumentChange(documentId({ kind: "data-definition", path: live.path }), { kind: "dataDefinition", fields: typedFields }));
    await act(() => actions.openDocument({ kind: "data-definition", path: parent.path, label: "Parent" }));
    const parentId = documentId({ kind: "data-definition", path: parent.path });
    await act(() => actions.applyAssetDocumentChange(parentId, { ...payload, fields: payload.fields.map(field => ({ ...field, category: "Unsaved Edit" })) }));
    // The open schema's type change has not reached the registry header.
    expect(registry.getByGuid(live.header.guid)!.header.payload.fields).toMatchObject([{ typeId: "string" }, {}]);
    await act(async () => {
      const deleting = new Set([target.header.guid]);
      if (replacement) await actions.replaceClassReferencesBeforeDelete([{
        guid: target.header.guid, classId: "Disposable", replacement: { guid: replacement.header.guid, classId: "Replacement" },
      }], deleting);
      await registry.deleteAsset(target.header.guid);
      await actions.repairAfterAssetDelete(deleting, new Set(["Disposable"]));
    });
    const expected = payload.fields.map(field => ({
      ...field, category: "Unsaved Edit", defaultValue: { target: replacement?.header.guid ?? "", note: target.header.guid },
    }));
    expect(documents().openDocuments.find(doc => doc.id === parentId)?.content).toEqual({ kind: "dataDefinition", fields: expected });
    expect(documents().dirtyDocuments.some(doc => doc.id === parentId)).toBe(true);
    await act(() => actions.saveAll());
    act(() => actions.closeDocument(parentId));
    expect(await actions.loadAssetDocument("data-definition", parent.path)).toEqual({ kind: "dataDefinition", fields: expected });
  });

  it("keeps one actions object across edits, Anim modes and settings while acting on the latest state", async () => {
    const actions = await openProject();
    const callbacks = { ...actions };

    // A document edit.
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const before = openScene(MAIN_SCENE_ID);
    const edited = movedScene(before, 1.5);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, edited));
    expect(openScene(MAIN_SCENE_ID).actors[0]!.transform.position).toEqual(
      edited.actors[0]!.transform.position,
    );

    // An Animation Graph mode change.
    const animation = await act(() =>
      createProjectAsset({
        registry: documents().assetRegistry!,
        rootId: "project",
        folderRelative: "",
        type: "AnimationGraph3D",
        name: "Locomotion",
      }),
    );
    act(() => actions.noteAssetsCreated());
    await act(() =>
      actions.openDocument({
        kind: "anim-graph-3d",
        path: animation.path,
        label: "Locomotion",
      }),
    );
    const animationId = documentId({ kind: "anim-graph-3d", path: animation.path });
    expect(documents().activeDocumentId).toBe(animationId);

    // A Project Settings edit.
    act(() => actions.updateProjectSettings({ compileOnSave: false }));
    expect(documents().projectDocument?.settings.compileOnSave).toBe(false);

    expect(seen.actions).toBe(actions);
    for (const [name, callback] of Object.entries(callbacks)) {
      expect(seen.actions![name as keyof DocumentActions], name).toBe(callback);
    }

    // Save All, taken before any of the changes, writes all of them.
    await act(() => callbacks.saveAll());
    expect(documents().dirtyDocuments).toEqual([]);
    expect(documents().projectDirty).toBe(false);

    const listed = documents().listedProjects.find(
      (project) => project.label === "Stable",
    );
    await act(() => callbacks.forceCloseProject());
    await act(() => callbacks.openListedProject(listed!));
    expect(documents().projectDocument?.settings.compileOnSave).toBe(false);
    const saved = (await callbacks.loadAssetDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    expect(saved.actors[0]!.transform.position).toEqual(
      edited.actors[0]!.transform.position,
    );
  });

  it("opens an exclusive scene confirmed in the same event that requested it", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() =>
      actions.applySceneChange(
        MAIN_SCENE_ID,
        movedScene(openScene(MAIN_SCENE_ID), 2),
      ),
    );
    const secondId = documentId({ kind: "scene", path: second.path });

    // The unsaved Main scene blocks the open until the request is confirmed.
    await act(async () => {
      await actions.openDocument(sceneRef(second.path));
      await actions.confirmExclusiveSceneOpen("discard");
    });

    expect(documents().pendingExclusiveScene).toBeNull();
    expect(documents().activeDocumentId).toBe(secondId);
    expect(
      documents()
        .openDocuments.filter((doc) => doc.ref.kind === "scene")
        .map((doc) => doc.id),
    ).toEqual([secondId]);

    // The discarded edit's history cannot reapply to the saved Main.
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    expect(documents().canUndoActiveDocument).toBe(false);
  });

  it("asks a session owner only after the exclusive scene choice, and opens nothing when cancelled meanwhile", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
    let asked = 0;
    let resolve!: (allowed: boolean) => void;
    const unregister = actions.registerBeforeTransition(() => {
      asked += 1;
      return new Promise<boolean>((done) => { resolve = done; });
    });
    try {
      await act(() => actions.openDocument(sceneRef(second.path)));
      expect(documents().pendingExclusiveScene?.path).toBe(second.path);
      expect(asked).toBe(0);

      let confirming!: Promise<void>;
      act(() => { confirming = actions.confirmExclusiveSceneOpen("discard"); });
      expect(asked).toBe(1);
      act(() => actions.cancelExclusiveSceneOpen());
      await act(async () => { resolve(true); await confirming; });
      expect(documents().openDocuments.filter((doc) => doc.ref.kind === "scene").map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
    } finally {
      unregister();
    }
  });

  it("asks a session owner to release the open Scene that another Scene replaces", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const asked: Array<{ kind: string; documentId?: string }> = [];
    let allow = false;
    const unregister = actions.registerBeforeTransition((transition) => {
      asked.push(transition);
      return allow;
    });
    try {
      await act(() => actions.openDocument(sceneRef(second.path)));
      expect(asked).toEqual([{ kind: "replace-document", documentId: MAIN_SCENE_ID }]);
      expect(documents().openDocuments.filter((doc) => doc.ref.kind === "scene").map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      allow = true;
      await act(() => actions.openDocument(sceneRef(second.path)));
      expect(documents().openDocuments.filter((doc) => doc.ref.kind === "scene").map((doc) => doc.id))
        .toEqual([documentId({ kind: "scene", path: second.path })]);
    } finally {
      unregister();
    }
  });

  it("returns unsaved work from Close Project without asking a session to stop", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
    const gate = vi.fn(() => false);
    const unregister = actions.registerBeforeTransition(gate);
    try {
      const result = await act(() => actions.closeProject());
      expect(result).toMatchObject({ outcome: "unsaved", projectDirty: false });
      expect(gate).not.toHaveBeenCalled();
      expect(await act(() => actions.forceCloseProject())).toBe(false);
      expect(gate).toHaveBeenCalledWith({ kind: "close-project" });
      expect(seen.route).toBe("editor");
    } finally {
      unregister();
    }
  });

  /** A session whose stop applies its final Scene to Main, as Simulation's Keep Changes does. */
  function keepChangesOnStop(actions: DocumentActions, kind: "close-project" | "replace-document" | "close-document") {
    let kept: SerializedScene | null = null;
    const unregister = actions.registerBeforeTransition(async (transition) => {
      if (transition.kind !== kind || kept) return true;
      kept = movedScene(openScene(MAIN_SCENE_ID), 4);
      await actions.applySceneChange(MAIN_SCENE_ID, kept);
      return true;
    });
    return { unregister, kept: () => kept };
  }

  it("lists the changes a stopping session keeps instead of closing a clean project", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const session = keepChangesOnStop(actions, "close-project");
    try {
      expect(await act(() => actions.closeProject())).toMatchObject({
        outcome: "unsaved", dirty: [expect.objectContaining({ id: MAIN_SCENE_ID })], projectDirty: false,
      });
      expect(seen.route).toBe("editor");
      expect(openScene(MAIN_SCENE_ID)).toEqual(session.kept());
    } finally {
      session.unregister();
    }
  });

  it("asks to save the changes a stopping session keeps before replacing their Scene", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const session = keepChangesOnStop(actions, "replace-document");
    try {
      await act(() => actions.openDocument(sceneRef(second.path)));
      expect(documents().pendingExclusiveScene?.path).toBe(second.path);
      expect(openScene(MAIN_SCENE_ID)).toEqual(session.kept());
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      // Save keeps them and then opens the Scene.
      await act(() => actions.confirmExclusiveSceneOpen("save"));
      expect(documents().openDocuments.filter((doc) => doc.ref.kind === "scene").map((doc) => doc.ref.path))
        .toEqual([second.path]);
      const saved = await actions.loadAssetDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
      expect(saved.actors[0]!.transform.position).toEqual(session.kept()!.actors[0]!.transform.position);
    } finally {
      session.unregister();
    }
  });

  it("keeps a tab open, and says so, when the session its close stops leaves changes in it", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const session = keepChangesOnStop(actions, "close-document");
    const onUnsaved = vi.fn();
    try {
      await act(async () => { actions.closeDocument(MAIN_SCENE_ID, { onUnsaved }); });
      expect(onUnsaved).toHaveBeenCalledOnce();
      expect(openScene(MAIN_SCENE_ID)).toEqual(session.kept());
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      // Discard, once asked: the tab closes with its unsaved changes.
      await act(async () => { actions.closeDocument(MAIN_SCENE_ID, { onUnsaved }); });
      expect(onUnsaved).toHaveBeenCalledOnce();
      expect(documents().openDocuments.some((doc) => doc.id === MAIN_SCENE_ID)).toBe(false);
    } finally {
      session.unregister();
    }
  });

  it("says beforehand which tabs a running session keeps open: edited ones and Scenes, except the one whose close ends it", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    expect(actions.documentCloseRefusal(MAIN_SCENE_ID)).toBeNull();
    const unlock = actions.lockAuthoring("Read-only during Simulation Play");
    const stop = vi.fn(() => true);
    try {
      expect(actions.documentCloseRefusal(MAIN_SCENE_ID)).toBe("Read-only during Simulation Play");
      const unregister = actions.registerBeforeTransition(stop, (transition) => transition.documentId === MAIN_SCENE_ID);
      expect(actions.documentCloseRefusal(MAIN_SCENE_ID)).toBeNull();
      expect(stop).not.toHaveBeenCalled();
      unregister();
    } finally {
      act(unlock);
    }
  });

  it("closes a project only after a Save All already writing has finished", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const edited = movedScene(openScene(MAIN_SCENE_ID), 3);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, edited));
    const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
    let releaseWrite!: () => void;
    const held = new Promise<void>((resolve) => { releaseWrite = resolve; });
    const original = ProjectService.prototype.saveProject;
    const write = vi.spyOn(ProjectService.prototype, "saveProject").mockImplementation(async function (this: ProjectService, ...args) {
      await held;
      return original.apply(this, args);
    });
    try {
      let saving!: Promise<SaveAllOutcome>;
      let closing!: Promise<boolean>;
      act(() => { saving = actions.saveAll(); });
      await waitFor(() => expect(write).toHaveBeenCalled());
      act(() => { closing = actions.forceCloseProject(); });
      await act(async () => { await Promise.resolve(); });
      expect(seen.route).toBe("editor");
      await act(async () => {
        releaseWrite();
        expect(await saving).toBe("saved");
        expect(await closing).toBe(true);
      });
    } finally {
      write.mockRestore();
    }
    expect(documents().route).toBe("home");
    await act(() => actions.openListedProject(listed));
    const saved = await actions.loadAssetDocument("scene", MAIN_SCENE_FILE) as SerializedScene;
    expect(saved.actors[0]!.transform.position).toEqual(edited.actors[0]!.transform.position);
  });

  it("releases the project folder only once the Git sync has stopped and its running operation has ended", async () => {
    const actions = await openProject();
    let releaseSync!: () => void;
    const held = new Promise<void>((resolve) => { releaseSync = resolve; });
    const stop = vi.spyOn(SourceControlSyncService.prototype, "stop");
    const settled = vi.spyOn(SourceControlSyncService.prototype, "settled").mockImplementation(() => held);
    const close = vi.spyOn(ProjectService.prototype, "closeProject");
    try {
      let closing!: Promise<boolean>;
      act(() => { closing = actions.forceCloseProject(); });
      await waitFor(() => expect(settled).toHaveBeenCalled());
      await act(async () => { await Promise.resolve(); });
      expect(stop.mock.invocationCallOrder[0]).toBeLessThan(settled.mock.invocationCallOrder[0]!);
      expect(close).not.toHaveBeenCalled();
      await act(async () => {
        releaseSync();
        expect(await closing).toBe(true);
      });
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      stop.mockRestore();
      settled.mockRestore();
      close.mockRestore();
    }
  });

  it("keeps tabs opened since the last save when a clean project closes", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.saveAll());
    const secondId = documentId({ kind: "scene", path: second.path });
    await act(() => actions.openDocument(sceneRef(second.path)));
    const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
    expect(await act(() => actions.closeProject())).toEqual({ outcome: "closed" });
    await act(() => actions.openListedProject(listed));
    expect(documents().openDocuments.map((doc) => doc.id)).toContain(secondId);
  });

  it("drops a pending exclusive Scene request when the project closes", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
    await act(() => actions.openDocument(sceneRef(second.path)));
    expect(documents().pendingExclusiveScene?.path).toBe(second.path);
    await act(() => actions.forceCloseProject());
    expect(documents().pendingExclusiveScene).toBeNull();
  });

  it("keeps the last tab asked for active when an earlier open finishes later", async () => {
    const actions = await openProject();
    const animation = await act(() => createProjectAsset({
      registry: documents().assetRegistry!, rootId: "project", folderRelative: "", type: "AnimationGraph3D", name: "Locomotion",
    }));
    act(() => actions.noteAssetsCreated());
    const classRef = { kind: "graph" as const, path: BASIC_2D_CLASS_FILE, label: "Main" };
    const animationRef = { kind: "anim-graph-3d" as const, path: animation.path, label: "Locomotion" };
    let finishRead!: () => void;
    const heldRead = new Promise<void>((resolve) => { finishRead = resolve; });
    const realLoad = ProjectService.prototype.loadDocument;
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(async function (this: ProjectService, kind, path, options) {
      if (path === BASIC_2D_CLASS_FILE) await heldRead;
      return realLoad.call(this, kind, path, options);
    });
    try {
      let first!: Promise<void>;
      act(() => { first = actions.openDocument(classRef); });
      await act(() => actions.openDocument(animationRef));
      await act(async () => { finishRead(); await first; });
      expect(documents().openDocuments.some((doc) => doc.id === documentId(classRef))).toBe(true);
      expect(documents().activeDocumentId).toBe(documentId(animationRef));
    } finally {
      finishRead();
      read.mockRestore();
    }
  });

  it("keeps document lists through registry-only updates and tab switches, and Class inputs through Scene edits", async () => {
    const actions = await openProject();
    const classId = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    const before = documents();
    const revisionsBefore = revisions();
    const classDocuments = seen.classDocuments;
    expect(classDocuments?.map((doc) => doc.id)).toEqual([classId]);

    // Show Plugin Content is registry-only, like encode progress or plugins.
    act(() => actions.setShowPluginContent(!before.showPluginContent));
    expect(documents().registryEpoch).not.toBe(before.registryEpoch);
    expect(documents().openDocuments).toBe(before.openDocuments);
    expect(documents().tabOrder).toBe(before.tabOrder);
    expect(documents().dirtyDocuments).toBe(before.dirtyDocuments);
    expect(seen.classDocuments).toBe(classDocuments);

    // Switching tabs moves no tab and edits no document.
    act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    expect(documents().activeDocumentId).toBe(MAIN_SCENE_ID);
    expect(documents().openDocuments).toBe(before.openDocuments);
    expect(documents().tabOrder).toBe(before.tabOrder);

    // A Scene edit reaches the scene's readers but no Class-keyed input.
    const edited = movedScene(openScene(MAIN_SCENE_ID), 3);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, edited));
    expect(openScene(MAIN_SCENE_ID).actors[0]!.transform.position).toEqual(
      edited.actors[0]!.transform.position,
    );
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
    expect(revisions().scene).not.toBe(revisionsBefore.scene);
    expect(revisions().graph).toBe(revisionsBefore.graph);
    expect(seen.classDocuments).toBe(classDocuments);
  });

  it("bumps a written thumbnail's version for its readers alone, without re-rendering other assets' readers or the shell slice's", async () => {
    const shell = { renders: 0, value: null as EditorShellState | null };
    const written = { renders: 0, version: -1 };
    const other = { renders: 0, version: -1 };
    function ShellReader() {
      shell.value = useEditorShellState();
      shell.renders += 1;
      return null;
    }
    function ThumbnailReader({ guid, into }: { guid: string | undefined; into: typeof written }) {
      into.version = useThumbnailVersion(useThumbnailVersions(), guid);
      into.renders += 1;
      return null;
    }
    function Readers() {
      const { assetRegistry } = useRegistryState();
      const assets = assetRegistry?.list() ?? [];
      const scene = assetRegistry?.getByPath(MAIN_SCENE_FILE)?.header.guid;
      return (
        <>
          <ThumbnailReader guid={scene} into={written} />
          <ThumbnailReader guid={assets.find((asset) => asset.header.guid !== scene)?.header.guid} into={other} />
        </>
      );
    }
    const actions = await openProject(<><ShellReader /><Readers /></>);
    const guid = documents().assetRegistry!.getByPath(MAIN_SCENE_FILE)!.header.guid;
    await act(async () => {});
    const shellBefore = { ...shell };
    const before = { written: { ...written }, other: { ...other } };

    await act(() => actions.writeAssetThumbnail(guid, new Uint8Array([1, 2, 3])));

    expect(written.version).toBe(before.written.version + 1);
    expect(written.renders).toBeGreaterThan(before.written.renders);
    expect(other.renders).toBe(before.other.renders);
    expect(shell.value).toBe(shellBefore.value);
    expect(shell.renders).toBe(shellBefore.renders);
  });

  it("reports the route through useAppRoute as projects open and close", async () => {
    render(
      <DocumentProvider>
        <Probe />
      </DocumentProvider>,
    );
    await waitFor(() => expect(documents().homepageReady).toBe(true));
    expect(seen.route).toBe("home");
    const actions = seen.actions!;

    await act(() => actions.createEmptyProject("Routes", { kind: "2d" }));
    expect(seen.route).toBe("editor");

    await act(() => actions.forceCloseProject());
    expect(seen.route).toBe("home");
  });

  it("drops a project deleted outside the editor from the Homepage list when the app returns to the foreground", async () => {
    const actions = await openProject();
    await act(() => actions.forceCloseProject());
    const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
    expect(listed).toBeDefined();

    await new OpfsStorageAdapter().deleteProject(listed);
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => expect(documents().listedProjects.some((project) => project.id === listed.id)).toBe(false));
  });

  it("lists a cloned project that cannot be opened, so it can be deleted and cloned again", async () => {
    render(<DocumentProvider><Probe /></DocumentProvider>);
    await waitFor(() => expect(documents().homepageReady).toBe(true));
    const actions = seen.actions!;
    const original = ProjectService.prototype.cloneProject;
    // The repository's files, from a newer build; everything around the transfer is real.
    const clone = vi.spyOn(ProjectService.prototype, "cloneProject").mockImplementation(function (this: ProjectService, options) {
      return original.call(this, {
        ...options,
        clone: (storage) => storage.writeText(PROJECT_FILE, JSON.stringify({
          version: 9999, guid: "team-game", metadata: { name: "Team Game" }, settings: {}, scenes: [], graphs: [],
        })).then(() => {}),
      });
    });
    const request = { name: "Cloned", repositoryUrl: "https://example.test/game.git", branch: "main" };
    const cloneAndOpen = async () => {
      const handle = await actions.cloneProject(request, {} as Parameters<DocumentActions["cloneProject"]>[1], new AbortController().signal);
      await actions.openListedProject(handle);
    };
    try {
      await act(async () => { await expect(cloneAndOpen()).rejects.toThrow(/newer/i); });
      expect(documents().listedProjects.map((project) => [project.id, project.label])).toEqual([["opfs:Cloned", "Team Game"]]);
      await act(async () => { await expect(cloneAndOpen()).rejects.toThrow("A project with this name already exists."); });

      await act(() => actions.removeListedProject(documents().listedProjects[0]!));
      expect(documents().listedProjects).toEqual([]);
      await act(async () => { await expect(cloneAndOpen()).rejects.toThrow(/newer/i); });
    } finally {
      clone.mockRestore();
    }
  });

  it("lists a new project whose editor could not start", async () => {
    render(<DocumentProvider><Probe /></DocumentProvider>);
    await waitFor(() => expect(documents().homepageReady).toBe(true));
    const actions = seen.actions!;
    const start = vi.spyOn(DocumentService.prototype, "initializeFromProject").mockRejectedValueOnce(new Error("The tabs could not be restored."));
    try {
      await act(async () => {
        await expect(actions.createEmptyProject("Stable", { kind: "2d" })).rejects.toThrow("The tabs could not be restored.");
      });
      const listed = documents().listedProjects;
      expect(listed.map((project) => project.label)).toEqual(["Stable"]);
      await act(() => actions.openListedProject(listed[0]!));
      expect(seen.route).toBe("editor");
    } finally {
      start.mockRestore();
    }
  });

  it("keeps a project's picture on its Homepage card after Choose Folder moved the project", async () => {
    const image = "data:image/png;base64,AAAA";
    // Only desktop and mobile storage can choose a folder: here the picked folder is another one of the browser's.
    Object.defineProperty(OpfsStorageAdapter.prototype, "reconnectFolder", {
      configurable: true,
      async value(this: OpfsStorageAdapter) { return this.openDocumentsProject("Moved"); },
    });
    try {
      let presence!: ProjectFolderPresence;
      const FolderProbe = () => {
        presence = useProjectFolderPresence().presence!;
        return null;
      };
      render(<DocumentProvider><Probe /><FolderProbe /></DocumentProvider>);
      await waitFor(() => expect(documents().homepageReady).toBe(true));
      const actions = seen.actions!;
      await act(() => actions.createEmptyProject("Stable", { kind: "2d", appearance: { icon: "rocket", color: "lilac", image } }));
      const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
      expect(listed.appearance?.image).toBe(image);

      const moved = new OpfsStorageAdapter();
      await moved.openKnownFolder(listed);
      const manifest = await moved.readText(PROJECT_FILE);
      await moved.openDocumentsProject("Moved");
      await moved.writeText(PROJECT_FILE, manifest);
      await moved.releaseFolder();
      await new OpfsStorageAdapter().deleteProject(listed);
      await act(async () => { await presence.check(); });
      await act(async () => { await presence.chooseFolder(); });
      await act(() => actions.forceCloseProject());

      expect(documents().listedProjects.map((project) => [project.id, project.label, project.appearance?.image]))
        .toEqual([["opfs:Moved", "Stable", image]]);
    } finally {
      delete (OpfsStorageAdapter.prototype as { reconnectFolder?: unknown }).reconnectFolder;
    }
  });

  it("stays on the Homepage while another tab has the project open, and opens it once that tab closes it", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: createFakeWebLocks() });
    try {
      const actions = await openProject();
      const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
      await act(() => actions.forceCloseProject());

      const otherTab = new OpfsStorageAdapter();
      await otherTab.openKnownFolder(listed);
      await act(async () => { await expect(actions.openListedProject(listed)).rejects.toSatisfy(isProjectOpenElsewhere); });
      expect(seen.route).toBe("home");
      expect(documents().projectDocument).toBeNull();

      await otherTab.releaseFolder();
      await act(() => actions.openListedProject(listed));
      expect(seen.route).toBe("editor");
      await act(() => actions.forceCloseProject());
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  });

  it("turns read-only once another tab takes its project with Open Here: saves are refused with the reason and Close Project writes nothing", async () => {
    const locks = createFakeWebLocks();
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    vi.stubGlobal("BroadcastChannel", createFakeBroadcastChannels());
    try {
      locks.client = "this tab";
      const actions = await openProject();
      await act(() => actions.saveAll());
      const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
      const compileOnSave = documents().projectDocument!.settings.compileOnSave;
      act(() => actions.updateProjectSettings({ compileOnSave: !compileOnSave }));

      locks.client = "other tab";
      await act(() => takeProjectFromSilentHolder(listed.id));
      const otherTab = new OpfsStorageAdapter();
      await otherTab.openKnownFolder(listed);
      const manifest = await otherTab.readText("project.json");

      expect(actions.getAuthoringLock()).toMatchObject({ readOnly: true, reason: PROJECT_TAKEN_MESSAGE });
      expect(await act(() => actions.saveAll())).toBe("authoring-locked");
      // The unsaved change stays in memory, unwritten.
      expect(documents().projectDirty).toBe(true);
      expect(documents().projectDocument!.settings.compileOnSave).toBe(!compileOnSave);
      expect(await act(() => actions.closeProject())).toEqual({ outcome: "closed" });
      expect(seen.route).toBe("home");
      expect(await otherTab.readText("project.json")).toBe(manifest);
      await expect(new OpfsStorageAdapter().openKnownFolder(listed)).rejects.toSatisfy(isProjectOpenElsewhere);
      await otherTab.releaseFolder();
    } finally {
      vi.unstubAllGlobals();
      delete (navigator as { locks?: unknown }).locks;
    }
  });

  it("keeps no claim on a project it failed to open or create, so another tab can open it", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: createFakeWebLocks() });
    try {
      const actions = await openProject();
      const listed = documents().listedProjects.find((project) => project.label === "Stable")!;
      await act(() => actions.forceCloseProject());
      const otherTab = new OpfsStorageAdapter();
      await otherTab.openKnownFolder(listed);
      const manifest = await otherTab.readText("project.json");
      await otherTab.writeText("project.json", "not a manifest");
      await otherTab.releaseFolder();

      // An unreadable project.json fails the open after the project was claimed.
      await act(async () => { await expect(actions.openListedProject(listed)).rejects.toThrow(SyntaxError); });
      expect(seen.route).toBe("home");
      await otherTab.openKnownFolder(listed);
      await otherTab.writeText("project.json", manifest);
      await otherTab.releaseFolder();

      // New Project under a name that is taken fails the same way.
      await act(async () => { await expect(actions.createEmptyProject("Stable", { kind: "2d" })).rejects.toThrow("Name already exists."); });
      expect(seen.route).toBe("home");
      await otherTab.openKnownFolder(listed);
      expect(otherTab.getCurrentFolder()?.id).toBe(listed.id);
      await otherTab.releaseFolder();

      await act(() => actions.openListedProject(listed));
      expect(seen.route).toBe("editor");
      await act(() => actions.forceCloseProject());
    } finally {
      delete (navigator as { locks?: unknown }).locks;
    }
  });
});

describe("DocumentProvider Save All and files someone else has locked", () => {
  /** Main, open and edited, with a Data Definition beside it edited too; Main is locked by a teammate. */
  async function editsWithMainLocked() {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const stats = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats Data Definition" }));
    await act(() => actions.saveAll());
    const fake = new FakeLockProvider();
    fake.addTheirs(MAIN_SCENE_FILE, "Teammate");
    const hosts = await signedInHosts();
    await act(() => documents().sourceControl.configure({
      settings: MANUAL_SOURCE_CONTROL, projectKey: documents().projectGuid, platform: "electron", testMode: true, hosts, fake,
    }));
    await act(() => documents().sourceControl.refresh());
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const stored = { scene: await storage.readBinary(MAIN_SCENE_FILE), stats: await storage.readBinary(stats.path) };
    const statsId = documentId({ kind: "data-definition", path: stats.path });
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 3)));
    await act(() => actions.applyAssetDocumentChange(statsId, {
      kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue: 10 }],
    }));
    return { actions, stats, statsId, storage, stored, fake };
  }

  const dirtyIds = () => documents().dirtyDocuments.map((doc) => doc.id);
  const settleJournal = () => act(() => new Promise((resolve) => setTimeout(resolve, JOURNAL_FLUSH_DELAY_MS * 2)));
  /** The documents crash recovery would replay edits onto. */
  const recoverable = async () =>
    [...new Set(resolveJournalLines(await readJournalLines(await createDerivedStorage(), documents().projectGuid!)).map((line) => line.docId))];

  it("writes everything else, keeps the locked document unsaved and out of the file, and names it in Save Failed", async () => {
    const { actions, stats, statsId, storage, stored } = await editsWithMainLocked();
    expect(await act(() => actions.saveAll())).toBe("locked");
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(stored.scene);
    expect(await storage.readBinary(stats.path)).not.toEqual(stored.stats);
    expect(dirtyIds()).toEqual([MAIN_SCENE_ID]);
    expect(documents().saveFailed).toEqual({
      purpose: "save",
      documents: [{ id: MAIN_SCENE_ID, path: MAIN_SCENE_FILE, label: openSceneLabel(), holder: "Teammate" }],
      assets: [], moved: [],
    });
    // Recovery keeps only what is still unsaved: the saved Data Definition's edit is not replayed.
    await settleJournal();
    expect(await recoverable()).toEqual([MAIN_SCENE_ID]);
    expect(statsId).not.toBe(MAIN_SCENE_ID);

    // Save All stays refused while the lock is theirs; Play names itself.
    act(() => actions.dismissSaveFailed());
    expect(await act(() => actions.saveAll("play"))).toBe("locked");
    expect(documents().saveFailed?.purpose).toBe("play");
  });

  it("refuses an import that would add bones to a Skeleton a teammate has locked, and imports nothing", async () => {
    await openProject();
    const registry = documents().assetRegistry!;
    const rig = (joints: string[]) => new TextEncoder().encode(JSON.stringify({
      asset: { version: "2.0" },
      nodes: [
        ...joints.map((name, index) => ({ name, translation: [0, 0.5, 0], ...(index + 1 < joints.length ? { children: [index + 1] } : {}) })),
        { name: "Body", mesh: 0, skin: 0 },
      ],
      meshes: [{ primitives: [] }],
      skins: [{ joints: joints.map((_, index) => index) }],
    }));
    const knight = await act(() => registry.importFile("project", "", "knight.gltf", rig(["Hips", "Spine"])));
    const skeleton = knight.find((asset) => asset.header.type === "Skeleton")!;
    const fake = new FakeLockProvider();
    fake.addTheirs(skeleton.path, "Teammate");
    const hosts = await signedInHosts();
    await act(() => documents().sourceControl.configure({
      settings: MANUAL_SOURCE_CONTROL, projectKey: documents().projectGuid, platform: "electron", testMode: true, hosts, fake,
    }));
    await act(() => documents().sourceControl.refresh());

    await expect(act(() => registry.importFile("project", "", "rogue.gltf", rig(["Hips", "Spine", "Head"]))))
      .rejects.toThrow(/^Can't change the Skeleton knight_Skeleton\. Locked by Teammate\./);
    expect(registry.getByGuid(skeleton.header.guid)!.header.payload.bones).toHaveLength(2);
    expect(registry.list().filter((asset) => asset.header.name.startsWith("rogue"))).toEqual([]);
  });

  it.each(["before its tab follows", "with its tab"] as const)("names a document whose asset is renamed %s while the save writes another, keeps it unsaved, and writes it with the next one", async (when) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const [first, second] = await act(async () => [
      await createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "DataDefinition", name: "First" }),
      await createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Second" }),
    ]);
    act(() => actions.noteAssetsCreated());
    for (const { path, header } of [first!, second!]) await act(() => actions.openDocument({ kind: "data-definition", path, label: header.name }));
    await act(() => actions.saveAll());
    const field = { id: "hp", name: "HP", typeId: "number", defaultValue: 10 };
    for (const { path } of [first!, second!])
      await act(() => actions.applyAssetDocumentChange(documentId({ kind: "data-definition", path }), { kind: "dataDefinition", fields: [field] }));

    const write = OpfsStorageAdapter.prototype.writeBinary;
    let renamed: string | undefined;
    const writes = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary").mockImplementation(async function (this: OpfsStorageAdapter, path, bytes, options) {
      const written = [first!, second!].find((asset) => asset.path === path);
      if (renamed === undefined && written) {
        const other = written === first ? second! : first!;
        renamed = "";
        renamed = (await registry.renameAsset(other.header.guid, "Renamed")).path;
        if (when === "with its tab") actions.repathDocument("data-definition", other.path, renamed);
      }
      return write.call(this, path, bytes, options);
    });
    onTestFinished(() => { writes.mockRestore(); });
    expect(await act(() => actions.saveAll())).toBe("moved");
    const label = documents().dirtyDocuments[0]!.ref.label;
    expect(documents().saveFailed).toEqual({ purpose: "save", documents: [], assets: [], moved: [{ path: renamed, label }] });
    expect(documents().dirtyDocuments).toHaveLength(1);
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const fields = async () => (await decodeAssetDocument(await storage.readBinary(renamed!), {})).payload.fields;
    expect(await fields()).toEqual([]);

    if (when === "before its tab follows") act(() => actions.repathDocument("data-definition", documents().dirtyDocuments[0]!.ref.path, renamed!));
    act(() => actions.dismissSaveFailed());
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect(await fields()).toHaveLength(1);
  });

  it("settles each document it wrote when a later one fails on a full disk, and names the full disk", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const stats = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats Data Definition" }));
    await act(() => actions.saveAll());
    const statsId = documentId({ kind: "data-definition", path: stats.path });
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 3)));
    await act(() => actions.applyAssetDocumentChange(statsId, {
      kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue: 10 }],
    }));
    await settleJournal();
    const saveDocument = ProjectService.prototype.saveDocument;
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockImplementation(function (this: ProjectService, ...args) {
      if (args[1] === MAIN_SCENE_FILE) return Promise.reject(new DOMException("The quota has been exceeded.", "QuotaExceededError"));
      return saveDocument.apply(this, args);
    });
    try {
      await expect(act(() => actions.saveAll())).rejects.toThrow(/not enough storage space/i);
    } finally {
      save.mockRestore();
    }
    // Stats was written first: clean, and its records discarded so a crash never replays them onto the saved file.
    expect(dirtyIds()).toEqual([MAIN_SCENE_ID]);
    await settleJournal();
    expect(await recoverable()).toEqual([MAIN_SCENE_ID]);
    expect(await act(() => actions.saveAll())).toBe("saved");
    expect(dirtyIds()).toEqual([]);
  });

  it("lets Auto-Save skip the locked document quietly, with no prompt and no paused error", async () => {
    const { actions } = await editsWithMainLocked();
    // The edits' interval restarts under fake timers.
    act(() => actions.setAutoSavePaused(true));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => actions.setAutoSavePaused(false));
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(dirtyIds()).toEqual([MAIN_SCENE_ID]);
      expect(documents().saveFailed).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards the locked document's changes from disk, history and recovery, but not while documents are read-only", async () => {
    const { actions, storage, stored } = await editsWithMainLocked();
    expect(await act(() => actions.saveAll())).toBe("locked");
    let release!: () => void;
    act(() => { release = actions.lockAuthoring("Read-only during Simulation Play"); });
    expect(await act(() => actions.discardDocumentChanges([MAIN_SCENE_FILE]))).toBe(false);
    expect(dirtyIds()).toEqual([MAIN_SCENE_ID]);
    act(() => release());

    expect(await act(() => actions.discardDocumentChanges([MAIN_SCENE_FILE]))).toBe(true);
    expect(dirtyIds()).toEqual([]);
    await act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    expect(documents().canUndoActiveDocument).toBe(false);
    expect(await storage.readBinary(MAIN_SCENE_FILE)).toEqual(stored.scene);
    await settleJournal();
    expect(await recoverable()).toEqual([]);
  });

  it("writes no bake into a Scene someone else has locked: skipped in Save All, refused outside it", async () => {
    const { actions, fake } = await editsWithMainLocked();
    const unregister = registerNavBakeSaveFlush(async (writer) => {
      await writer!.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([7, 3, 1]), openScene(MAIN_SCENE_ID) as unknown as Record<string, unknown>);
    });
    // The reverb flush learns that its write did not land, so it writes again on a later save.
    const reverbWrites: string[] = [];
    registerAudioReverbSaveFlush(async (_scenes, writer) => {
      await writer!.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([5]), openScene(MAIN_SCENE_ID) as unknown as Record<string, unknown>)
        .then(() => reverbWrites.push("written"), (error: Error) => reverbWrites.push(error.message));
      return new Map();
    });
    try {
      expect(await act(() => actions.saveAll())).toBe("locked");
      expect(reverbWrites).toEqual(["Locked by Teammate. You can't save it until they release the lock."]);
      expect(await actions.readAssetChunk(MAIN_SCENE_FILE, "navmesh")).toBeNull();
      expect(await actions.readAssetChunk(MAIN_SCENE_FILE, AUDIO_REVERB_CHUNK_ID)).toBeNull();

      // Released: the next save writes both.
      await fake.unlock(fake.snapshot().find((lock) => lock.path === MAIN_SCENE_FILE)!.id, { force: true });
      await act(() => documents().sourceControl.refresh());
      expect(await act(() => actions.saveAll())).toBe("saved");
      expect(reverbWrites.at(-1)).toBe("written");
      expect(await actions.readAssetChunk(MAIN_SCENE_FILE, "navmesh")).toEqual(new Uint8Array([7, 3, 1]));
    } finally {
      unregister();
      registerAudioReverbSaveFlush(null);
    }
    // Locked again: a bake outside Save All is refused and the file keeps its navmesh.
    fake.addTheirs(MAIN_SCENE_FILE, "Teammate");
    await act(() => documents().sourceControl.refresh());
    const payload = openScene(MAIN_SCENE_ID) as unknown as Record<string, unknown>;
    await expect(actions.withSceneWrite((writer) => writer.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([1]), payload)))
      .rejects.toThrow("Locked by Teammate");
    await expect(actions.writeSceneAudioReverbChunk(MAIN_SCENE_FILE, new Uint8Array([1]), payload)).rejects.toThrow("Locked by Teammate");
    expect(await actions.readAssetChunk(MAIN_SCENE_FILE, "navmesh")).toEqual(new Uint8Array([7, 3, 1]));
    // Area emission writes into the asset's file too, and is refused before it reads anything.
    await expect(actions.prepareAreaEmission(documents().assetRegistry!.getByPath(MAIN_SCENE_FILE)!.header.guid))
      .rejects.toThrow("Locked by Teammate");
  });
});

describe("DocumentProvider closed document history", () => {
  it("restores Main's pre-edit value with Undo after the exclusive switch closed it and it reopened", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const before = structuredClone(firstActorPosition(MAIN_SCENE_ID));
    await act(() =>
      actions.applySceneChange(
        MAIN_SCENE_ID,
        movedScene(openScene(MAIN_SCENE_ID), 2),
      ),
    );
    await saveAndSwitchScene(actions, second.path);

    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    expect(documents().canUndoActiveDocument).toBe(true);
    await act(async () => actions.undoActiveDocument());

    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(before);
  });

  it("reopens Main with empty history when its file changed while it was closed", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() =>
      actions.applySceneChange(
        MAIN_SCENE_ID,
        movedScene(openScene(MAIN_SCENE_ID), 2),
      ),
    );
    await saveAndSwitchScene(actions, second.path);

    // Another writer (a sync tool, another editor window) saves Main.
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    const external = new ProjectService(storage);
    await external.loadCurrentProject();
    const saved = (await external.loadDocument(
      "scene",
      MAIN_SCENE_FILE,
    )) as SerializedScene;
    const changed = movedScene(saved, 5);
    await external.saveDocument("scene", MAIN_SCENE_FILE, changed);
    await external.closeProject();

    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    expect(firstActorPosition(MAIN_SCENE_ID)).toEqual(
      changed.actors[0]!.transform.position,
    );
    expect(documents().canUndoActiveDocument).toBe(false);
  });

  it("reopens Main clean with its history when the open-time prefab sync updates its Class instance", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const scene = openScene(MAIN_SCENE_ID);
    // The Basic 2D starter's placed robot is the Main Class instance, in step with the Class.
    const instance = scene.actors.find((actor) => actor.classId === classIdForGraphPath(BASIC_2D_CLASS_FILE))!;
    await act(() =>
      actions.applySceneChange(MAIN_SCENE_ID, {
        ...scene,
        actors: [...scene.actors, createActor("actor-plain", "Plain")],
      }),
    );
    await saveAndSwitchScene(actions, second.path);
    // While the Class is unchanged, the history resumes on reopen and stays
    // kept through the next switch.
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    expect(documents().canUndoActiveDocument).toBe(true);
    await act(() => actions.openDocument(sceneRef(second.path)));

    // With Main closed, the Main Class gains a prefab component.
    const classDocId = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });
    await act(() =>
      actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }),
    );
    const graph = documents().openDocuments.find((doc) => doc.id === classDocId)!
      .content as SerializedGraph;
    const sprite: SerializedComponent = {
      id: "component-second-sprite",
      classId: "SpriteComponent",
      properties: {},
      parentId: null,
    };
    await act(() =>
      actions.applyGraphChange(classDocId, {
        ...graph,
        components: [...(graph.components ?? []), sprite],
      }),
    );

    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const synced = openScene(MAIN_SCENE_ID).actors.find(
      (actor) => actor.id === instance.id,
    )!;
    const synchronized = [...(graph.components ?? []).map((component) => component.id), sprite.id];
    expect(synced.components.map((component) => component.sourceId)).toEqual(synchronized);
    // The copies follow their Class: not an edit of Main, which keeps its history and stays clean.
    expect(documents().dirtyDocuments.map((doc) => doc.id)).not.toContain(MAIN_SCENE_ID);
    expect(documents().canUndoActiveDocument).toBe(true);
    // Undo takes back Main's own edit and keeps the synced copies.
    act(() => actions.undoActiveDocument());
    expect(openScene(MAIN_SCENE_ID).actors.some((actor) => actor.id === "actor-plain")).toBe(false);
    expect(openScene(MAIN_SCENE_ID).actors.find((actor) => actor.id === instance.id)!.components.map((component) => component.sourceId))
      .toEqual(synchronized);
    // The Undo is an edit of Main: its save writes the synced copies with it.
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toContain(MAIN_SCENE_ID);
    await act(() => actions.saveAll());
    await act(() => actions.openDocument(sceneRef(second.path)));
    const saved = (await actions.loadAssetDocument("scene", MAIN_SCENE_FILE)) as SerializedScene;
    expect(saved.actors.find((actor) => actor.id === instance.id)!.components.map((component) => component.sourceId))
      .toEqual(synchronized);
  });

  it("gives a Scene created at a deleted Scene's path none of the deleted Scene's history", async () => {
    const actions = await openProject();
    const second = await createScene(actions, "Second");
    const secondId = documentId({ kind: "scene", path: second.path });
    await act(() => actions.openDocument(sceneRef(second.path)));
    const original = structuredClone(openScene(secondId));
    // Edit and Undo, then save: the history waits in Redo on unchanged content. A new Scene has no actors to move.
    await act(() => actions.applySceneChange(secondId, { ...original, settings: { ...original.settings, fogEnabled: !original.settings.fogEnabled } }));
    await act(async () => actions.undoActiveDocument());
    await act(() => actions.saveAll());
    expect(documents().canRedoActiveDocument).toBe(true);
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));

    // Content Browser Delete.
    const registry = documents().assetRegistry!;
    await act(async () => {
      actions.closeDocumentsForPaths([second.path]);
      await registry.deleteAsset(second.header.guid);
      await actions.repairAfterAssetDelete(new Set([second.header.guid]));
    });
    const recreated = await createScene(actions, "Second");
    expect(recreated.path).toBe(second.path);
    await act(() => actions.openDocument(sceneRef(second.path)));

    // Same path and the same content the old history was built on.
    expect(openScene(secondId)).toEqual(original);
    expect(documents().canUndoActiveDocument).toBe(false);
    expect(documents().canRedoActiveDocument).toBe(false);
  });

  it("drops the history of a tab whose references a delete cleared, as a rename does, so Undo never brings the deleted asset back", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const brick = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name: "Brick" }));
    const wall = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "MaterialInstance", name: "Wall" }));
    act(() => actions.noteAssetsCreated());
    const ref = { kind: "material-instance" as const, path: wall.path, label: "Wall" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const payload = () => actions.getOpenDocuments().find((doc) => doc.id === id)!.content as { parentGuid: string | null; name: string };
    await act(() => actions.applyAssetDocumentChange(id, { ...payload(), parentGuid: brick.header.guid }));
    await act(() => actions.applyAssetDocumentChange(id, { ...payload(), name: "Wall Renamed" }));

    // Content Browser Delete of the parent Material.
    await act(async () => {
      await registry.deleteAsset(brick.header.guid);
      await actions.repairAfterAssetDelete(new Set([brick.header.guid]));
    });
    expect(payload().parentGuid).toBeNull();
    act(() => actions.setActiveDocument(id));
    expect(documents().canUndoActiveDocument).toBe(false);
    act(() => actions.undoActiveDocument());
    expect(payload()).toMatchObject({ parentGuid: null, name: "Wall Renamed" });
  });

  it.each(["stays open", "is saved, closed and opened again"])("brings no old Class id back with Undo of an actor deleted before its Class was renamed, when the Scene %s", async (scene) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const hero = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Hero" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...openScene(MAIN_SCENE_ID), actors: [createActor("hero", "Placed", { classId: "Hero" })] }));
    await act(() => actions.saveAll());
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...openScene(MAIN_SCENE_ID), actors: [] }));
    const closed = scene !== "stays open";
    if (closed) {
      await act(() => actions.saveAll());
      act(() => actions.closeDocument(MAIN_SCENE_ID));
    }
    await act(() => actions.renameAsset(hero.header.guid, "Champion"));
    if (closed) await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    act(() => actions.undoActiveDocument());
    expect(openScene(MAIN_SCENE_ID).actors).toEqual([]);
    // Open, its file still places the actor, as a Champion.
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual(closed ? [] : [MAIN_SCENE_ID]);
  });

  it("brings no old Class id back with Undo of a transition that eased along a custom easing curve before its Class was renamed", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const snap = await act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name: "Snap", parentClass: "CustomEasingCurve" }));
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const ease = (appearTransition: string) => act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...openScene(MAIN_SCENE_ID), actors: [
      { ...createActor("sign", "Sign"), components: [{ id: "text", classId: "2DRichTextComponent", properties: { appearTransition } }] },
    ] }));
    await ease("class:Snap");
    await act(() => actions.saveAll());
    await ease("linear");
    await act(() => actions.renameAsset(snap.header.guid, "Pop"));
    act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    act(() => actions.undoActiveDocument());
    expect(openScene(MAIN_SCENE_ID).actors[0]!.components[0]!.properties.appearTransition).toBe("linear");
  });

  it("brings no deleted Material back with Undo of the swap that replaced it, and shows the swap as unsaved", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const material = (name: string) => act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Material", name }));
    const old = await material("OldPaint");
    const fresh = await material("NewPaint");
    act(() => actions.noteAssetsCreated());
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const paint = async (guid: string) => {
      const mesh = createMeshComponent("mesh", "box");
      mesh.properties.materialGuid = guid;
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, { ...openScene(MAIN_SCENE_ID), actors: [{ ...createActor("wall", "Wall"), components: [mesh] }] }));
    };
    await paint(old.header.guid);
    await act(() => actions.saveAll());
    await paint(fresh.header.guid);
    await act(async () => {
      await registry.deleteAsset(old.header.guid);
      await actions.repairAfterAssetDelete(new Set([old.header.guid]));
    });
    act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    act(() => actions.undoActiveDocument());
    expect(openScene(MAIN_SCENE_ID).actors[0]!.components[0]!.properties.materialGuid).toBe(fresh.header.guid);
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
  });

  it("keeps a Class's components after another Parent Class is chosen and an earlier component edit is undone", async () => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const create = (name: string, parentClass: string) => act(() => createProjectAsset({ registry, rootId: "project", folderRelative: "", type: "Class", name, parentClass }));
    const base = await create("Base", "Actor");
    const child = await create("Child", "Base");
    act(() => actions.noteAssetsCreated());
    const baseId = documentId({ kind: "graph", path: base.path });
    const id = documentId({ kind: "graph", path: child.path });
    const graph = (doc: string) => actions.getOpenDocuments().find((entry) => entry.id === doc)!.content as SerializedGraph;
    const setComponents = (doc: string, components: SerializedComponent[]) => act(() => actions.applyGraphChange(doc, { ...graph(doc), components }));
    const mesh = createMeshComponent("mesh", "box");
    await act(() => actions.openDocument({ kind: "graph", path: base.path, label: "Base" }));
    await setComponents(baseId, [mesh]);
    await act(() => actions.openDocument({ kind: "graph", path: child.path, label: "Child" }));
    // Child changes its inherited Mesh twice.
    const override = (meshKind: string) => ({ ...mesh, properties: { ...mesh.properties, meshKind }, overrideKeys: ["meshKind"] });
    await setComponents(id, [override("sphere")]);
    await act(() => actions.saveAll());
    await setComponents(id, [override("cone")]);
    expect(await act(() => actions.reparentClassDocument(id, "Actor"))).toBeNull();
    act(() => actions.setActiveDocument(id));
    act(() => actions.undoActiveDocument());
    // Its own row now: an override of a row the new parent lacks would show nothing.
    expect(graph(id).components).toEqual([{ ...mesh, properties: { ...mesh.properties, meshKind: "cone" } }]);
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([id]);
  });

  it("shows an edit a NavMesh bake wrote into the Scene's file as unsaved once it is undone", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 3)));
    await act(() => actions.withSceneWrite((writer) => writer.writeSceneNavmeshChunk(MAIN_SCENE_FILE, new Uint8Array([4, 2]), openScene(MAIN_SCENE_ID) as unknown as Record<string, unknown>)));
    expect(documents().dirtyDocuments).toEqual([]);
    act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    act(() => actions.undoActiveDocument());
    expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
  });

  it("never lists a removed Audio clip again with Undo, whose sound left the file, and undoes an added one", async () => {
    const actions = await openProject();
    const path = "assets/Jump.hasset";
    const id = documentId({ kind: "audio", path });
    const clip = (chunkId: string) => ({ chunkId, name: chunkId, weight: 1 });
    const settings = (...ids: string[]) => normalizeAudioPayload({ clips: ids.map(clip) }) as unknown as Record<string, unknown>;
    const sound = (chunkId: string, byte: number) => ({ id: chunkId, kind: "audio", mime: "audio/wav", data: new Uint8Array([byte]) });
    await act(() => documents().assetRegistry!.createAsset("project", "Jump.hasset", {
      type: "Audio", name: "Jump", guid: "jump-1", version: 1, dependencies: [], payload: settings("source", "source:2"), chunks: [sound("source", 1), sound("source:2", 2)],
    }));
    await act(() => actions.openDocument({ kind: "audio", path, label: "Jump" }));
    const clips = () => (actions.getOpenDocuments().find((doc) => doc.id === id)!.content as { clips: Array<{ chunkId: string }> }).clips.map((entry) => entry.chunkId);
    const dirty = () => documents().dirtyDocuments.map((doc) => doc.id);

    await act(() => actions.applyAssetDocumentChange(id, { ...settings("source", "source:2"), volume: 0.5 }));
    await act(() => actions.removeAudioClipChunk(path, "source:2", { ...settings("source"), volume: 0.5 }));
    expect([clips(), dirty()]).toEqual([["source"], []]);
    act(() => actions.setActiveDocument(id));
    act(() => actions.undoActiveDocument());
    expect([clips(), dirty()]).toEqual([["source"], []]);

    // The next clip added takes the free chunk id.
    await act(async () => {
      await actions.writeAudioClipChunk(path, "source:2", new Uint8Array([9]), "audio/wav", settings("source", "source:2"));
      await actions.applyAssetDocumentChange(id, settings("source", "source:2"));
    });
    expect([clips(), dirty()]).toEqual([["source", "source:2"], []]);
    act(() => actions.undoActiveDocument());
    expect([clips(), dirty()]).toEqual([["source"], [id]]);
  });

  it.each([
    ["Font", "while it can be edited"], ["Skeleton", "while it can be edited"],
    ["Font", "while Play is stopped"], ["Skeleton", "while Play is stopped"],
  ] as const)("saves what an import added to an open %s %s together with the tab's unsaved edits, and reports neither as changed on disk", async (type, when) => {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
    const rig = (joints: string[]) => json({
      asset: { version: "2.0" },
      nodes: [
        ...joints.map((name, index) => ({ name, translation: [0, 0.5, 0], ...(index + 1 < joints.length ? { children: [index + 1] } : {}) })),
        { name: "Body", mesh: 0, skin: 0 },
      ],
      meshes: [{ primitives: [] }],
      skins: [{ joints: joints.map((_, index) => index) }],
    });
    const socket = { name: "Hand", bone: "Spine", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    const asset = type === "Font"
      ? await act(() => registry.createAsset("project", "Display.hasset", {
        type: "Font", name: "Display", guid: "display-1", version: 1, dependencies: [], payload: createFontPayload("Display", { representations: { source: true } }) as unknown as Record<string, unknown>,
        chunks: [{ id: "source", kind: "font", mime: "font/woff2", data: new Uint8Array([1]) }],
      }))
      : (await act(() => registry.importFile("project", "", "knight.gltf", rig(["Hips", "Spine"])))).find((entry) => entry.header.type === "Skeleton")!;
    const ref = { kind: type === "Font" ? "font" as const : "skeleton" as const, path: asset.path, label: type };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    await act(() => actions.applyAssetDocumentChange(id, {
      ...actions.getOpenDocuments().find((doc) => doc.id === id)!.content as Record<string, unknown>, ...(type === "Font" ? { fallbackGuids: ["fallback"] } : { sockets: [socket] }),
    }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));

    // Documents are read-only while Play is stopped, and the Content Browser still imports.
    let resume = () => {};
    if (when === "while Play is stopped") act(() => { resume = actions.lockAuthoring("Read-only while Play is stopped"); });
    // Content Browser: Import MSDF Atlas, and a Model whose rig has one more bone.
    await act(() => type === "Font"
      ? registry.importFile("project", "", "Display-msdf.json", json({ pages: ["Display-msdf.png"], chars: [] }), { sidecars: { "Display-msdf.png": new Uint8Array([9]) } })
      : registry.importFile("project", "", "rogue.gltf", rig(["Hips", "Spine", "Head"])));
    const added = (content: unknown) => {
      const value = content as { representations?: { msdf: boolean }; fallbackGuids?: string[]; bones?: Array<{ name: string }>; sockets?: unknown[] };
      return type === "Font" ? [value.representations!.msdf, value.fallbackGuids] : [value.bones!.map((bone) => bone.name), value.sockets];
    };
    const expected = type === "Font" ? [true, ["fallback"]] : [["Hips", "Spine", "Head"], [socket]];
    expect(added(actions.getOpenDocuments().find((doc) => doc.id === id)!.content)).toEqual(expected);
    act(resume);
    act(() => { for (const listener of folderWatch) listener(); });
    await waitFor(() => expect(documents().assetRegistry).not.toBe(registry));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(documents().externalChangePrompt).toBeNull();
    await act(() => actions.saveAll());
    act(() => actions.closeDocument(id));
    expect(added(await actions.loadAssetDocument(ref.kind, asset.path))).toEqual(expected);
  });

  it("shows an open asset of a plugin as the plugin imported over it has it, asks about one with unsaved edits, and brings no file of a deleted plugin back", async () => {
    const actions = await openProject();
    const amount = (defaultValue: number) => ({ kind: "dataDefinition", fields: [{ id: "mm", name: "Amount", typeId: "float", defaultValue }] });
    const plugin = await act(() => actions.createProjectPlugin("Pack"));
    await act(() => actions.applyPluginOverrides({ [plugin.pluginGuid]: { enabled: true } }));
    const rain = await act(() => documents().assetRegistry!.createAsset(`plugin:${plugin.pluginGuid}`, "Rain.hasset", {
      type: "DataDefinition", name: "Rain", guid: "rain-1", version: 1, dependencies: [], payload: amount(1), chunks: [],
    }));
    const zip = await act(() => actions.exportPlugin(plugin.pluginGuid));
    const ref = { kind: "data-definition" as const, path: rain.path, label: "Rain" };
    const id = documentId(ref);
    await act(() => actions.openDocument(ref));
    const tab = () => actions.getOpenDocuments().find((doc) => doc.id === id);
    const importOver = async () => { await act(async () => { expect((await actions.importPlugin(zip, "replace")).status).toBe("imported"); }); };

    await act(() => actions.applyAssetDocumentChange(id, amount(2)));
    await act(() => actions.saveAll());
    await importOver();
    expect([tab()!.content, tab()!.dirty, documents().externalChangePrompt]).toEqual([amount(1), false, null]);

    await act(() => actions.applyAssetDocumentChange(id, amount(2)));
    await act(() => actions.saveAll());
    await act(() => actions.applyAssetDocumentChange(id, amount(3)));
    await importOver();
    expect([tab()!.content, documents().externalChangePrompt]).toMatchObject([amount(3), { kind: "dirty-disk", dirtyChangedPaths: [rain.path] }]);
    act(() => actions.dismissExternalChange());

    await act(() => actions.deleteProjectPlugin(plugin.pluginGuid));
    await act(() => actions.saveAll());
    const storage = new OpfsStorageAdapter();
    await storage.openDocumentsProject("Stable");
    expect([tab(), await storage.exists(plugin.folderPath)]).toEqual([undefined, false]);
  });

  it("keeps an open Font's flags those of its file when its MSDF atlas is removed, with nothing to undo", async () => {
    const actions = await openProject();
    const font = await act(() => documents().assetRegistry!.createAsset("project", "Display.hasset", {
      type: "Font", name: "Display", guid: "display-1", version: 1, dependencies: [], payload: createFontPayload("Display", { representations: { source: true, msdfJson: true, msdfPng: true } }) as unknown as Record<string, unknown>,
      chunks: [{ id: "source", kind: "font", mime: "font/woff2", data: new Uint8Array([1]) }],
    }));
    const id = documentId({ kind: "font", path: font.path });
    await act(() => actions.openDocument({ kind: "font", path: font.path, label: "Display" }));
    const atlas = () => (actions.getOpenDocuments().find((doc) => doc.id === id)!.content as { representations: { msdf: boolean } }).representations.msdf;
    expect(atlas()).toBe(true);
    await act(() => documents().assetRegistry!.removeFontMsdfAtlas(font.header.guid));
    act(() => actions.setActiveDocument(id));
    act(() => actions.undoActiveDocument());
    expect([atlas(), documents().dirtyDocuments]).toEqual([false, []]);
  });

  it("keeps Always Package Folders on a folder that moves, drops one that is deleted, and saves both", async () => {
    const actions = await openProject();
    const folders = () => documents().projectDocument?.settings.alwaysPackageFolders;
    act(() => actions.updateProjectSettings({ alwaysPackageFolders: ["assets/Weapons", "assets/Weapons/Rifles", "assets/UI"] }));
    act(() => actions.repathProjectFolder("assets/Weapons", "assets/Gear/Weapons"));
    expect(folders()).toEqual(["assets/Gear/Weapons", "assets/Gear/Weapons/Rifles", "assets/UI"]);
    await act(() => actions.repairAfterAssetDelete(new Set(), new Set(), undefined, ["assets/Gear/Weapons/Rifles"]));
    expect(folders()).toEqual(["assets/Gear/Weapons", "assets/UI"]);
    await act(() => actions.saveAll());
    const listed = documents().listedProjects.find((project) => project.label === "Stable");
    await act(() => actions.forceCloseProject());
    await act(() => actions.openListedProject(listed!));
    expect(folders()).toEqual(["assets/Gear/Weapons", "assets/UI"]);
  });

  it("reports failed automatic saves and saves retained edits on the next attempt", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // The Scene's own write fails, so its edit stays unsaved (one written before a later failure is clean).
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockRejectedValueOnce(new Error("Storage unavailable"));
    // Fire the debounce, then let the save's own timers and storage I/O run
    // until it settles; a real macrotask per step lets slow I/O finish.
    const runAutoSave = async () => {
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state === "saving"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
    };
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      await runAutoSave();
      expect(documents().autoSaveStatus).toMatchObject({ state: "error", message: expect.stringContaining("Storage unavailable") });
      expect(documents().dirtyDocuments.length > 0 || documents().projectDirty).toBe(true);
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      await runAutoSave();
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
      expect(documents().projectDirty).toBe(false);
    } finally {
      save.mockRestore();
      vi.useRealTimers();
    }
  });

  it("pauses Auto-Save while the project folder is missing, writes nothing on Save All, and saves the waiting edits once it is back", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let folderThere = false;
    const probe = vi.spyOn(ProjectService.prototype, "probeProjectFolder").mockImplementation(async () => folderThere);
    // The folder vanishes under the first auto-save: its write fails as not found.
    const save = vi.spyOn(ProjectService.prototype, "saveDocument").mockRejectedValueOnce(new StorageNotFoundError("assets/Main.scene.hasset"));
    const settle = async () => {
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state === "saving"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
    };
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      await settle();
      expect(save).toHaveBeenCalledTimes(1);
      // The banner says it; the status bar shows no error per failed save.
      expect(documents().autoSaveStatus).toBeNull();
      const writes = save.mock.calls.length;
      // Edits go on in memory, and no auto-save tries again while the folder is gone.
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 3)));
      await act(() => vi.advanceTimersByTimeAsync(600_000));
      expect(save.mock.calls.length).toBe(writes);
      expect(await act(() => actions.saveAll())).toBe("folder-missing");
      expect(save.mock.calls.length).toBe(writes);
      expect(documents().dirtyDocuments.length).toBeGreaterThan(0);

      // Back (the window regains focus and the check finds it): the waiting edits save at once.
      folderThere = true;
      await act(async () => {
        window.dispatchEvent(new Event("focus"));
        await new Promise((resolve) => setImmediate(resolve));
      });
      await settle();
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
    } finally {
      probe.mockRestore();
      save.mockRestore();
      vi.useRealTimers();
    }
  });

  it("holds auto-save while paused and starts a new interval when resumed", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      act(() => actions.setAutoSavePaused(true));
      // The interval already running and an edit made during the hold both wait.
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);

      act(() => actions.setAutoSavePaused(false));
      await act(() => vi.advanceTimersByTimeAsync(119_000));
      expect(documents().autoSaveStatus).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("auto-saves at this device's Auto-Save Interval, not a fixed two minutes", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    act(() => receiveActiveAppSettingsUpdate({ autoSave: true, autoSaveIntervalMinutes: 5 }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      await act(() => vi.advanceTimersByTimeAsync(299_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      receiveActiveAppSettingsUpdate({ autoSave: true, autoSaveIntervalMinutes: 2 });
    }
  });

  it("saves nothing on its own with Auto-Save off, and starts a new interval when it is turned back on", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      // The interval this edit starts is dropped when Auto-Save is turned off in Engine Settings.
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      act(() => receiveActiveAppSettingsUpdate({ autoSave: false }));
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
      // A device setting: the project itself has nothing new to save.
      expect(documents().projectDirty).toBe(false);

      // Turned back on with the project still open: a new interval starts, without another edit.
      act(() => receiveActiveAppSettingsUpdate({ autoSave: true }));
      await act(() => vi.advanceTimersByTimeAsync(119_000));
      expect(documents().autoSaveStatus).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      receiveActiveAppSettingsUpdate({ autoSave: true, autoSaveIntervalMinutes: 2 });
    }
  });

  it("saves nothing while a game covers the editor, and starts a new interval once it is back", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.saveAll());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 2)));
      act(() => setEditorQuiet(true));
      // The save that comes due during Play waits for the editor.
      await act(() => vi.advanceTimersByTimeAsync(300_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(documents().dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);

      act(() => setEditorQuiet(false));
      await act(() => vi.advanceTimersByTimeAsync(119_000));
      expect(documents().autoSaveStatus).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state !== "saved"; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
          await new Promise((resolve) => setImmediate(resolve));
        });
      }
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().dirtyDocuments).toHaveLength(0);
    } finally {
      setEditorQuiet(false);
      vi.useRealTimers();
    }
  });

  it("holds the editor viewports' frames for the whole Save All and releases them when it saves or fails", async () => {
    const actions = await openProject();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    const transitions: boolean[] = [];
    const unsubscribe = subscribeEditorViewportFrameHold((held) => transitions.push(held));
    const saveProject = ProjectService.prototype.saveProject;
    const heldWhileSaving: (boolean | undefined)[] = [];
    const save = vi.spyOn(ProjectService.prototype, "saveProject").mockImplementation(function (this: ProjectService, ...args) {
      heldWhileSaving.push(transitions.at(-1));
      return saveProject.apply(this, args);
    });
    try {
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
      expect(await act(() => actions.saveAll())).toBe("saved");
      expect(heldWhileSaving).toEqual([true]);
      expect(transitions.at(-1)).toBe(false);

      save.mockRejectedValueOnce(new Error("Storage unavailable"));
      await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
      await expect(act(() => actions.saveAll())).rejects.toThrow("Storage unavailable");
      expect(transitions.at(-1)).toBe(false);

      // Each of the two took the hold once and gave it back.
      expect(transitions).toEqual([false, true, false, true, false]);
    } finally {
      save.mockRestore();
      unsubscribe();
    }
  });

  it("reports a Scene's failed load as dismissed only when its dialog is closed", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const actions = await openProject();
    const level = await createScene(actions, "Level");
    await saveAndSwitchScene(actions, level.path);
    const dismissed = vi.fn();
    const unsubscribe = actions.onSceneLoadDismissed(dismissed);
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockRejectedValueOnce(new Error("The Scene could not be decoded."));
    try {
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      expect(screen.getByTestId("scene-loading-dialog")).toBeTruthy();
      expect(dismissed).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(dismissed).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
      error.mockRestore();
      unsubscribe();
    }
  });

  it("pauses texture encodes while a Scene loads behind Loading Document, and resumes them when it opens, fails or is cancelled", async () => {
    const actions = await openProject();
    const level = await createScene(actions, "Level");
    await saveAndSwitchScene(actions, level.path);
    let encodesPaused: boolean | null = null;
    const unsubscribe = onEncodeQueuePause((paused) => { encodesPaused = paused; });
    const reads: Array<{ finish: () => void; fail: (error: Error) => void }> = [];
    const realLoad = ProjectService.prototype.loadDocument;
    const read = vi.spyOn(ProjectService.prototype, "loadDocument").mockImplementation(async function (this: ProjectService, kind, path, options) {
      if (kind === "scene") await new Promise<void>((finish, fail) => { reads.push({ finish, fail }); });
      return realLoad.call(this, kind, path, options);
    });
    try {
      expect(encodesPaused).toBe(false);
      let opening!: Promise<void>;
      act(() => { opening = actions.openDocument(sceneRef(MAIN_SCENE_FILE)); });
      await waitFor(() => expect(reads).toHaveLength(1));
      expect(encodesPaused).toBe(true);
      await act(async () => { reads[0]!.finish(); await opening; });
      expect(documents().activeDocumentId).toBe(MAIN_SCENE_ID);
      expect(encodesPaused).toBe(false);

      act(() => { opening = actions.openDocument(sceneRef(level.path)); });
      await waitFor(() => expect(reads).toHaveLength(2));
      expect(encodesPaused).toBe(true);
      await act(async () => { reads[1]!.fail(new Error("The Scene could not be decoded.")); await opening; });
      expect(screen.getByTestId("scene-loading-dialog").textContent).toContain("Close");
      expect(encodesPaused).toBe(false);

      act(() => { opening = actions.openDocument(sceneRef(level.path)); });
      await waitFor(() => expect(reads).toHaveLength(3));
      expect(encodesPaused).toBe(true);
      // Returning to the open Main Scene cancels the pending load.
      await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
      expect(encodesPaused).toBe(false);
      await act(async () => { reads[2]!.finish(); await opening; });
      expect(documents().activeDocumentId).toBe(MAIN_SCENE_ID);
      expect(encodesPaused).toBe(false);
    } finally {
      for (const pending of reads) pending.finish();
      read.mockRestore();
      unsubscribe();
    }
  });

});

describe("DocumentProvider narrow subscriptions", () => {
  /** Counts each render of a subscriber and keeps the value it rendered with. */
  function counter<T>(useValue: () => T) {
    const probe = { renders: 0, value: undefined as T | undefined };
    function Subscriber() {
      probe.value = useValue();
      probe.renders += 1;
      return null;
    }
    return { probe, Subscriber };
  }

  it("re-renders a document's subscribers for that document only, and action-only consumers never", async () => {
    const classId = documentId({ kind: "graph", path: BASIC_2D_CLASS_FILE });
    const sceneContent = counter(() => useOpenDocument(MAIN_SCENE_ID)?.content);
    const sceneDirty = counter(() => useDocumentDirty(MAIN_SCENE_ID));
    const classContent = counter(() => useOpenDocument(classId)?.content);
    const classDirty = counter(() => useDocumentDirty(classId));
    const active = counter(() => useActiveDocumentId());
    const actionsOnly = counter(() => useDocumentActions());
    const registry = counter(() => useRegistryState());
    const actions = await openProject(
      <>
        <sceneContent.Subscriber />
        <sceneDirty.Subscriber />
        <classContent.Subscriber />
        <classDirty.Subscriber />
        <active.Subscriber />
        <actionsOnly.Subscriber />
        <registry.Subscriber />
      </>,
    );
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.openDocument({ kind: "graph", path: BASIC_2D_CLASS_FILE, label: "Main" }));
    const renders = () => ({
      sceneContent: sceneContent.probe.renders,
      sceneDirty: sceneDirty.probe.renders,
      classContent: classContent.probe.renders,
      classDirty: classDirty.probe.renders,
      active: active.probe.renders,
      actionsOnly: actionsOnly.probe.renders,
      registry: registry.probe.renders,
    });
    const opened = renders();
    const registryState = registry.probe.value;

    // The first edit of Main dirties it; the second keeps it dirty.
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    expect(sceneContent.probe.value).toBe(openScene(MAIN_SCENE_ID));
    expect(sceneDirty.probe.value).toBe(true);
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    expect(sceneContent.probe.value).toBe(openScene(MAIN_SCENE_ID));
    expect(renders()).toEqual({
      ...opened,
      sceneContent: opened.sceneContent + 2,
      sceneDirty: opened.sceneDirty + 1,
    });
    expect(registry.probe.value).toBe(registryState);

    // A tab switch reaches the active tab's readers only.
    const edited = renders();
    act(() => actions.setActiveDocument(MAIN_SCENE_ID));
    expect(active.probe.value).toBe(MAIN_SCENE_ID);
    expect(renders()).toEqual({ ...edited, active: edited.active + 1 });
  });

  it("keeps tab and dirty lists through further edits of a dirty document", async () => {
    const tabs = counter(() => useOpenDocumentTabs());
    const save = counter(() => useSaveState());
    const actions = await openProject(
      <>
        <tabs.Subscriber />
        <save.Subscriber />
      </>,
    );
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    expect(tabs.probe.value?.find((doc) => doc.id === MAIN_SCENE_ID)?.dirty).toBe(true);
    expect(save.probe.value?.dirtyDocuments.map((doc) => doc.id)).toEqual([MAIN_SCENE_ID]);
    const dirtyTabs = tabs.probe.value;
    const dirtySave = save.probe.value;
    const rendered = { tabs: tabs.probe.renders, save: save.probe.renders };

    // Each edit replaces the Scene's ref with an equal copy: nothing a tab shows changes.
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    await act(() => actions.applySceneChange(MAIN_SCENE_ID, movedScene(openScene(MAIN_SCENE_ID), 1)));
    expect(tabs.probe.value).toBe(dirtyTabs);
    expect(save.probe.value).toBe(dirtySave);
    expect({ tabs: tabs.probe.renders, save: save.probe.renders }).toEqual(rendered);

    // Saving clears the dirty flag, and both lists show it.
    await act(() => actions.saveAll());
    expect(tabs.probe.value?.find((doc) => doc.id === MAIN_SCENE_ID)?.dirty).toBe(false);
    expect(save.probe.value?.dirtyDocuments).toEqual([]);
  });
});

describe("DocumentProvider unsaved new assets", () => {
  /** A project with a Data Definition created as the Content Browser creates it: held unsaved. */
  async function withUnsavedDefinition() {
    const actions = await openProject();
    const registry = documents().assetRegistry!;
    const stats = await act(() => createProjectAsset({ registry, pending: true, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    const disk = new OpfsStorageAdapter();
    await disk.openDocumentsProject("Stable");
    const statsId = documentId({ kind: "data-definition", path: stats.path });
    return { actions, registry, stats, statsId, disk };
  }

  const addHpField = (actions: DocumentActions, id: string) => act(() => actions.applyAssetDocumentChange(id, {
    kind: "dataDefinition", fields: [{ id: "hp", name: "HP", typeId: "number", defaultValue: 10 }],
  }));

  it("keeps a new asset out of the project folder, readable and marked unsaved, until Save All writes it", async () => {
    const { actions, registry, stats, disk } = await withUnsavedDefinition();

    expect(await disk.exists(stats.path)).toBe(false);
    expect(documents().unsavedAssets).toEqual([{ path: stats.path, label: "Stats" }]);
    expect(registry.getByGuid(stats.header.guid)?.path).toBe(stats.path);
    expect((await registry.readAssetDocument(stats.header.guid)).name).toBe("Stats");

    expect(await act(() => actions.saveAll())).toBe("saved");

    expect(readHassetHeader(await disk.readBinary(stats.path)).guid).toBe(stats.header.guid);
    expect(documents().unsavedAssets).toEqual([]);
  });

  it("reopens a closed unsaved asset behind the active tab from memory, as a Text Editor commit does", async () => {
    const { actions, stats, statsId, disk } = await withUnsavedDefinition();
    await act(() => actions.openDocument(sceneRef(MAIN_SCENE_FILE)));

    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "" }, { activate: false }));

    expect(documents().activeDocumentId).toBe(MAIN_SCENE_ID);
    const reopened = documents().openDocuments.find((doc) => doc.id === statsId);
    expect(reopened?.content).toMatchObject({ kind: "dataDefinition" });
    expect(await disk.exists(stats.path)).toBe(false);
  });

  it("writes an unsaved asset's open edits, never its creation content over them", async () => {
    const { actions, stats, statsId, disk } = await withUnsavedDefinition();
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));
    await addHpField(actions, statsId);
    const writes = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary");

    try {
      expect(await act(() => actions.saveAll())).toBe("saved");
      // The document is saved into memory first, then the file is written once, with it.
      expect(writes.mock.calls.filter(([path]) => path === stats.path)).toHaveLength(1);
    } finally {
      writes.mockRestore();
    }

    const saved = await decodeAssetDocument(await disk.readBinary(stats.path));
    expect((saved.payload as { fields?: { name: string }[] }).fields?.map((field) => field.name)).toEqual(["HP"]);
    expect(documents().dirtyDocuments).toEqual([]);
  });

  /**
   * The asset is created with fake timers on, after a Save All that drops any
   * interval opening the project started, so its creation starts the interval.
   */
  async function withAutoSavedDefinition(before?: (actions: DocumentActions) => void) {
    const actions = await openProject();
    await act(() => actions.saveAll());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    before?.(actions);
    const stats = await act(() => createProjectAsset({ registry: documents().assetRegistry!, pending: true, rootId: "project", folderRelative: "", type: "DataDefinition", name: "Stats" }));
    act(() => actions.noteAssetsCreated());
    const disk = new OpfsStorageAdapter();
    await disk.openDocumentsProject("Stable");
    return { actions, stats, statsId: documentId({ kind: "data-definition", path: stats.path }), disk };
  }

  /** Lets a started auto-save's own timers and storage I/O run until it settles. */
  async function settleAutoSave() {
    for (let i = 0; i < 1_000 && documents().autoSaveStatus?.state === "saving"; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
        await new Promise((resolve) => setImmediate(resolve));
      });
    }
  }

  it("auto-saves a never-saved asset two minutes after it is created, writing its open edits once", async () => {
    try {
      const { actions, stats, statsId, disk } = await withAutoSavedDefinition();
      await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));
      await addHpField(actions, statsId);
      const writes = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary");
      try {
        await act(() => vi.advanceTimersByTimeAsync(119_000));
        expect(documents().autoSaveStatus).toBeNull();
        expect(await disk.exists(stats.path)).toBe(false);
        await act(() => vi.advanceTimersByTimeAsync(1_000));
        await settleAutoSave();
        expect(documents().autoSaveStatus).toEqual({ state: "saved" });
        // The document is saved into memory first, then the file is written once, with it.
        expect(writes.mock.calls.filter(([path]) => path === stats.path)).toHaveLength(1);
      } finally {
        writes.mockRestore();
      }
      const saved = await decodeAssetDocument(await disk.readBinary(stats.path));
      expect((saved.payload as { fields?: { name: string }[] }).fields?.map((field) => field.name)).toEqual(["HP"]);
      expect(documents().unsavedAssets).toEqual([]);
      expect(documents().dirtyDocuments).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("writes no new asset with Auto-Save off, and starts a new interval when it is turned on or the interval changes", async () => {
    try {
      const { stats, disk } = await withAutoSavedDefinition(() => act(() => receiveActiveAppSettingsUpdate({ autoSave: false })));
      await act(() => vi.advanceTimersByTimeAsync(600_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(await disk.exists(stats.path)).toBe(false);

      act(() => receiveActiveAppSettingsUpdate({ autoSave: true }));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      // A five-minute interval replaces the two-minute one that had a minute left.
      act(() => receiveActiveAppSettingsUpdate({ autoSaveIntervalMinutes: 5 }));
      await act(() => vi.advanceTimersByTimeAsync(299_000));
      expect(documents().autoSaveStatus).toBeNull();
      expect(await disk.exists(stats.path)).toBe(false);
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      await settleAutoSave();
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(readHassetHeader(await disk.readBinary(stats.path)).guid).toBe(stats.header.guid);
      expect(documents().unsavedAssets).toEqual([]);
    } finally {
      vi.useRealTimers();
      receiveActiveAppSettingsUpdate({ autoSave: true, autoSaveIntervalMinutes: 2 });
    }
  });

  it("keeps a new asset unsaved when Auto-Save cannot write it, without a prompt, and writes it on the next auto-save", async () => {
    try {
      const { stats, disk } = await withAutoSavedDefinition();
      const write = OpfsStorageAdapter.prototype.writeBinary;
      const refuse = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary").mockImplementation(function(this: OpfsStorageAdapter, path, data) {
        return path === stats.path ? Promise.reject(new Error("Disk refused the file.")) : write.call(this, path, data);
      });
      try {
        await act(() => vi.advanceTimersByTimeAsync(120_000));
        await settleAutoSave();
      } finally {
        refuse.mockRestore();
      }
      expect(documents().autoSaveStatus).toMatchObject({ state: "error" });
      expect(documents().saveFailed).toBeNull();
      expect(documents().unsavedAssets.map((asset) => asset.path)).toEqual([stats.path]);
      expect(await disk.exists(stats.path)).toBe(false);

      // Nothing else changed: the failed write alone starts the next interval.
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      await settleAutoSave();
      expect(documents().autoSaveStatus).toEqual({ state: "saved" });
      expect(documents().unsavedAssets).toEqual([]);
      expect(readHassetHeader(await disk.readBinary(stats.path)).guid).toBe(stats.header.guid);
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists a never-saved asset as unsaved work when the project closes, and Discard drops it from the catalog", async () => {
    const { actions, registry, stats, disk } = await withUnsavedDefinition();

    expect(await act(() => actions.closeProject())).toMatchObject({
      outcome: "unsaved", dirty: [], projectDirty: false, unsavedAssets: [{ path: stats.path, label: "Stats" }],
    });
    act(() => actions.discardUnsavedAssets());

    expect(registry.getByGuid(stats.header.guid)).toBeUndefined();
    expect(documents().unsavedAssets).toEqual([]);
    expect(await act(() => actions.closeProject())).toEqual({ outcome: "closed" });
    expect(await disk.exists(stats.path)).toBe(false);
  });

  it("deletes an unsaved asset from memory, leaving nothing for Save All to write", async () => {
    const { actions, registry, stats, disk } = await withUnsavedDefinition();
    await act(() => actions.openDocument({ kind: "data-definition", path: stats.path, label: "Stats" }));

    // As Content Browser Delete does: close the tab, then delete the asset.
    act(() => actions.closeDocumentsForPaths([stats.path]));
    await act(() => registry.deleteAsset(stats.header.guid));
    expect(documents().unsavedAssets).toEqual([]);
    expect(documents().openDocuments.some((doc) => doc.ref.path === stats.path)).toBe(false);

    await act(() => actions.saveAll());
    expect(await disk.exists(stats.path)).toBe(false);
  });

  it("keeps a new asset unsaved and names it in Save Failed when its file cannot be written", async () => {
    const { actions, registry, stats, disk } = await withUnsavedDefinition();
    const write = OpfsStorageAdapter.prototype.writeBinary;
    const refuse = vi.spyOn(OpfsStorageAdapter.prototype, "writeBinary").mockImplementation(function(this: OpfsStorageAdapter, path, data) {
      return path === stats.path ? Promise.reject(new Error("Disk refused the file.")) : write.call(this, path, data);
    });
    try {
      expect(await act(() => actions.saveAll())).toBe("assets-failed");
    } finally {
      refuse.mockRestore();
    }
    expect(documents().saveFailed).toEqual({
      purpose: "save", documents: [], assets: [{ path: stats.path, label: "Stats", error: "Disk refused the file." }], moved: [],
    });
    expect(documents().unsavedAssets.map((asset) => asset.path)).toEqual([stats.path]);
    expect((await registry.readAssetDocument(stats.header.guid)).name).toBe("Stats");
    expect(await disk.exists(stats.path)).toBe(false);
  });
});
