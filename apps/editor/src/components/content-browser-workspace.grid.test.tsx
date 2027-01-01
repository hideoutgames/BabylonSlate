import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import {
  cleanup,
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { zipSync } from "fflate";
import type { IndexedAsset } from "@haptic/assets";
import { AssetRegistry, createDefaultPluginSettings, createExtensionSettings, encodeAssetDocument, normalizeExtensionContributions, projectContentRoot } from "@haptic/assets";
import { extensionAssetTypes } from "../lib/extension-asset-types";
import { MemoryStorageAdapter, PendingWriteStorage } from "@haptic/vfs";
import { createThumbnailVersionStore, DocumentationContext, TREE_ROW_HEIGHT, type DocumentationHost, type ThumbnailVersionStore } from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { ContentBrowserWorkspace } from "./content-browser-workspace";
import { KeybindProvider } from "../context/keybind-context";
import { PlayContext, type PlayContextValue } from "../context/play-context-hooks";
import { subscribeModelThumbnailJobs, type ModelThumbnailJob } from "../lib/model-thumbnail-queue";
import {
  CONTENT_BROWSER_GRID_GAP_PX,
  CONTENT_BROWSER_GRID_PAD_PX,
  CONTENT_BROWSER_TILE_HEIGHT_PX,
  CONTENT_BROWSER_TILE_WIDTH_PX,
} from "../lib/content-browser-grid";

const { docs, loadAssetThumbnail, layout } = vi.hoisted(() => {
  const loadAssetThumbnail = vi.fn<(guid: string) => Promise<Uint8Array | null>>()
    .mockResolvedValue(new Uint8Array([1, 2, 3]));
  const docs = {
    projectGuid: "thumbnail-project",
    projectDocument: { settings: {
      pluginOverrides: {},
      gameInstanceClass: null as string | null,
      editorUtilityObjects: [] as string[],
      startupSceneGuid: "",
      twoD: { pixelPerfect: false, nearestTextures: false },
    } },
    assetRegistry: null as unknown,
    registryEpoch: 1,
    encodingTextures: new Set<string>(),
    refreshAssetRegistry: vi.fn(),
    saveAll: vi.fn(async () => "saved"),
    noteAssetsCreated: vi.fn(),
    renameAsset: (guid: string, name: string): Promise<IndexedAsset> =>
      (docs.assetRegistry as { renameAsset: (guid: string, name: string) => Promise<IndexedAsset> }).renameAsset(guid, name),
    repathDocument: vi.fn(),
    repathProjectFolder: vi.fn(),
    openDocument: vi.fn(),
    closeDocumentsForPaths: vi.fn(),
    repairAfterAssetDelete: vi.fn(async () => {}),
    replaceClassReferencesBeforeDelete: vi.fn(async () => {}),
    openDocuments: [] as unknown[],
    dirtyDocuments: [] as unknown[],
    unsavedAssets: [] as { path: string; label: string }[],
    setActiveDocument: vi.fn(),
    tabOrder: [] as string[],
    readAssetChunk: vi.fn<(path: string, chunkId: string) => Promise<Uint8Array | null>>(),
    ensureAssetDocument: vi.fn(async (ref: { path: string }) => ref.path),
    applyAssetDocumentChange: vi.fn<(id: string, next: Record<string, unknown>) => Promise<boolean>>().mockResolvedValue(true),
    loadAssetThumbnail,
    writeAssetThumbnail: vi.fn(async () => {}),
    thumbnailsEnabled: true,
    // Set below: hoisted code runs before the imports it would need.
    thumbnailVersions: null as unknown as ThumbnailVersionStore,
    pluginDescriptors: [] as unknown[],
    showPluginContent: false,
    sourceControl: {
      enabled: false,
      requestRefresh: vi.fn(),
      lockStateForPath: vi.fn<() => "mine" | null>().mockReturnValue(null),
      transferLock: vi.fn(async () => {}),
      lockForPath: () => null,
      lockedByOther: () => null,
      refuseIfTheirs: () => null,
    },
    activeDocumentId: "content-browser",
    authoringLock: { readOnly: false, reason: null as string | null, revision: 0 },
    getAuthoringLock: () => docs.authoringLock,
    extensionSnapshot: { entries: [], commands: [], assetTypes: [] as unknown[], diagnostics: [] },
    extensionService: {
      subscribe: () => () => {},
      getSnapshot: () => docs.extensionSnapshot,
    },
  };
  return { docs, loadAssetThumbnail, layout: { phone: false } };
});
docs.thumbnailVersions = createThumbnailVersionStore();

vi.mock("../shell/use-platform-layout", () => ({
  usePhoneLayout: () => layout.phone,
  usePhoneTouchSizing: () => layout.phone,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => docs));

// The MSDF generator's worker cannot run in jsdom: its client is the external boundary.
const msdf = vi.hoisted(() => ({ generate: vi.fn() }));
vi.mock("@haptic/assets/msdf-atlas-client", () => ({
  generateMsdfAtlasInWorker: (...args: unknown[]) => msdf.generate(...args),
}));

/** The provider's pending target, which its consumers follow. */
const projectSearch = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let pendingTarget: unknown = null;
  const set = (target: unknown) => {
    pendingTarget = target;
    for (const listener of listeners) listener();
  };
  return {
    set,
    get: () => pendingTarget,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    clearPendingTarget: () => set(null),
  };
});
vi.mock("../context/project-search-context", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    useProjectSearch: () => ({
      pendingTarget: useSyncExternalStore(projectSearch.subscribe, projectSearch.get),
      clearPendingTarget: projectSearch.clearPendingTarget,
    }),
  };
});

vi.mock("../context/validation-context", () => ({
  useValidation: () => ({ diagnostics: [] }),
}));

function texture(index: number): IndexedAsset {
  return {
    rootId: "project",
    path: `assets/tex-${index}.hasset`,
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: `tex-${index}`,
      type: "Texture",
      name: `tex-${index}`,
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      parentClass: null,
      payload: {},
      chunks: [],
    },
  };
}

/** `AssetRegistry.notingSelection`, less the note. */
const notingSelection = (_items: unknown, _rootId: string, _folder: string, work: () => Promise<unknown>) => work();

function installRegistry(assets: IndexedAsset[], folders: string[] = []) {
  const root = projectContentRoot();
  docs.assetRegistry = {
    isCodeSourceMissing: () => false,
      sourceFilePaths: () => new Set<string>(),
    getRoot: (id: string) => (id === "project" ? root : undefined),
    list: () => assets,
    folderTree: () => ({
      name: "assets",
      path: "assets",
      children: folders.map((name) => ({
        name,
        path: `assets/${name}`,
        children: [],
        assets: assets
          .filter((asset) => asset.path.startsWith(`assets/${name}/`))
          .map((asset) => asset.header.guid),
      })),
      assets: assets
        .filter(
          (asset) =>
            !folders.some((name) => asset.path.startsWith(`assets/${name}/`)),
        )
        .map((asset) => asset.header.guid),
    }),
    getByGuid: (guid: string) =>
      assets.find((asset) => asset.header.guid === guid),
    notingSelection,
    // Rename, Rename Folder and New Asset check the path a name gives; these paths fit every host.
    renamedAssetPath: (guid: string) => assets.find((asset) => asset.header.guid === guid)?.path ?? "",
    folderMoveError: () => null,
    folderDeleteError: () => null,
    newAssetPath: (_rootId: string, folder: string, name: string, suffix: string) => (folder ? `${folder}/${name}${suffix}` : `${name}${suffix}`),
  };
}

/** A real registry over memory storage holding `files`, for what only the index and the disk decide. */
async function registryOnDisk(files: Record<string, { type: string; guid: string } | Uint8Array>) {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  for (const [path, file] of Object.entries(files)) {
    await storage.mkdir(path.slice(0, path.lastIndexOf("/")), true);
    await storage.writeBinary(path, file instanceof Uint8Array ? file : await encodeAssetDocument({ ...file, name: file.guid, version: 1, payload: {} }));
  }
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  return { storage, registry };
}

/** A picked `.zip` holding `entries`, readable as the import input reads files. */
function zipFile(name: string, entries: Record<string, Uint8Array>): File {
  const bytes = zipSync(entries);
  const file = new File([bytes], name);
  Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.slice().buffer });
  return file;
}

/** jsdom has no PointerEvent; preserve the fields used by row gestures. */
function tapTreeRow(row: Element, pointerType: "mouse" | "touch" = "mouse") {
  for (const type of ["pointerdown", "pointerup"]) {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 8,
      clientY: 8,
    });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      pointerType: { value: pointerType },
      isPrimary: { value: true },
    });
    fireEvent(row, event);
  }
}

const clientWidthDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientWidth",
);
const clientHeightDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "clientHeight",
);

function stubGridSize(width: number, height: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      if (
        (this as HTMLElement).getAttribute?.("data-testid") ===
        "content-browser-asset-grid"
      ) {
        return width;
      }
      return clientWidthDescriptor?.get?.call(this) ?? 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get() {
      if (
        (this as HTMLElement).getAttribute?.("data-testid") ===
        "content-browser-asset-grid"
      ) {
        return height;
      }
      return clientHeightDescriptor?.get?.call(this) ?? 0;
    },
  });
}

afterEach(async () => {
  cleanup();
  await Promise.resolve();
  await Promise.resolve();
  loadAssetThumbnail.mockClear();
  docs.thumbnailsEnabled = true;
  docs.thumbnailVersions = createThumbnailVersionStore();
  docs.encodingTextures = new Set();
  layout.phone = false;
  docs.openDocument.mockClear();
  docs.readAssetChunk.mockReset().mockResolvedValue(null);
  docs.setActiveDocument.mockClear();
  docs.repathDocument.mockClear();
  docs.repathProjectFolder.mockClear();
  docs.closeDocumentsForPaths.mockClear();
  docs.refreshAssetRegistry.mockReset();
  docs.saveAll.mockReset().mockResolvedValue("saved");
  docs.noteAssetsCreated.mockReset();
  docs.registryEpoch = 1;
  docs.sourceControl.enabled = false;
  docs.sourceControl.lockStateForPath.mockReset().mockReturnValue(null);
  docs.sourceControl.transferLock.mockReset().mockResolvedValue(undefined);
  projectSearch.set(null);
  docs.openDocuments = [];
  docs.dirtyDocuments = [];
  docs.unsavedAssets = [];
  docs.extensionSnapshot = { ...docs.extensionSnapshot, assetTypes: [] };
  docs.pluginDescriptors = [];
  docs.showPluginContent = false;
  docs.projectDocument.settings.gameInstanceClass = null;
  docs.projectDocument.settings.editorUtilityObjects = [];
  docs.projectDocument.settings.startupSceneGuid = "";
  docs.authoringLock = { readOnly: false, reason: null, revision: 0 };
  docs.replaceClassReferencesBeforeDelete.mockReset().mockResolvedValue(undefined);
  docs.repairAfterAssetDelete.mockClear();
  if (clientWidthDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      "clientWidth",
      clientWidthDescriptor,
    );
  }
  if (clientHeightDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      "clientHeight",
      clientHeightDescriptor,
    );
  }
});

describe("Assign Skeleton", () => {
  const bone = (name: string, parent: string | null) => ({ name, parent, position: [0, parent ? 1 : 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  const BODY = [bone("root", null), bone("hips", "root")];
  const ARM = [...BODY, bone("arm", "hips")];
  const HAND = [...ARM, bone("hand", "arm")];
  const entry = (guid: string, type: string, payload: Record<string, unknown>): IndexedAsset => {
    const asset = texture(0);
    return { ...asset, path: `assets/${guid}.hasset`, header: { ...asset.header, guid, type, name: guid, payload } };
  };

  it("keeps the bones another Model added to the Skeleton while they are unsaved", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([
      entry("shared-rig", "Skeleton", { modelGuid: "", kind: "skin", bones: BODY }),
      entry("other-rig", "Skeleton", { modelGuid: "", kind: "skin", bones: BODY }),
      entry("rogue-rig", "Skeleton", { modelGuid: "", kind: "skin", bones: ARM }),
      entry("rogue", "Model", { materialSlots: [], skeletonGuid: "rogue-rig" }),
    ]);
    // Knight went onto the shared Skeleton first, and that is not saved yet.
    docs.openDocuments = [{ id: "assets/shared-rig.hasset", ref: { path: "assets/shared-rig.hasset" }, content: { modelGuid: "", kind: "skin", bones: HAND } }];
    render(<ContentBrowserWorkspace />);
    const assign = async (skeletonGuid: string) => {
      docs.applyAssetDocumentChange.mockClear();
      fireEvent.contextMenu(screen.getByTestId("content-item-assets/rogue.hasset"));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Assign Skeleton…" }));
      fireEvent.click(await screen.findByTestId(`search-item-${skeletonGuid}`));
      await waitFor(() => expect(docs.applyAssetDocumentChange).toHaveBeenCalledWith("assets/rogue.hasset", { skeletonGuid }));
      await waitFor(() => expect(screen.queryByTestId("content-browser-assign-skeleton-picker")).toBeNull());
      return docs.applyAssetDocumentChange.mock.calls.map(([id]) => id);
    };
    // Rogue's bones are all there already; written from the saved Skeleton they would replace the unsaved ones.
    expect(await assign("shared-rig")).toEqual(["assets/rogue.hasset"]);
    expect(await assign("other-rig")).toEqual(["assets/rogue.hasset", "assets/other-rig.hasset"]);
    expect(docs.applyAssetDocumentChange).toHaveBeenLastCalledWith("assets/other-rig.hasset", expect.objectContaining({ bones: ARM.map((entry) => expect.objectContaining({ name: entry.name })) }));
  });

  it("says that no other Skeleton matches when the project has some and none do", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([
      entry("rogue-rig", "Skeleton", { modelGuid: "", kind: "skin", bones: ARM }),
      entry("raptor-rig", "Skeleton", { modelGuid: "", kind: "skin", bones: [bone("tail", null)] }),
      entry("rogue", "Model", { materialSlots: [], skeletonGuid: "rogue-rig" }),
    ]);
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/rogue.hasset"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Assign Skeleton…" }));
    expect((await screen.findByTestId("content-browser-assign-skeleton-picker")).textContent).toContain("No Other Skeleton Has Matching Bones");
  });

  it("retargets an Animation from its open document and the Skeleton's, saved or not", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([
      entry("rig", "Skeleton", { modelGuid: "old-model", kind: "skin", bones: BODY }),
      entry("walk", "Animation", { clipName: "Walk", modelGuid: "old-model", skeletonGuid: "walk-rig" }),
      ...["old-model", "new-model", "walk-model"].map((guid) => entry(guid, "Model", { materialSlots: [] })),
    ]);
    docs.openDocuments = [
      { id: "assets/rig.hasset", ref: { path: "assets/rig.hasset" }, content: { modelGuid: "new-model", kind: "skin", bones: BODY } },
      { id: "assets/walk.hasset", ref: { path: "assets/walk.hasset" }, content: { clipName: "Walk", modelGuid: "walk-model", skeletonGuid: "walk-rig" } },
    ];
    docs.readAssetChunk.mockImplementation(async (path) => path === "assets/new-model.hasset" ? new Uint8Array([1]) : null);
    render(
      <PlayContext.Provider value={{ ensureSharedEngine: () => ({}) } as unknown as PlayContextValue}>
        <ContentBrowserWorkspace />
      </PlayContext.Provider>,
    );
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/walk.hasset"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Retarget…" }));
    fireEvent.click(await screen.findByTestId("search-item-rig"));
    await screen.findByTestId("content-browser-retarget-errors");
    expect(docs.readAssetChunk.mock.calls.map(([path]) => path)).toEqual(["assets/new-model.hasset", "assets/walk-model.hasset"]);
  });
});

describe("ContentBrowserWorkspace referenced Class deletion", () => {
  function classAndScene(folder = "assets") {
    const actorClass = texture(0);
    actorClass.path = `${folder}/Hero.class.hasset`;
    actorClass.header = { ...actorClass.header, type: "Class", name: "Hero", guid: "hero" };
    const scene = texture(1);
    scene.path = "assets/main.scene.hasset";
    scene.header = { ...scene.header, type: "Scene", name: "main", guid: "main" };
    return { actorClass, scene };
  }

  beforeEach(() => {
    docs.thumbnailsEnabled = false;
  });

  it("requires a second confirmation for unsaved Class usages and preserves both assets on Back", async () => {
    const { actorClass, scene } = classAndScene();
    const content = { actors: [{ classId: "Hero", components: [] }] };
    docs.openDocuments = [{ ref: { path: scene.path }, content }];
    installRegistry([actorClass, scene]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${actorClass.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));

    await waitFor(() => {
      expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false);
      expect(screen.getByTestId("content-browser-delete-dialog").textContent).toContain("main");
    });
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    expect(screen.getByTestId("content-browser-delete-references-confirmation").textContent).toContain("Hero → None");
    expect(docs.replaceClassReferencesBeforeDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByTestId("content-browser-delete-cancel"));
    expect(screen.getByTestId(`content-item-${actorClass.path}`)).toBeTruthy();
    expect(content.actors).toEqual([{ classId: "Hero", components: [] }]);
  });

  it("lists a usage added in an open tab while the delete dialog is showing", async () => {
    const { actorClass, scene } = classAndScene();
    installRegistry([actorClass, scene]);
    const view = render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${actorClass.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    await waitFor(() => expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByTestId("content-browser-delete-dialog").textContent).not.toContain("main");

    docs.openDocuments = [{ ref: { path: scene.path }, content: { actors: [{ classId: "Hero", components: [] }] } }];
    view.rerender(<ContentBrowserWorkspace />);
    await waitFor(() => expect(screen.getByTestId("content-browser-delete-dialog").textContent).toContain("main"));
  });

  it("allows deleting a folder when its Class referrers are also selected for deletion", async () => {
    const { actorClass, scene } = classAndScene("assets/Actors");
    scene.path = "assets/Actors/main.scene.hasset";
    scene.header.dependencies = ["hero"];
    installRegistry([actorClass, scene], ["Actors"]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-folder-assets/Actors"));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));

    await waitFor(() => {
      expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false);
    });
    expect(screen.getByRole("alertdialog", { name: "Delete Actors?" })).toBeTruthy();
    const rows = screen.getByTestId("content-browser-delete-list").querySelectorAll("li");
    expect(Array.from(rows).map((row) => row.textContent)).toEqual(["Actorsassets/Actors2 Assets"]);
  });

  it.each(["Material", "Prefab"])("deletes a referenced %s after one confirmation and updates its references", async (type) => {
    const { actorClass: asset, scene } = classAndScene();
    asset.header.type = type;
    scene.header.dependencies = ["hero"];
    installRegistry([asset, scene]);
    const deleteAsset = vi.fn(async () => {});
    Object.assign(docs.assetRegistry as object, { deleteAsset });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${asset.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));

    expect(screen.getByTestId("content-browser-delete-dialog").textContent).toContain("main");
    expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));

    // No Class is deleted, so there is nothing to replace and no second step.
    expect(screen.queryByTestId("content-browser-delete-references-confirmation")).toBeNull();
    await waitFor(() => expect(deleteAsset).toHaveBeenCalledWith("hero"));
    expect(docs.replaceClassReferencesBeforeDelete).not.toHaveBeenCalled();
    await waitFor(() => expect(docs.repairAfterAssetDelete).toHaveBeenCalledWith(new Set(["hero"]), new Set(), expect.any(Function), []));
  });

  it.each(["gameInstanceClass", "editorUtilityObjects"] as const)(
    "requires a second confirmation for a Class assigned in Project Settings %s",
    async (setting) => {
      const { actorClass } = classAndScene();
      if (setting === "gameInstanceClass") docs.projectDocument.settings.gameInstanceClass = "Hero";
      else docs.projectDocument.settings.editorUtilityObjects = ["Hero"];
      installRegistry([actorClass]);
      render(<ContentBrowserWorkspace />);
      fireEvent.click(screen.getByTestId(`content-item-${actorClass.path}`));
      fireEvent.click(screen.getByTestId("content-browser-delete-selected"));

      await waitFor(() => {
        expect(screen.getByTestId("content-browser-delete-dialog").textContent).toContain("Project Settings");
      });
      await waitFor(() => expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false));
      fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
      expect(screen.getByTestId("content-browser-delete-references-confirmation")).toBeTruthy();
    },
  );

  it("chooses one replacement for two usages and stops deletion if updating references fails", async () => {
    const { actorClass, scene } = classAndScene();
    const replacement = { ...actorClass, path: "assets/NPC.class.hasset", header: { ...actorClass.header, guid: "npc", name: "NPC" } };
    docs.openDocuments = [{ ref: { path: scene.path }, content: { actors: [
      { id: "one", classId: "Hero", components: [] }, { id: "two", classId: "Hero", components: [] },
    ] } }];
    installRegistry([actorClass, replacement, scene]);
    const deleteAsset = vi.fn();
    Object.assign(docs.assetRegistry as object, { deleteAsset });
    docs.replaceClassReferencesBeforeDelete.mockRejectedValue(new Error("Reference write failed"));
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${actorClass.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Replace Hero" })).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Replace Hero" }));
    fireEvent.click(await screen.findByTestId("search-item-npc"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    expect(screen.getByTestId("content-browser-delete-references-confirmation").textContent).toContain("Hero → NPC");
    expect(deleteAsset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("content-browser-delete-references-confirm"));
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: "Delete Failed" }).textContent).toContain("Reference write failed"));
    expect(docs.replaceClassReferencesBeforeDelete).toHaveBeenCalledWith([
      { guid: "hero", classId: "Hero", replacement: { guid: "npc", classId: "NPC" } },
    ], new Set(["hero"]), expect.any(Function));
    expect(deleteAsset).not.toHaveBeenCalled();
    expect(screen.getByTestId(`content-item-${actorClass.path}`)).toBeTruthy();
  });

  it("tells replacement Classes of one name apart by their folders, up to the confirmation", async () => {
    const { actorClass, scene } = classAndScene();
    const named = (path: string, guid: string) => ({ ...actorClass, path, header: { ...actorClass.header, guid, name: "Enemy" } });
    docs.openDocuments = [{ ref: { path: scene.path }, content: { actors: [{ id: "one", classId: "Hero", components: [] }] } }];
    installRegistry([actorClass, named("assets/Enemy.class.hasset", "enemy"), named("assets/Forest/Enemy_2.class.hasset", "enemy-2"), scene]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${actorClass.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(await screen.findByRole("button", { name: "Replace Hero" }));
    const row = await screen.findByTestId("search-item-enemy-2");
    expect([row.textContent, row.title]).toEqual(["Enemy (Content/Forest)Class", "Enemy (Enemy_2)"]);
    expect(screen.getByTestId("search-item-enemy").textContent).toBe("Enemy (Content)Class");
    fireEvent.click(row);
    expect(screen.getByRole("button", { name: "Replace Hero" }).textContent).toContain("Enemy (Content/Forest)");
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    expect(screen.getByTestId("content-browser-delete-references-confirmation").textContent).toContain("Hero → Enemy (Content/Forest)");
  });

  it("deletes the project startup scene after one confirmation that lists Project Settings", async () => {
    const { scene } = classAndScene();
    docs.projectDocument.settings.startupSceneGuid = scene.header.guid;
    installRegistry([scene]);
    const deleteAsset = vi.fn(async () => {});
    Object.assign(docs.assetRegistry as object, { deleteAsset });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${scene.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    expect(screen.getByTestId("content-browser-delete-dialog").textContent).toContain("Project Settings");
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    expect(screen.queryByTestId("content-browser-delete-references-confirmation")).toBeNull();
    await waitFor(() => expect(deleteAsset).toHaveBeenCalledWith(scene.header.guid));
  });

  // Every setting the deletion clears, wherever it is kept: the dialog must say so first.
  it.each([
    ["the App Icon", { appIdentity: { iconTextureGuid: "tex-0" } }],
    ["the Save Game definition", { saveGame: { definitionGuid: "tex-0" } }],
    ["a Scene Layer post-process pass", { sceneLayerPostProcessStack: [{ materialGuid: "tex-0" }] }],
    ["a Color Grading lookup", { render: { effects: { colorGrading: { lutTextureGuid: "tex-0" } } } }],
    ["an extension's setting", { extensionSettings: { extension: { backdrop: "tex-0" } } }],
  ])("lists Project Settings when deleting %s", (_name, extra) => {
    const asset = texture(0);
    const settings = docs.projectDocument.settings as Record<string, unknown>;
    Object.assign(settings, extra);
    try {
      installRegistry([asset, texture(1)]);
      render(<ContentBrowserWorkspace />);
      fireEvent.click(screen.getByTestId(`content-item-${asset.path}`));
      fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
      expect(within(screen.getByRole("region", { name: "Referenced by" })).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Project Settingsproject.json"]);
    } finally {
      for (const key of Object.keys(extra)) delete settings[key];
    }
  });

  it("lists Project Settings when deleting a folder Always Package names", () => {
    const settings = docs.projectDocument.settings as Record<string, unknown>;
    settings.alwaysPackageFolders = ["assets/Props/Rocks"];
    try {
      installRegistry([{ ...texture(0), path: "assets/Props/tex-0.hasset" }, texture(1)], ["Props"]);
      render(<ContentBrowserWorkspace />);
      fireEvent.click(screen.getByTestId("content-folder-assets/Props"));
      fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
      expect(within(screen.getByRole("region", { name: "Referenced by" })).getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Project Settingsproject.json"]);
    } finally {
      delete settings.alwaysPackageFolders;
    }
  });
});

describe("ContentBrowserWorkspace moves into plugins", () => {
  const plugin = {
    pluginGuid: "tools", source: "project", folderName: "tools", readOnly: false,
    folderPath: "plugins/tools", contentPath: "plugins/tools/assets",
    settingsPath: "plugins/tools/tools.plugin.hasset",
    settings: { ...createDefaultPluginSettings({ pluginGuid: "tools", displayName: "Tool Pack" }), enabledByDefault: true },
  };

  /** Project assets beside a Characters folder, and the Tool Pack plugin with a Props folder. */
  function installPluginRegistry(assets: IndexedAsset[], references: Record<string, string[]> = {}) {
    docs.thumbnailsEnabled = false;
    docs.showPluginContent = true;
    docs.pluginDescriptors = [plugin];
    const root = projectContentRoot();
    const moveAsset = vi.fn(async (guid: string, rootId: string, { folder }: { folder: string }) =>
      ({ ...assets.find((asset) => asset.header.guid === guid)!, rootId, path: `${plugin.contentPath}/${folder}/${guid}.hasset` }));
    const moveFolder = vi.fn(async () => {}), noted = vi.fn(notingSelection);
    docs.assetRegistry = {
      isCodeSourceMissing: () => false,
      sourceFilePaths: () => new Set<string>(),
      getRoot: (id: string) => id === "project" ? root : { ...root, id, kind: "plugin", pathPrefix: plugin.contentPath },
      list: (filter?: { rootId?: string }) => assets.filter((asset) => !filter?.rootId || asset.rootId === filter.rootId),
      folderTree: (id: string) => id === "project"
        ? { name: "assets", path: "assets", assets: assets.map((asset) => asset.header.guid),
          children: [{ name: "Characters", path: "assets/Characters", children: [], assets: [] }] }
        : { name: "assets", path: plugin.contentPath, assets: [],
          children: [{ name: "Props", path: `${plugin.contentPath}/Props`, children: [], assets: [] }] },
      getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
      showReferences: (guid: string) => ({
        outbound: references[guid] ?? [],
        inbound: Object.keys(references).filter((referrer) => references[referrer]!.includes(guid)),
      }),
      moveAsset,
      moveFolder,
      notingSelection: noted,
    };
    return { moveAsset, moveFolder, noted };
  }

  /** Mouse-drag one folder tree row onto the middle of another. */
  function dragTreeRow(fromId: string, toId: string) {
    const tree = screen.getByTestId("content-browser-folder-tree");
    const ids = within(tree).getAllByTestId(/^tree-row-/).map((row) => row.dataset.testid!.slice("tree-row-".length));
    tree.getBoundingClientRect = () => ({ top: 0, left: 0, right: 240, bottom: ids.length * TREE_ROW_HEIGHT }) as DOMRect;
    const middle = (id: string) => ids.indexOf(id) * TREE_ROW_HEIGHT + TREE_ROW_HEIGHT / 2;
    const row = within(tree).getByTestId(`tree-row-${fromId}`);
    for (const [type, clientX, clientY] of [
      ["pointerdown", 10, middle(fromId)], ["pointermove", 60, middle(toId)], ["pointerup", 60, middle(toId)],
    ] as const) {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX, clientY });
      Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      fireEvent(row, event);
    }
  }

  /** Mouse-drags a grid tile's asset to the middle of a folder tree row, or by `to` pixels; `release: false` keeps it held there. */
  function dragTile(path: string, rowId: string | null, { release = true } = {}) {
    const tree = screen.getByTestId("content-browser-folder-tree");
    const ids = within(tree).getAllByTestId(/^tree-row-/).map((row) => row.dataset.testid!.slice("tree-row-".length));
    tree.getBoundingClientRect = () => ({ top: 0, left: 0, right: 240, bottom: ids.length * TREE_ROW_HEIGHT, width: 240, height: ids.length * TREE_ROW_HEIGHT }) as DOMRect;
    const [clientX, clientY] = rowId === null ? [600, 200] : [60, ids.indexOf(rowId) * TREE_ROW_HEIGHT + TREE_ROW_HEIGHT / 2];
    const tile = screen.getByTestId(`content-item-${path}`);
    const send = (target: EventTarget, type: string, x: number, y: number) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
      Object.defineProperties(event, { pointerId: { value: 1 }, pointerType: { value: "mouse" }, isPrimary: { value: true } });
      fireEvent(target as Element, event);
    };
    send(tile, "pointerdown", 500, 100);
    send(tile, "pointermove", 480, 110);
    send(tile, "pointermove", clientX!, clientY!);
    if (release) send(tile, "pointerup", clientX!, clientY!);
  }

  it("opens a tree row's tile menu, keeps a group on a row in it, and renames on the row", () => {
    installPluginRegistry([texture(0), texture(1), texture(2)]);
    render(<ContentBrowserWorkspace />);
    const tree = within(screen.getByTestId("content-browser-folder-tree"));
    const row = (path: string) => tree.getByTestId(`tree-row-${path}`);
    const menu = () => screen.queryAllByRole("menuitem").map((item) => item.dataset.testid);
    const selected = () => tree.getAllByRole("treeitem").filter((item) => item.getAttribute("aria-selected") === "true").map((item) => item.dataset.testid);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    const tileMenu = menu();
    fireEvent.contextMenu(row("assets/tex-0.hasset"));
    expect(menu()).toEqual(tileMenu);

    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    expect(selected()).toHaveLength(2);
    fireEvent.contextMenu(row("assets/tex-1.hasset"));
    expect(selected()).toHaveLength(2);
    fireEvent.contextMenu(row("assets/tex-2.hasset"));
    expect(selected()).toEqual(["tree-row-assets/tex-2.hasset"]);

    fireEvent.contextMenu(row("assets/Characters"));
    fireEvent.click(screen.getByTestId("context-menu-item-rename"));
    expect((within(row("assets/Characters")).getByRole("textbox") as HTMLInputElement).value).toBe("Characters");
  });

  it("opens the empty grid's menu for a content root's row, for that folder", () => {
    installPluginRegistry([texture(0)]);
    render(<ContentBrowserWorkspace />);
    const tree = within(screen.getByTestId("content-browser-folder-tree"));
    const menu = () => screen.queryAllByRole("menuitem").map((item) => item.dataset.testid);
    fireEvent.contextMenu(screen.getByTestId("content-browser-asset-grid"));
    const gridMenu = menu();
    tapTreeRow(tree.getByTestId("tree-row-assets/Characters"));
    fireEvent.contextMenu(tree.getByTestId("tree-row-assets"));
    expect(menu()).toEqual(gridMenu);
    expect(tree.getByTestId("tree-row-assets").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("content-item-assets/tex-0.hasset")).toBeTruthy();
  });

  it("duplicates the folder that is open in the focused tree, and selects every tile with Select All", async () => {
    installPluginRegistry([texture(0), texture(1)]);
    const duplicateFolder = vi.fn(async () => "Characters_2");
    docs.assetRegistry = { ...(docs.assetRegistry as object), duplicateFolder };
    render(<KeybindProvider><ContentBrowserWorkspace /></KeybindProvider>);
    const press = (target: HTMLElement, key: string) => {
      target.focus();
      fireEvent.keyDown(target, { key, code: `Key${key.toUpperCase()}`, ctrlKey: true });
    };
    const selected = () => document.querySelectorAll('[data-testid="content-browser-asset-grid"] [data-selected="true"]').length;
    press(screen.getByTestId("content-browser-search"), "a");
    expect(selected()).toBe(0);
    press(screen.getByTestId("content-browser-asset-grid"), "a");
    expect(selected()).toBe(3);

    const tree = screen.getByTestId("content-browser-folder-tree");
    tapTreeRow(within(tree).getByTestId("tree-row-assets/Characters"));
    press(tree, "d");
    await waitFor(() => expect(duplicateFolder).toHaveBeenCalledWith("project", "Characters", expect.anything()));
    // The content root itself is never duplicated.
    duplicateFolder.mockClear();
    tapTreeRow(within(tree).getByTestId("tree-row-assets"));
    press(tree, "d");
    await act(async () => {});
    expect(duplicateFolder).not.toHaveBeenCalled();
  });

  it("drags an asset, or the selection it is in, from the grid onto a folder of the tree, and stays in the open folder", async () => {
    const { moveAsset, noted } = installPluginRegistry([texture(0), texture(1), texture(2)], {});
    render(<ContentBrowserWorkspace />);
    const open = () => screen.getByTestId("content-browser-asset-grid").parentElement!.textContent;
    const before = open();

    // Over a folder it says where the asset goes and marks the folder; elsewhere, and over the folder it is in, nothing moves.
    dragTile("assets/tex-0.hasset", "assets/Characters", { release: false });
    expect(screen.getByTestId("content-browser-drop-hint")).toMatchObject({ dataset: { allowed: "true" }, textContent: "+tex-0 to Content/Characters" });
    expect(screen.getByTestId("tree-row-assets/Characters").dataset.dropTarget).toBe("true");
    fireEvent.blur(window);
    expect(screen.queryByTestId("content-browser-drop-hint")).toBeNull();
    expect(screen.getByTestId("tree-row-assets/Characters").dataset.dropTarget).toBeUndefined();
    dragTile("assets/tex-0.hasset", null);
    dragTile("assets/tex-0.hasset", "assets");
    expect(moveAsset).not.toHaveBeenCalled();

    dragTile("assets/tex-0.hasset", "assets/Characters");
    await waitFor(() => expect(moveAsset.mock.calls).toEqual([["tex-0", "project", { folder: "Characters" }]]));

    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-2.hasset"), { ctrlKey: true });
    dragTile("assets/tex-2.hasset", "assets/Characters");
    await waitFor(() => expect(moveAsset.mock.calls.slice(1).map(([guid]) => guid).sort()).toEqual(["tex-1", "tex-2"]));
    // The selection goes as one, so that one note tells of it.
    expect(noted.mock.calls[1]!.slice(0, 3)).toEqual([expect.arrayContaining([{ guid: "tex-1" }, { guid: "tex-2" }]), "project", "Characters"]);
    await waitFor(() => expect(docs.refreshAssetRegistry).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("tree-row-assets/Characters").getAttribute("aria-selected")).toBe("false");
    expect(open()).toBe(before);
  });

  it("moves an asset into a plugin folder from Move… after showing what the move changes", async () => {
    const { moveAsset } = installPluginRegistry([texture(0), texture(1)], { "tex-0": ["tex-1"] });
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    const dialog = screen.getByTestId("content-browser-move-dialog");
    tapTreeRow(within(dialog).getByTestId("tree-row-plugins/tools/assets/Props"));
    expect(within(dialog).getByTestId("content-browser-move-warnings").textContent).toContain("Tool Pack will use tex-1 from outside the plugin.");
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull());
    expect(moveAsset).toHaveBeenCalledWith("tex-0", "plugin:tools", { folder: "Props" });
    expect(docs.repathDocument).toHaveBeenCalledWith("texture", "assets/tex-0.hasset", "plugins/tools/assets/Props/tex-0.hasset");
    expect(docs.refreshAssetRegistry).toHaveBeenCalled();
  });

  it("moves a project folder into a plugin's root folder", async () => {
    const { moveFolder } = installPluginRegistry([]);
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-plugins/tools/assets"));
    expect(screen.queryByTestId("content-browser-move-warnings")).toBeNull();
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull());
    expect(moveFolder).toHaveBeenCalledWith("project", "Characters", "", undefined, "plugin:tools");
    expect(docs.repathProjectFolder).toHaveBeenCalledWith("assets/Characters", "plugins/tools/assets/Characters");
  });

  it("moves a tree drop into a plugin at once, but opens Move first when the drop changes plugin behaviour", async () => {
    const { moveAsset } = installPluginRegistry([texture(0), texture(1)], { "tex-0": ["tex-1"] });
    render(<ContentBrowserWorkspace />);

    dragTreeRow("assets/tex-0.hasset", "plugins/tools/assets/Props");
    const dialog = await screen.findByTestId("content-browser-move-dialog");
    expect(within(dialog).getByTestId("content-browser-move-destination").textContent).toContain("plugins/tools/assets/Props");
    expect(within(dialog).getByTestId("content-browser-move-warnings")).toBeTruthy();
    expect(moveAsset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    await waitFor(() => expect(moveAsset).toHaveBeenCalledWith("tex-0", "plugin:tools", { folder: "Props" }));

    // Project content may use a plugin's content, so this drop needs no confirmation.
    dragTreeRow("assets/tex-1.hasset", "plugins/tools/assets/Props");
    await waitFor(() => expect(moveAsset).toHaveBeenCalledWith("tex-1", "plugin:tools", { folder: "Props" }));
    expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull();
  });
});

describe("ContentBrowserWorkspace grid window", () => {
  it("uses the plugin icon only on its base folder and keeps nested folders unchanged", () => {
    docs.thumbnailsEnabled = false;
    docs.showPluginContent = true;
    const plugin = {
      pluginGuid: "tools",
      source: "project",
      folderName: "tools",
      readOnly: false,
      folderPath: "plugins/tools",
      contentPath: "plugins/tools/assets",
      settingsPath: "plugins/tools/tools.plugin.hasset",
      settings: {
        ...createDefaultPluginSettings({ pluginGuid: "tools", displayName: "Tool Pack" }),
        enabledByDefault: true,
        iconKey: "Star",
      },
    };
    docs.pluginDescriptors = [plugin];
    const root = projectContentRoot();
    docs.assetRegistry = {
      isCodeSourceMissing: () => false,
      sourceFilePaths: () => new Set<string>(),
      getRoot: (id: string) => id === "project" ? root : { ...root, id, pathPrefix: plugin.contentPath },
      list: () => [],
      folderTree: (id: string) => id === "project" ? {
        name: "assets", path: "assets", children: [], assets: [],
      } : {
        name: "assets", path: plugin.contentPath, assets: [],
        children: [{ name: "Nested", path: `${plugin.contentPath}/Nested`, children: [], assets: [] }],
      },
    };
    const { rerender } = render(<ContentBrowserWorkspace />);
    const base = screen.getByTestId("tree-row-plugins/tools/assets");
    expect(base.querySelector("svg.lucide-star")).not.toBeNull();
    expect(base.querySelector("svg[class*='lucide-folder']")).toBeNull();
    expect(screen.getByTestId("tree-row-assets").querySelector("svg.lucide-folder")).not.toBeNull();
    const nested = screen.getByTestId("tree-row-plugins/tools/assets/Nested");
    expect(nested.querySelector("svg.lucide-folder")).not.toBeNull();
    expect(nested.querySelector("svg.lucide-star")).toBeNull();

    tapTreeRow(base);
    const tile = screen.getByTestId("content-folder-plugins/tools/assets/Nested");
    expect(tile.querySelector("svg.lucide-folder")).not.toBeNull();
    expect(tile.querySelector("svg.lucide-star")).toBeNull();

    docs.pluginDescriptors = [{ ...plugin, settings: { ...plugin.settings, iconKey: "Unrecognized" } }];
    rerender(<ContentBrowserWorkspace />);
    // Its contents show, so the folder is the open one.
    expect(screen.getByTestId("tree-row-plugins/tools/assets").querySelector("svg.lucide-folder-open")).not.toBeNull();
  });

  it("reports a selected file read failure and releases the import busy state", async () => {
    installRegistry([]);
    let failRead!: (error: Error) => void;
    const read = new Promise<ArrayBuffer>((_resolve, reject) => { failRead = reject; });
    const file = new File([new Uint8Array([1])], "unreadable.png");
    Object.defineProperty(file, "arrayBuffer", { value: () => read });
    render(<ContentBrowserWorkspace />);
    fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: [file] } });
    const busyWhileReading = screen.getByTestId("content-browser-import").hasAttribute("disabled");
    await act(async () => { failRead(new Error("File access expired")); });
    expect(await screen.findByText(/unreadable.png: File access expired/)).toBeTruthy();
    expect(busyWhileReading).toBe(true);
    expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(false);
  });
  it("marks a never-saved asset and one with unsaved edits in an open tab with the unsaved star, and no other", () => {
    installRegistry([texture(0), texture(1), texture(2)]);
    docs.unsavedAssets = [{ path: "assets/tex-0.hasset", label: "tex-0" }];
    docs.dirtyDocuments = [{ id: "texture:assets/tex-1.hasset", ref: { kind: "texture", path: "assets/tex-1.hasset", label: "tex-1" }, dirty: true }];
    render(<ContentBrowserWorkspace />);
    const marker = (index: number) => within(screen.getByTestId(`content-item-assets/tex-${index}.hasset`)).queryByLabelText("Unsaved Changes");
    expect(marker(0)?.textContent).toBe("*");
    expect(marker(1)?.textContent).toBe("*");
    expect(marker(2)).toBeNull();
    // The folder tree's asset rows carry the same mark, in their names; folders never do.
    const tree = screen.getByTestId("content-browser-folder-tree");
    expect(within(tree).getByRole("treeitem", { name: "tex-0 Unsaved Changes" })).toBeTruthy();
    expect(within(tree).getByRole("treeitem", { name: "tex-1 Unsaved Changes" })).toBeTruthy();
    expect(within(tree).getByRole("treeitem", { name: "tex-2" })).toBeTruthy();
    expect(within(tree).getAllByLabelText("Unsaved Changes")).toHaveLength(2);
  });
  it("blocks other actions while a Duplicate runs and reports its failure", async () => {
    installRegistry([texture(0)]);
    let failDuplicate!: (error: Error) => void;
    const duplicateAsset = vi.fn(() => new Promise<IndexedAsset>((_resolve, reject) => { failDuplicate = reject; }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), duplicateAsset };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(true));
    await act(async () => { failDuplicate(new Error("Asset already exists: assets/tex-0_1.hasset")); });
    expect(await screen.findByText("Asset already exists: assets/tex-0_1.hasset")).toBeTruthy();
    expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(false);
  });
  it("gives a duplicate its source's thumbnail", async () => {
    installRegistry([texture(0)]);
    const png = new Uint8Array([9, 8, 7]);
    const stored = docs.loadAssetThumbnail.getMockImplementation();
    docs.loadAssetThumbnail.mockImplementation(async (guid) => guid === texture(0).header.guid ? png : null);
    docs.assetRegistry = {
      ...(docs.assetRegistry as object),
      duplicateAsset: async (guid: string, _root: string, _folder: string, options: { onCopied?: (source: string, copy: string) => void }) => {
        options.onCopied?.(guid, "copy");
        return texture(10);
      },
    };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    await waitFor(() => expect(docs.writeAssetThumbnail).toHaveBeenCalledWith("copy", png));
    docs.loadAssetThumbnail.mockImplementation(stored ?? (async () => new Uint8Array([1, 2, 3])));
  });

  it("asks to save an asset's unsaved edits before Duplicate, and copies only once they are saved", async () => {
    installRegistry([texture(0), texture(1)]);
    const calls: string[] = [];
    docs.assetRegistry = { ...(docs.assetRegistry as object), duplicateAsset: async (guid: string) => { calls.push(guid); return texture(10); } };
    const edited = { id: "texture:assets/tex-0.hasset", ref: { kind: "texture", path: "assets/tex-0.hasset", label: "tex-0" }, content: {}, dirty: true };
    docs.openDocuments = [edited];
    docs.saveAll.mockImplementation(async () => { calls.push("save"); edited.dirty = false; return "saved"; });
    render(<ContentBrowserWorkspace />);
    const duplicate = (index: number) => {
      fireEvent.contextMenu(screen.getByTestId(`content-item-assets/tex-${index}.hasset`));
      fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    };
    const idle = () => waitFor(() => expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(false));

    // Another asset's unsaved edits are no reason to ask.
    duplicate(1);
    await waitFor(() => expect(calls).toEqual(["tex-1"]));
    await idle();

    duplicate(0);
    const prompt = await screen.findByTestId("content-browser-copy-unsaved");
    expect(within(prompt).getByText("tex-0")).toBeTruthy();
    fireEvent.click(within(prompt).getByRole("button", { name: "Cancel" }));
    await idle();
    expect(calls).toEqual(["tex-1"]);

    duplicate(0);
    fireEvent.click(await screen.findByTestId("content-browser-copy-save"));
    await waitFor(() => expect(calls).toEqual(["tex-1", "save", "tex-0"]));
    await idle();
  });
  it("copies no folder whose unsaved asset Save All could not write, and says so", async () => {
    installRegistry([{ ...texture(0), path: "assets/Props/tex-0.hasset" }], ["Props", "Characters"]);
    const copyFolder = vi.fn(async () => "Characters/Props");
    docs.assetRegistry = { ...(docs.assetRegistry as object), copyFolder };
    docs.openDocuments = [{ id: "texture:assets/Props/tex-0.hasset", ref: { kind: "texture", path: "assets/Props/tex-0.hasset", label: "tex-0" }, content: {}, dirty: true }];
    docs.saveAll.mockResolvedValue("locked");
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-folder-assets/Props"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy to Folder…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    fireEvent.click(await screen.findByTestId("content-browser-copy-save"));
    expect(await screen.findByText("Nothing was copied: tex-0 could not be saved.")).toBeTruthy();
    expect(copyFolder).not.toHaveBeenCalled();
  });
  it("retries only the remaining items after a partially completed copy", async () => {
    installRegistry([texture(0), texture(1)], ["Characters"]);
    const copied: string[] = [];
    let failed = false;
    docs.assetRegistry = { ...(docs.assetRegistry as object), copyAsset: async (guid: string) => {
      if (guid === "tex-1" && !failed) { failed = true; throw new Error("Storage busy"); }
      copied.push(guid);
      return texture(copied.length);
    } };
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-1.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy to Folder…" }));
    const destination = within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters");
    tapTreeRow(destination);
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    expect(await screen.findByText(/Storage busy/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull());
    expect(copied).toEqual(["tex-0", "tex-1"]);
  });
  it("cancels a copy in progress from its progress dialog and removes the copies already made", async () => {
    installRegistry([texture(0), texture(1)], ["Characters"]);
    let secondSignal: AbortSignal | undefined;
    const copyAsset = vi.fn(async (guid: string, _rootId: string, _folder: string, options?: { signal?: AbortSignal }) => {
      if (guid === "tex-0") return texture(10);
      secondSignal = options?.signal;
      return new Promise<IndexedAsset>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal!.reason));
      });
    });
    const deleteAsset = vi.fn(async () => {});
    docs.assetRegistry = { ...(docs.assetRegistry as object), copyAsset, deleteAsset };
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-1.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy to Folder…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    const progress = await screen.findByTestId("content-browser-copy-progress");
    await waitFor(() => expect(secondSignal).toBeDefined());
    expect(within(progress).getByText("1 / 2")).toBeTruthy();
    fireEvent.click(within(progress).getByTestId("content-browser-copy-cancel"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull());
    expect(secondSignal?.aborted).toBe(true);
    expect(deleteAsset).toHaveBeenCalledWith("tex-10");
    await waitFor(() => expect(screen.queryByTestId("content-browser-copy-progress")).toBeNull());
  });
  it("keeps the chosen move destination after a failure so the move can be retried", async () => {
    const asset = texture(0);
    installRegistry([asset], ["Characters"]);
    const moveAsset = vi.fn().mockRejectedValueOnce(new Error("Destination is locked")).mockImplementation(async () => {
      asset.path = "assets/Characters/tex-0.hasset";
      return asset;
    });
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveAsset };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    const destination = within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters");
    tapTreeRow(destination);
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    expect(await screen.findByText("Destination is locked")).toBeTruthy();
    expect(screen.getByTestId("content-browser-move-destination").textContent).toContain("Content/Characters");
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull());
    expect(asset.path).toBe("assets/Characters/tex-0.hasset");
  });

  it("moves every selected item when one's lock cannot follow it, then says which", async () => {
    installRegistry([texture(0), texture(1)], ["Characters"]);
    const moveAsset = vi.fn(async (guid: string) => ({ ...texture(Number(guid.slice(-1))), path: `assets/Characters/${guid}.hasset` }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveAsset };
    docs.sourceControl.enabled = true;
    docs.sourceControl.lockStateForPath.mockReturnValue("mine");
    docs.sourceControl.transferLock.mockRejectedValueOnce(new Error("Could not transfer the lock to assets/Characters/tex-0.hasset: Offline"));
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-1.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    expect(await screen.findByText("2 items moved. Could not transfer the lock to assets/Characters/tex-0.hasset: Offline. The file operation completed; the follow-up step failed.")).toBeTruthy();
    expect(moveAsset.mock.calls.map(([guid]) => guid)).toEqual(["tex-0", "tex-1"]);
    expect(docs.sourceControl.transferLock.mock.calls).toEqual([
      ["assets/tex-0.hasset", "assets/Characters/tex-0.hasset"],
      ["assets/tex-1.hasset", "assets/Characters/tex-1.hasset"],
    ]);
  });

  it("names a lock left behind also when a later item cannot move", async () => {
    installRegistry([texture(0), texture(1)], ["Characters"]);
    const moveAsset = vi.fn(async (guid: string) => {
      if (guid === "tex-1") throw new Error("The disk is full.");
      return { ...texture(0), path: "assets/Characters/tex-0.hasset" };
    });
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveAsset };
    docs.sourceControl.enabled = true;
    docs.sourceControl.lockStateForPath.mockReturnValue("mine");
    docs.sourceControl.transferLock.mockRejectedValueOnce(new Error("Could not transfer the lock to assets/Characters/tex-0.hasset: Offline"));
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-1.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    expect(await screen.findByText(/The disk is full; Could not transfer the lock to assets\/Characters\/tex-0\.hasset: Offline/)).toBeTruthy();
  });

  it("renames, moves and deletes nothing while Play is stopped, when an open document could not follow, and says why", async () => {
    const asset = texture(0);
    installRegistry([asset], ["Characters"]);
    const change = vi.fn(async () => asset);
    docs.assetRegistry = { ...(docs.assetRegistry as object), renameAsset: change, moveAsset: change, moveFolder: change, deleteAsset: change, deleteFolder: change };
    docs.authoringLock = { readOnly: true, reason: "Read-only while Play is stopped", revision: 1 };
    render(<ContentBrowserWorkspace />);
    /** The failure as its operation shows it, dismissed with `buttons`. */
    const refused = async (...buttons: string[]) => {
      expect(await screen.findByText("Read-only while Play is stopped")).toBeTruthy();
      expect(change).not.toHaveBeenCalled();
      for (const name of buttons) fireEvent.click(await screen.findByRole("button", { name }));
      await waitFor(() => expect(screen.queryByText("Read-only while Play is stopped")).toBeNull());
    };
    const menu = (testId: string, action: string) => {
      fireEvent.contextMenu(screen.getByTestId(testId));
      fireEvent.click(screen.getByRole("menuitem", { name: action }));
    };
    const [item, folder] = ["content-item-assets/tex-0.hasset", "content-folder-assets/Characters"];
    for (const [target, field] of [[item, "content-item-rename-assets/tex-0.hasset"], [folder, "content-folder-rename-assets/Characters"]] as const) {
      menu(target, "Rename");
      fireEvent.change(screen.getByTestId(field), { target: { value: "Renamed" } });
      fireEvent.keyDown(screen.getByTestId(field), { key: "Enter" });
      await refused("Dismiss");
    }
    menu(item, "Move…");
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Characters"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    // A failed Move keeps its dialog for another try; its error stays after that until dismissed.
    await refused("Cancel", "Dismiss");
    menu(item, "Delete");
    await waitFor(() => expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await refused("Close");
    expect(docs.closeDocumentsForPaths).not.toHaveBeenCalled();
  }, 30_000);

  it("repairs open paths and refreshes a successful rename even when the lock transfer fails", async () => {
    const asset = texture(0);
    installRegistry([asset]);
    const renamed = { ...asset, path: "assets/Renamed.texture.hasset" };
    docs.assetRegistry = { ...(docs.assetRegistry as object), renameAsset: vi.fn(async () => renamed) };
    docs.sourceControl.enabled = true;
    docs.sourceControl.lockStateForPath.mockReturnValue("mine");
    docs.sourceControl.transferLock.mockImplementation(async () => {
      expect(docs.repathDocument).toHaveBeenCalledWith("texture", asset.path, renamed.path);
      expect(docs.refreshAssetRegistry).toHaveBeenCalled();
      throw new Error("Lock service unavailable");
    });
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId(`content-item-${asset.path}`));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByTestId(`content-item-rename-${asset.path}`);
    fireEvent.change(field, { target: { value: "Renamed" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByText("Lock service unavailable")).toBeTruthy();
    expect(docs.sourceControl.transferLock).toHaveBeenCalledWith(asset.path, renamed.path);
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();
  });

  it("runs an inline rename committed while the previous rename still refreshes, instead of dropping it", async () => {
    const [first, second] = [texture(0), texture(1)];
    installRegistry([first!, second!]);
    const renameAsset = vi.fn(async (guid: string, name: string) => ({ ...(guid === first!.header.guid ? first! : second!), path: `assets/${name}.hasset` }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), renameAsset };
    let finishRefresh!: () => void;
    docs.refreshAssetRegistry.mockImplementationOnce(() => new Promise<void>((resolve) => { finishRefresh = resolve; }));
    render(<ContentBrowserWorkspace />);
    const rename = (asset: IndexedAsset, value: string) => {
      fireEvent.contextMenu(screen.getByTestId(`content-item-${asset.path}`));
      fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
      const field = screen.getByTestId(`content-item-rename-${asset.path}`);
      fireEvent.change(field, { target: { value } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    rename(first!, "First");
    await waitFor(() => expect(docs.refreshAssetRegistry).toHaveBeenCalledOnce());
    // The first rename's refresh is still running: the second waits for it.
    rename(second!, "Second");
    expect(renameAsset).toHaveBeenCalledOnce();
    await act(async () => finishRefresh());
    await waitFor(() => expect(renameAsset).toHaveBeenLastCalledWith(second!.header.guid, "Second"));
    expect(renameAsset).toHaveBeenCalledTimes(2);
  });

  it("replaces an unrelated selection before a context-menu delete", async () => {
    installRegistry([texture(0), texture(1)], ["Characters"]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-1.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const list = screen.getByTestId("content-browser-delete-list");
    expect(list.textContent).toContain("tex-1");
    expect(list.textContent).not.toContain("tex-0");
    expect(list.textContent).not.toContain("Characters");
  });

  it("renames a folder inline on its tile after an unrelated asset selection, with no dialog", async () => {
    installRegistry([texture(0)], ["Characters"]);
    const moveFolder = vi.fn().mockResolvedValue(undefined);
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveFolder };
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.contextMenu(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const input = screen.getByTestId("content-folder-rename-assets/Characters") as HTMLInputElement;
    expect(input.value).toBe("Characters");
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "Heroes" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(moveFolder).toHaveBeenCalledWith("project", "Characters", "", "Heroes"));
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();
    expect(docs.repathProjectFolder).toHaveBeenCalledWith("assets/Characters", "assets/Heroes");
  });

  it.each(["Enter", "Escape"])("keeps keyboard focus in the grid when %s ends a tile's rename, so its shortcuts still work", (key) => {
    installRegistry([texture(0)], []);
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    fireEvent.keyDown(screen.getByTestId("content-item-rename-assets/tex-0.hasset"), { key });
    expect(document.activeElement).toBe(screen.getByTestId("content-browser-asset-grid"));
  });

  it("rewrites project settings that name a folder when the folder moves", async () => {
    installRegistry([], ["Characters", "Archive"]);
    const moveFolder = vi.fn().mockResolvedValue(undefined);
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveFolder };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Archive"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-move-dialog")).toBeNull());
    expect(moveFolder).toHaveBeenCalledWith("project", "Characters", "Archive");
    expect(docs.repathProjectFolder).toHaveBeenCalledWith("assets/Characters", "assets/Archive/Characters");
  });

  it("leaves project settings alone when a folder move fails", async () => {
    installRegistry([], ["Characters", "Archive"]);
    const moveFolder = vi.fn().mockRejectedValue(new Error("Folder is locked"));
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveFolder };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move…" }));
    tapTreeRow(within(screen.getByTestId("content-browser-move-dialog")).getByTestId("tree-row-assets/Archive"));
    fireEvent.click(screen.getByTestId("content-browser-move-confirm"));
    expect(await screen.findByText("Folder is locked")).toBeTruthy();
    expect(docs.repathProjectFolder).not.toHaveBeenCalled();
  });

  it("renames an asset inline from a tree label double-tap", async () => {
    const asset = texture(0);
    installRegistry([asset]);
    const renameAsset = vi.fn(async () => ({ ...asset, path: "assets/Renamed.hasset" }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), renameAsset };
    render(<ContentBrowserWorkspace />);
    const tree = screen.getByTestId("content-browser-folder-tree");
    const label = within(tree).getByTestId(`tree-row-${asset.path}`).querySelector("[data-tree-label]")!;
    tapTreeRow(label, "touch");
    tapTreeRow(label, "touch");
    expect(docs.openDocument).not.toHaveBeenCalled();
    const input = within(tree).getByRole("textbox") as HTMLInputElement;
    expect(input.value).toBe("tex-0");
    fireEvent.change(input, { target: { value: "Renamed" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(renameAsset).toHaveBeenCalledWith(asset.header.guid, "Renamed"));
  });

  it("opens an asset from a tree row double-click outside its name, as its tile does", async () => {
    const asset = texture(0);
    installRegistry([asset]);
    render(<ContentBrowserWorkspace />);
    const tree = screen.getByTestId("content-browser-folder-tree");
    const row = within(tree).getByTestId(`tree-row-${asset.path}`);
    tapTreeRow(row);
    tapTreeRow(row);
    await waitFor(() =>
      expect(docs.openDocument).toHaveBeenCalledWith({ kind: "texture", path: asset.path, label: "tex-0" }),
    );
    expect(docs.openDocument).toHaveBeenCalledOnce();
    expect(within(tree).queryByRole("textbox")).toBeNull();
  });

  it("opens the active asset row with Enter in the tree", async () => {
    const asset = texture(0);
    installRegistry([asset]);
    render(<ContentBrowserWorkspace />);
    const tree = screen.getByTestId("content-browser-folder-tree");
    tapTreeRow(within(tree).getByTestId(`tree-row-${asset.path}`));
    fireEvent.keyDown(tree, { key: "Enter" });
    await waitFor(() =>
      expect(docs.openDocument).toHaveBeenCalledWith({ kind: "texture", path: asset.path, label: "tex-0" }),
    );
  });

  it("opens nothing and renames nothing from a folder row double-click outside its name", () => {
    installRegistry([texture(0)], ["Characters"]);
    render(<ContentBrowserWorkspace />);
    const tree = screen.getByTestId("content-browser-folder-tree");
    const row = within(tree).getByTestId("tree-row-assets/Characters");
    tapTreeRow(row);
    tapTreeRow(row);
    expect(docs.openDocument).not.toHaveBeenCalled();
    expect(docs.setActiveDocument).not.toHaveBeenCalled();
    expect(within(tree).queryByRole("textbox")).toBeNull();
  });

  it("renames the selected asset inline with F2 once its clicked tile has focus; Escape keeps the name", async () => {
    const asset = texture(0);
    installRegistry([asset]);
    const renameAsset = vi.fn();
    docs.assetRegistry = { ...(docs.assetRegistry as object), renameAsset };
    render(<KeybindProvider><ContentBrowserWorkspace /></KeybindProvider>);
    const tile = screen.getByTestId(`content-item-${asset.path}`);
    fireEvent.click(tile);
    // A browser click focuses the tile: still inside the workspace's focus gate.
    tile.focus();
    fireEvent.keyDown(tile, { key: "F2", code: "F2" });
    const field = await screen.findByTestId(`content-item-rename-${asset.path}`) as HTMLInputElement;
    expect(field.value).toBe("tex-0");
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();
    // The type line stays under the field.
    expect(screen.getByTestId(`content-item-${asset.path}`).textContent).toContain(asset.header.type);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByTestId(`content-item-rename-${asset.path}`)).toBeNull();
    expect(renameAsset).not.toHaveBeenCalled();
  });

  it("opens the page of an asset's type from a documentation click on its tile or its row in the folder tree, and none from a folder's", () => {
    installRegistry([texture(0)]);
    const open = vi.fn();
    const host: DocumentationHost = {
      canOpen: () => true, open, gesture: (event) => event.altKey ? {} : null, selectionKey: () => null, nodeSummary: () => undefined, pinDescription: () => undefined,
    };
    render(<DocumentationContext.Provider value={host}><ContentBrowserWorkspace /></DocumentationContext.Provider>);
    const altClick = (element: Element) => {
      fireEvent.pointerDown(element, { button: 0, altKey: true });
      fireEvent.click(element, { button: 0, altKey: true });
    };
    altClick(screen.getByTestId(`content-item-${texture(0).path}`));
    const tree = within(screen.getByTestId("content-browser-folder-tree"));
    altClick(tree.getByText("tex-0"));
    expect(open.mock.calls.map(([target]) => target)).toEqual([{ kind: "assetType", type: "Texture" }, { kind: "assetType", type: "Texture" }]);
    altClick(tree.getAllByRole("treeitem")[0]!);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("opens New Asset from its key with the focus outside, only while the Content Browser shows", async () => {
    installRegistry([texture(0)]);
    let shown = false;
    Object.defineProperty(HTMLElement.prototype, "checkVisibility", { configurable: true, value: () => shown });
    try {
      render(<KeybindProvider><button>Content</button><ContentBrowserWorkspace /></KeybindProvider>);
      const tab = screen.getByRole("button", { name: "Content" });
      tab.focus();
      const press = () => fireEvent.keyDown(tab, { key: "n", code: "KeyN", altKey: true });
      expect(press()).toBe(true);
      shown = true;
      expect(press()).toBe(false);
      expect(await screen.findByTestId("new-asset-type-menu")).toBeTruthy();
    } finally {
      delete (HTMLElement.prototype as { checkVisibility?: unknown }).checkVisibility;
    }
  });

  it("renames in the dialog when a search hides the selected tile", async () => {
    const asset = texture(0);
    installRegistry([asset, texture(1)]);
    render(<KeybindProvider><ContentBrowserWorkspace /></KeybindProvider>);
    const tile = screen.getByTestId(`content-item-${asset.path}`);
    fireEvent.click(tile);
    fireEvent.change(screen.getByTestId("content-browser-search"), { target: { value: "tex-1" } });
    await waitFor(() => expect(screen.queryByTestId(`content-item-${asset.path}`)).toBeNull());
    const visible = screen.getByTestId("content-item-assets/tex-1.hasset");
    visible.focus();
    fireEvent.keyDown(visible, { key: "F2", code: "F2" });
    expect(await screen.findByTestId("content-browser-name-dialog")).toBeTruthy();
    expect((screen.getByTestId("content-browser-name-input") as HTMLInputElement).value).toBe("tex-0");
    // Typing replaces the name, as it does when renaming in place.
    const nameInput = screen.getByTestId<HTMLInputElement>("content-browser-name-input");
    await waitFor(() => expect(document.activeElement).toBe(nameInput));
    expect(nameInput.value.slice(nameInput.selectionStart ?? 0, nameInput.selectionEnd ?? 0)).toBe("tex-0");
  });

  it("opens the selected asset from the toolbar Open action", async () => {
    installRegistry([texture(0)]);
    render(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId("content-browser-open-selected")).toBeNull();
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    expect(screen.getByTestId("content-browser-deselect-all").textContent).toBe("Deselect");
    fireEvent.click(screen.getByTestId("content-browser-open-selected"));
    await waitFor(() =>
      expect(docs.openDocument).toHaveBeenCalledWith({ kind: "texture", path: "assets/tex-0.hasset", label: "tex-0" }),
    );
  });

  it("rejects a rename to a name another asset of its kind in the folder shows, starting from the shown name", () => {
    const assets = [texture(0), texture(1)];
    assets[0]!.path = "assets/Hero_Ship.class.hasset";
    assets[0]!.header.name = "Hero Ship";
    assets[1]!.path = "assets/Villain.class.hasset";
    assets[1]!.header.name = "Villain";
    installRegistry(assets);
    const renameAsset = vi.fn();
    docs.assetRegistry = { ...(docs.assetRegistry as object), renameAsset };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId(`content-item-${assets[0]!.path}`));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByTestId(`content-item-rename-${assets[0]!.path}`) as HTMLInputElement;
    expect(field.value).toBe("Hero Ship");
    fireEvent.change(field, { target: { value: "villain" } });
    // A refused inline name reopens in the dialog with the reason.
    fireEvent.keyDown(field, { key: "Enter" });
    const input = screen.getByTestId("content-browser-name-input") as HTMLInputElement;
    expect(input.value).toBe("villain");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByTestId("content-browser-name-confirm").hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(renameAsset).not.toHaveBeenCalled();
  });

  it("creates a free NewFolder in the viewed folder from the New Asset menu and the tree, with no name dialog", async () => {
    installRegistry([], ["NewFolder", "Characters"]);
    const createFolder = vi.fn().mockResolvedValue(undefined);
    docs.assetRegistry = { ...(docs.assetRegistry as object), createFolder };
    render(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId("content-browser-new-folder")).toBeNull();

    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-folder"));
    await waitFor(() => expect(createFolder).toHaveBeenCalledWith("project", "NewFolder_2"));
    expect(screen.queryByTestId("content-browser-new-asset-dialog")).toBeNull();
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();

    fireEvent.doubleClick(screen.getByTestId("content-folder-assets/Characters"));
    // Empty tree space below the rows; a row's own press opens no menu.
    fireEvent.contextMenu(screen.getByTestId("tree-row-assets/Characters"));
    expect(screen.queryByTestId("context-menu-item-new-folder")).toBeNull();
    fireEvent.contextMenu(screen.getByTestId("content-browser-folder-tree"));
    fireEvent.click(screen.getByTestId("context-menu-item-new-folder"));
    await waitFor(() => expect(createFolder).toHaveBeenLastCalledWith("project", "Characters/NewFolder"));
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();
  });

  it("takes a Class name whose class id another Class uses in New Asset and Rename: the file-name rule numbers it", () => {
    const rain = texture(0);
    rain.path = "assets/Weather/Rain_Weather.class.hasset";
    rain.header = { ...rain.header, type: "Class", name: "Rain Weather", guid: "rain" };
    const hero = texture(1);
    hero.path = "assets/Hero.class.hasset";
    hero.header = { ...hero.header, type: "Class", name: "Hero", guid: "hero" };
    installRegistry([rain, hero], ["Weather"]);
    render(<ContentBrowserWorkspace />);

    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Class"));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Rain-Weather" } });
    expect(screen.queryByTestId("new-asset-name-taken")).toBeNull();
    expect(screen.getByTestId("content-browser-new-asset-create").hasAttribute("disabled")).toBe(false);
    // Only a name the folder already shows is taken.
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "hero" } });
    expect(screen.getByTestId("new-asset-name-taken").textContent).toBe('An asset named "Hero" already exists here. Names that differ only by letter case cannot share a folder.');
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Hero" } });
    expect(screen.getByTestId("new-asset-name-taken").textContent).toBe("That name is already used in this folder.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.contextMenu(screen.getByTestId(`content-item-${hero.path}`));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByTestId(`content-item-rename-${hero.path}`);
    fireEvent.change(field, { target: { value: "Rain Weather" } });
    fireEvent.keyDown(field, { key: "Enter" });
    // Accepted inline: no dialog reopens with a reason.
    expect(screen.queryByTestId("content-browser-name-input")).toBeNull();
  }, 30_000);

  it("shows a folder name the file-name rule changes before renaming, and renames to that name", async () => {
    installRegistry([], ["Characters"]);
    const moveFolder = vi.fn().mockResolvedValue(undefined);
    docs.assetRegistry = { ...(docs.assetRegistry as object), moveFolder };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByTestId("content-folder-rename-assets/Characters");
    fireEvent.change(field, { target: { value: "Old Props" } });
    fireEvent.keyDown(field, { key: "Enter" });
    // Not renamed silently: the dialog opens with the name the folder gets.
    expect(moveFolder).not.toHaveBeenCalled();
    expect(screen.getByTestId("content-browser-name-adjusted").textContent).toBe("The folder is named Old_Props.");
    expect(screen.getByTestId("content-browser-name-confirm").hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByTestId("content-browser-name-confirm"));
    await waitFor(() => expect(moveFolder).toHaveBeenCalledWith("project", "Characters", "", "Old_Props"));
  });

  describe("a new asset the Filter or search would hide", () => {
    function material(guid: string, name: string): IndexedAsset {
      const asset = texture(0);
      return { ...asset, path: `assets/${name}.mat.hasset`, header: { ...asset.header, type: "Material", name, guid } };
    }
    /** New Asset > Material named `name`; the registry lists the created asset from then on. */
    async function createMaterial(assets: IndexedAsset[], name: string) {
      const createAsset = vi.fn(async () => {
        const created = material(name.toLowerCase(), name);
        assets.push(created);
        return created;
      });
      docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset };
      // As the provider does: the grid reads the registry again.
      docs.noteAssetsCreated.mockImplementation(() => { docs.registryEpoch += 1; });
      fireEvent.click(screen.getByTestId("content-browser-new-asset"));
      fireEvent.click(screen.getByTestId("search-item-Material"));
      fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: name } });
      fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
      await waitFor(() => expect(createAsset).toHaveBeenCalledOnce());
    }
    const tile = (name: string) => screen.queryByTestId(`content-item-assets/${name}.mat.hasset`);

    it("clears a type filter that hides it and selects it", async () => {
      const assets = [texture(1)];
      installRegistry(assets);
      render(<ContentBrowserWorkspace />);
      fireEvent.click(screen.getByTestId("content-browser-filter"));
      fireEvent.click(await screen.findByTestId("content-browser-filter-Texture"));
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

      await createMaterial(assets, "Stone");

      await waitFor(() => expect(tile("Stone")?.getAttribute("data-selected")).toBe("true"));
      // The filter is gone: the Texture shows again beside it.
      expect(screen.getByTestId("content-item-assets/tex-1.hasset")).toBeTruthy();
    });

    it("clears a search that hides it and selects it", async () => {
      const assets = [texture(1)];
      installRegistry(assets);
      render(<ContentBrowserWorkspace />);
      fireEvent.change(screen.getByTestId("content-browser-search"), { target: { value: "tex" } });

      await createMaterial(assets, "Stone");

      await waitFor(() => expect(tile("Stone")?.getAttribute("data-selected")).toBe("true"));
      expect((screen.getByTestId("content-browser-search") as HTMLInputElement).value).toBe("");
    });

    it("keeps a type filter that already shows it", async () => {
      const assets = [texture(1), material("rock", "Rock")];
      installRegistry(assets);
      render(<ContentBrowserWorkspace />);
      fireEvent.click(screen.getByTestId("content-browser-filter"));
      fireEvent.click(await screen.findByTestId("content-browser-filter-Material"));
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("content-item-assets/tex-1.hasset")).toBeNull());

      await createMaterial(assets, "Stone");

      await waitFor(() => expect(tile("Stone")?.getAttribute("data-selected")).toBe("true"));
      expect(tile("Rock")).toBeTruthy();
      expect(screen.queryByTestId("content-item-assets/tex-1.hasset")).toBeNull();
    });
  });

  it("creates an enabled extension's asset type from New Asset with its fields' defaults and opens it", async () => {
    installRegistry([]);
    docs.extensionSnapshot = { ...docs.extensionSnapshot, assetTypes: extensionAssetTypes([{
      extensionGuid: "weather", folderName: "weather", folderPath: "extensions/weather", settingsPath: "extensions/weather/extension.json",
      contentPath: "extensions/weather/assets", source: "project", readOnly: false,
      settings: { ...createExtensionSettings("Weather", "weather"), contributes: normalizeExtensionContributions({ assetTypes: [{
        id: "preset", title: "Weather Preset", sections: [{ id: "s", title: "S", fields: [{ id: "rain", label: "Rain", type: "number", default: 3 }] }],
      }] }) },
    }]) };
    const created = { ...texture(0), path: "assets/Drizzle.hasset" };
    created.header = { ...created.header, type: "extension.weather.preset", name: "Drizzle", guid: "drizzle" };
    const createAsset = vi.fn(async () => created);
    docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset };
    render(<ContentBrowserWorkspace />);

    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-extension.weather.preset"));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Drizzle" } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));

    await waitFor(() => expect(docs.openDocument).toHaveBeenCalledWith({ kind: "extension-asset", path: "assets/Drizzle.hasset", label: "Drizzle" }));
    expect(createAsset).toHaveBeenCalledExactlyOnceWith("project", "Drizzle.hasset",
      expect.objectContaining({ type: "extension.weather.preset", name: "Drizzle", payload: { rain: 3 } }), { pending: true });
  });

  it("offers a Class of a root the browser does not list, such as an extension's generated Dialogue Player, as a New Class parent", async () => {
    const hero = texture(0);
    hero.path = "assets/Hero.class.hasset";
    hero.header = { ...hero.header, type: "Class", name: "Hero", guid: "hero" };
    const player = texture(1);
    player.rootId = "extension-generated:dialogue";
    player.path = "extension-generated/dialogue/DialoguePlayer.class.hasset";
    player.header = { ...player.header, type: "Class", name: "Dialogue Player", guid: "dialogue-player", parentClass: "Object" };
    installRegistry([hero, player]);
    // The registry lists each root's own assets; the browser asks only for the roots it shows.
    const registry = docs.assetRegistry as { list: (options?: { rootId?: string }) => IndexedAsset[] };
    registry.list = (options) => [hero, player].filter((asset) => options?.rootId === undefined || (asset.rootId ?? "project") === options.rootId);
    const createAsset = vi.fn(async () => ({ ...hero, path: "assets/Innkeeper.class.hasset" }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset };
    render(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId(`content-item-${player.path}`)).toBeNull();

    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Class"));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Innkeeper" } });
    tapTreeRow(screen.getByRole("tree", { name: "Parent Class" }).querySelector('[data-testid="tree-row-DialoguePlayer"]')!);
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));

    await waitFor(() => expect(createAsset).toHaveBeenCalledOnce());
    expect(createAsset).toHaveBeenCalledWith("project", "Innkeeper.class.hasset", expect.objectContaining({ parentClass: "DialoguePlayer" }), { pending: true });
  });

  it.each(["2d", "3d"])("starts a new Actor Class with no components while a %s Scene is the open scene", async (mode) => {
    installRegistry([]);
    docs.openDocuments = [{ id: "level", ref: { kind: "scene", path: "assets/Level.scene.hasset" }, content: { viewportMode: mode } }];
    const createAsset = vi.fn(async () => ({ ...texture(0), path: "assets/Mover.class.hasset" }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset };
    render(<ContentBrowserWorkspace />);

    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Class"));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Mover" } });
    tapTreeRow(screen.getByRole("tree", { name: "Parent Class" }).querySelector('[data-testid="tree-row-Actor"]')!);
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));

    await waitFor(() => expect(createAsset).toHaveBeenCalledOnce());
    const result = (createAsset.mock.calls[0] as unknown as [string, string, { parentClass: string; payload: { components?: unknown[] } }])[2];
    expect(result.parentClass).toBe("Actor");
    // An authored, empty list, so Play spawns what the Class shows.
    expect(result.payload.components).toEqual([]);
  });

  it.each([["2d", "xy"], ["3d", "xz"]])("starts a new Class of NavMesh Actor on the plane of the active Scene's %s Physics World", async (physicsWorld, plane) => {
    installRegistry([]);
    // Its Viewport shows the other dimension, and so does the Scene opened before it.
    const other = physicsWorld === "2d" ? "3d" : "2d";
    const level = (id: string, viewportMode: string, world: string) =>
      ({ id, ref: { kind: "scene", path: `assets/${id}.scene.hasset` }, content: { viewportMode, settings: { physicsWorld: world } } });
    docs.openDocuments = [level("first", physicsWorld, other), level("level", other, physicsWorld)];
    docs.activeDocumentId = "level";
    const createAsset = vi.fn(async () => ({ ...texture(0), path: "assets/Ground.class.hasset" }));
    docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset };
    render(<ContentBrowserWorkspace />);

    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Class"));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Ground" } });
    tapTreeRow(screen.getByRole("tree", { name: "Parent Class" }).querySelector('[data-testid="tree-row-NavMeshActor"]')!);
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));

    await waitFor(() => expect(createAsset).toHaveBeenCalledOnce());
    const result = (createAsset.mock.calls[0] as unknown as [string, string, { payload: { components: Array<{ classId: string; properties: Record<string, unknown> }> } }])[2];
    expect(result.payload.components).toMatchObject([{ classId: "NavMeshComponent", properties: { plane } }]);
  });

  it("retains the new asset draft when the storage write fails", async () => {
    installRegistry([]);
    docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset: vi.fn().mockRejectedValue(new Error("Project storage unavailable")) };
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Scene"));
    const input = screen.getByTestId("new-asset-name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Main Scene" } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    expect(await screen.findByText("Project storage unavailable")).toBeTruthy();
    expect(input.value).toBe("Main Scene");
    expect(screen.getByTestId("content-browser-new-asset-create").hasAttribute("disabled")).toBe(false);
  });

  it("puts what an import left out without a loss in the Output Log, and opens nothing", async () => {
    installRegistry([]);
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile: vi.fn().mockImplementation(async (_root: string, _folder: string, _name: string, _bytes: Uint8Array, extras: { onNotice?: (notice: { message: string; quiet?: true }) => void }) => {
      extras.onNotice?.({ message: "Imported without 1 camera.", quiet: true });
      return [texture(0)];
    }) };
    const appendLog = vi.fn();
    render(<PlayContext.Provider value={{ ensureSharedEngine: () => ({}), appendLog } as unknown as PlayContextValue}><ContentBrowserWorkspace /></PlayContext.Provider>);
    const file = new File([new Uint8Array([1])], "Lamp.png");
    Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
    fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: [file] } });
    await waitFor(() => expect(appendLog.mock.calls).toEqual([["Lamp.png: Imported without 1 camera."]]));
    await waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
    expect(screen.queryByText("Import Partially Completed")).toBeNull();
  });

  it("shows a partial import summary without losing the successful assets", async () => {
    const assets: IndexedAsset[] = [];
    installRegistry(assets);
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile: vi.fn().mockImplementation(async (_root: string, _folder: string, name: string, _bytes: Uint8Array, extras: { onNotice?: (notice: { message: string; quiet?: true }) => void }) => {
      if (name === "broken.png") throw new Error("Unsupported image");
      extras.onNotice?.({ message: "Imported without 1 texture." });
      const asset = texture(0);
      assets.push(asset);
      return [asset];
    }) };
    render(<ContentBrowserWorkspace />);
    const files = ["good.png", "broken.png"].map((name) => {
      const file = new File([new Uint8Array([1])], name);
      Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
      return file;
    });
    fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files } });
    expect(await screen.findByText("Import Partially Completed")).toBeTruthy();
    expect(screen.getByTestId("import-result-summary").textContent).toMatch(/1.*imported/i);
    expect(screen.getByText(/broken.png: Unsupported image/)).toBeTruthy();
    expect(screen.getByText("good.png: Imported without 1 texture.")).toBeTruthy();
    expect(assets).toHaveLength(1);
  });

  it("says where a plugin file is imported, picked alone or among others, instead of leaving it out unsaid", async () => {
    installRegistry([]);
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile: vi.fn().mockResolvedValue([texture(0)]) };
    render(<ContentBrowserWorkspace />);
    const pick = (...names: string[]) => fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: names.map((name) => {
      const file = new File([new Uint8Array([1])], name);
      Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
      return file;
    }) } });
    pick("Weather.hplugin");
    expect(await screen.findByText("Import Failed")).toBeTruthy();
    expect(screen.getByTestId("import-result-summary").textContent!.trim()).toBe("1 issue needs attention.");
    expect(screen.getByText(/^Weather\.hplugin: .*Project Settings > Plugins/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("import-errors-dismiss"));
    await waitFor(() => expect(screen.queryByText("Import Failed")).toBeNull());
    pick("Rock.png", "Weather.hplugin");
    expect(await screen.findByText("Import Partially Completed")).toBeTruthy();
    expect(screen.getByText(/^Weather\.hplugin: /)).toBeTruthy();
  });

  it("shows each file's import progress and cancels the import, removing the assets it made", async () => {
    const assets: IndexedAsset[] = [];
    installRegistry(assets);
    let slowSignal: AbortSignal | undefined;
    let reportProgress!: (fraction: number) => void;
    const importFile = vi.fn(async (_root: string, _folder: string, name: string, _bytes: Uint8Array, options?: { signal?: AbortSignal; onProgress?: (fraction: number) => void }) => {
      if (name === "first.png") {
        const asset = texture(0);
        assets.push(asset);
        return [asset];
      }
      slowSignal = options?.signal;
      reportProgress = options!.onProgress!;
      return new Promise<IndexedAsset[]>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal!.reason));
      });
    });
    const deleteAsset = vi.fn(async () => {});
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile, deleteAsset };
    render(<ContentBrowserWorkspace />);
    const files = ["first.png", "Sky.hdr"].map((name) => {
      const file = new File([new Uint8Array([1])], name);
      Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
      return file;
    });
    fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files } });

    const progress = await screen.findByTestId("importing-overlay");
    await waitFor(() => expect(slowSignal).toBeDefined());
    expect(within(progress).getByTestId("importing-count").textContent).toBe("2 / 2");
    expect(within(progress).getByText("Sky.hdr")).toBeTruthy();
    act(() => reportProgress(0.5));
    // One file done and half of the second.
    expect(within(progress).getByTestId("importing-progress").getAttribute("aria-valuenow")).toBe("75");

    fireEvent.click(within(progress).getByTestId("importing-cancel"));
    await waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
    expect(slowSignal?.aborted).toBe(true);
    expect(deleteAsset).toHaveBeenCalledWith("tex-0");
    // A cancel is not a failure.
    expect(screen.queryByText("Import Failed")).toBeNull();
    expect(screen.queryByText("Import Partially Completed")).toBeNull();
    expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(false);
  });

  it("imports each ZIP into a free folder named after it, keeping its folders, and lists what it skipped", async () => {
    const assets: IndexedAsset[] = [];
    installRegistry(assets, ["props"]);
    const createFolder = vi.fn(async () => {});
    const deleteFolder = vi.fn(async () => {});
    const importFile = vi.fn<(root: string, folder: string, name: string) => Promise<IndexedAsset[]>>(async () => {
      const asset = texture(assets.length);
      assets.push(asset);
      return [asset];
    });
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile, createFolder, deleteFolder };
    render(<ContentBrowserWorkspace />);
    const files = [
      zipFile("Props.zip", {
        "Old Chair/chair.png": new Uint8Array([1]),
        "Old Chair/notes.txt": new Uint8Array([2]),
        "__MACOSX/Chair/._chair.png": new Uint8Array([3]),
        "lamp.png": new Uint8Array([4]),
      }),
      zipFile("Tiles.zip", { "Tiles/grass.png": new Uint8Array([5]) }),
    ];
    fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files } });

    expect(await screen.findByText("Import Partially Completed")).toBeTruthy();
    // A folder named props already exists, in another case; Tiles.zip's own Tiles folder is dropped.
    // Folders follow the file-name rule: `Props_2`, and `Old Chair` inside the ZIP is `Old_Chair`.
    expect(createFolder.mock.calls).toEqual([["project", "Props_2"], ["project", "Tiles"]]);
    expect(importFile.mock.calls.map(([root, folder, name]) => [root, folder, name])).toEqual([
      ["project", "Props_2/Old_Chair", "chair.png"],
      ["project", "Props_2", "lamp.png"],
      ["project", "Tiles", "grass.png"],
    ]);
    expect(screen.getByTestId("import-result-summary").textContent).toMatch(/3 files imported/);
    expect(screen.getByText(/Props\.zip: Skipped 1 file .*: Old Chair\/notes\.txt\./)).toBeTruthy();
    expect(screen.getByText(/Props\.zip: Skipped 1 macOS .*: __MACOSX\/Chair\/\._chair\.png\./)).toBeTruthy();
    expect(deleteFolder).not.toHaveBeenCalled();
  });

  it("removes a ZIP's folder when the import is cancelled or none of its files import", async () => {
    const assets: IndexedAsset[] = [];
    installRegistry(assets);
    const createFolder = vi.fn(async () => {});
    const deleteFolder = vi.fn(async () => {});
    const deleteAsset = vi.fn(async () => {});
    let pendingSignal: AbortSignal | undefined;
    const importFile = vi.fn(async (_root: string, _folder: string, name: string, _bytes: Uint8Array, options?: { signal?: AbortSignal }) => {
      if (name === "broken.png") throw new Error("Unsupported image");
      if (name === "a.png") {
        const asset = texture(0);
        assets.push(asset);
        return [asset];
      }
      pendingSignal = options?.signal;
      return new Promise<IndexedAsset[]>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal!.reason));
      });
    });
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile, createFolder, deleteFolder, deleteAsset };
    render(<ContentBrowserWorkspace />);

    fireEvent.change(screen.getByTestId("content-browser-import-input"), {
      target: { files: [zipFile("Broken.zip", { "broken.png": new Uint8Array([1]) })] },
    });
    expect(await screen.findByText("Import Failed")).toBeTruthy();
    expect(createFolder).toHaveBeenCalledWith("project", "Broken");
    expect(deleteFolder).toHaveBeenCalledWith("project", "Broken");
    fireEvent.click(screen.getByTestId("import-errors-dismiss"));

    fireEvent.change(screen.getByTestId("content-browser-import-input"), {
      target: { files: [zipFile("Props.zip", { "a.png": new Uint8Array([1]), "b.png": new Uint8Array([2]) })] },
    });
    const progress = await screen.findByTestId("importing-overlay");
    await waitFor(() => expect(pendingSignal).toBeDefined());
    expect(within(progress).getByText("Props/b.png")).toBeTruthy();
    fireEvent.click(within(progress).getByTestId("importing-cancel"));
    await waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
    expect(deleteAsset).toHaveBeenCalledWith("tex-0");
    expect(deleteFolder).toHaveBeenLastCalledWith("project", "Props");
    expect(screen.queryByText("Import Failed")).toBeNull();
  });

  describe("Execute Script disclosure", () => {
    /** A `.hasset` Class whose Begin Play runs `body`. */
    async function classFile(name: string, body: string): Promise<{ file: File; bytes: Uint8Array }> {
      const bytes = await encodeAssetDocument({
        type: "Class", name, guid: `${name}-guid`, version: 1,
        payload: {
          nodes: [
            { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
            { id: "js", type: "debug.executeScript", position: { x: 200, y: 0 }, data: { body } },
          ],
          edges: [{ id: "e", source: "begin", target: "js", sourceHandle: "execOut", targetHandle: "execIn" }],
        },
      }, { parentClass: "Actor" });
      const file = new File([bytes.slice()], `${name}.hasset`);
      Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.slice().buffer });
      return { file, bytes };
    }
    const png = () => {
      const file = new File([new Uint8Array([1])], "lamp.png");
      Object.defineProperty(file, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
      return file;
    };

    function installImport() {
      const assets: IndexedAsset[] = [];
      installRegistry(assets);
      const createFolder = vi.fn(async () => {});
      const importFile = vi.fn<(root: string, folder: string, name: string, bytes: Uint8Array, options?: { allowExecuteScript?: boolean }) => Promise<IndexedAsset[]>>(async () => {
        const asset = texture(assets.length);
        assets.push(asset);
        return [asset];
      });
      docs.assetRegistry = { ...(docs.assetRegistry as object), importFile, createFolder, deleteFolder: vi.fn(async () => {}) };
      return { importFile, createFolder };
    }

    it("asks once for a whole batch before anything is written, and Cancel writes nothing", async () => {
      const { importFile, createFolder } = installImport();
      render(<ContentBrowserWorkspace />);
      const hero = await classFile("Hero", "ctx.log('hero');");
      const boss = await classFile("Boss", "// comment only");
      fireEvent.change(screen.getByTestId("content-browser-import-input"), {
        target: { files: [hero.file, png(), zipFile("Pack.zip", { "Enemies/Boss.hasset": boss.bytes })] },
      });
      const dialog = await screen.findByTestId("execute-script-import-dialog");
      expect(within(dialog).getByText("Import Scripts?")).toBeTruthy();
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
        // Each row ends with its View button, which shows the source.
        "Hero (Class)1 nodeView",
        "Boss (Class)1 nodeView",
      ]);
      fireEvent.click(within(dialog).getByTestId("execute-script-import-cancel"));
      await waitFor(() => expect(screen.queryByTestId("execute-script-import-dialog")).toBeNull());
      await waitFor(() => expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(false));
      expect(importFile).not.toHaveBeenCalled();
      expect(createFolder).not.toHaveBeenCalled();
      expect(screen.queryByText("Import Failed")).toBeNull();
    });

    it("imports the batch once confirmed, confirming only the files it disclosed", async () => {
      const { importFile, createFolder } = installImport();
      render(<ContentBrowserWorkspace />);
      const hero = await classFile("Hero", "ctx.log('hero');");
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: [hero.file, png()] } });
      fireEvent.click(within(await screen.findByTestId("execute-script-import-dialog")).getByTestId("execute-script-import-confirm"));
      await waitFor(() => expect(importFile).toHaveBeenCalledTimes(2));
      expect(importFile.mock.calls.map(([, , name, , options]) => [name, options?.allowExecuteScript])).toEqual([
        ["Hero.hasset", true],
        ["lamp.png", false],
      ]);
      expect(createFolder).not.toHaveBeenCalled();
    });

    it("cancels a waiting import when the Content Browser goes away, writing nothing", async () => {
      const { importFile, createFolder } = installImport();
      const refresh = docs.refreshAssetRegistry as ReturnType<typeof vi.fn>;
      refresh.mockClear();
      const { unmount } = render(<ContentBrowserWorkspace />);
      const hero = await classFile("Hero", "ctx.log('hero');");
      fireEvent.change(screen.getByTestId("content-browser-import-input"), {
        target: { files: [hero.file, zipFile("Pack.zip", { "lamp.png": new Uint8Array([1]) })] },
      });
      await screen.findByTestId("execute-script-import-dialog");
      unmount();
      // The import ran to its end as a cancel: its cleanup refreshed the registry.
      await waitFor(() => expect(refresh).toHaveBeenCalled());
      expect(importFile).not.toHaveBeenCalled();
      expect(createFolder).not.toHaveBeenCalled();
    });

    it("refuses a second import while the first waits on the dialog, without mixing them", async () => {
      const { importFile } = installImport();
      render(<ContentBrowserWorkspace />);
      const hero = await classFile("Hero", "ctx.log('hero');");
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: [hero.file] } });
      const dialog = await screen.findByTestId("execute-script-import-dialog");
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: [png()] } });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
      expect(screen.getAllByTestId("execute-script-import-dialog")).toHaveLength(1);
      fireEvent.click(within(dialog).getByTestId("execute-script-import-cancel"));
      await waitFor(() => expect(screen.getByTestId("content-browser-import").hasAttribute("disabled")).toBe(false));
      expect(importFile).not.toHaveBeenCalled();
    });

    it("asks nothing for files without Execute Script", async () => {
      const { importFile } = installImport();
      render(<ContentBrowserWorkspace />);
      const quiet = await classFile("Quiet", "   ");
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: [quiet.file, png()] } });
      await waitFor(() => expect(importFile).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId("execute-script-import-dialog")).toBeNull();
      expect(importFile.mock.calls.every(([, , , , options]) => options?.allowExecuteScript === false)).toBe(true);
    });
  });

  it("refuses an MSDF atlas pick without its JSON instead of attaching the PNG to the Font", async () => {
    const font = texture(0);
    font.path = "assets/Display.font.hasset";
    font.header = { ...font.header, type: "Font", name: "Display", guid: "font-1" };
    installRegistry([font]);
    const importFile = vi.fn(async () => []);
    docs.assetRegistry = { ...(docs.assetRegistry as object), importFile };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/Display.font.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Import MSDF Atlas…" }));
    const picker = await waitFor(() => {
      const input = document.querySelector('[data-testid="vfs-import-picker-input"]');
      expect(input).not.toBeNull();
      return input!;
    });
    const png = new File([new Uint8Array([1])], "atlas.png");
    Object.defineProperty(png, "arrayBuffer", { value: async () => new Uint8Array([1]).buffer });
    fireEvent.change(picker, { target: { files: [png] } });
    expect(await screen.findByText("MSDF needs both JSON and PNG.")).toBeTruthy();
    expect(importFile).not.toHaveBeenCalled();
  });

  describe("MSDF atlases for imported fonts", () => {
    const generated = () => ({
      json: new Uint8Array([0x7b, 0x7d]),
      png: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      report: { glyphCount: 2, missing: [], kerningPairs: 0, width: 64, height: 32, instance: {} },
    });
    /** A registry whose `importFile` makes a source Font for a font file and records every call. */
    function fontImportRegistry() {
      const assets: IndexedAsset[] = [];
      installRegistry(assets);
      const importFile = vi.fn(async (_root: string, _folder: string, name: string, _bytes: Uint8Array, options?: { attachToGuid?: string }) => {
        if (options?.attachToGuid || !/\.(ttf|json|png)$/.test(name)) return [];
        if (name.endsWith(".json") || name.endsWith(".png")) return [];
        const font = texture(assets.length);
        font.path = `assets/${name.replace(/\..*$/, "")}.hasset`;
        font.header = { ...font.header, type: "Font", name: name.replace(/\..*$/, ""), guid: `font-${assets.length}`,
          payload: { family: name.replace(/\..*$/, ""), representations: { source: true } } };
        assets.push(font);
        return [font];
      });
      const deleteAsset = vi.fn(async () => {});
      docs.assetRegistry = { ...(docs.assetRegistry as object), importFile, deleteAsset, readChunk: vi.fn(async () => new Uint8Array([1, 2])) };
      return { importFile, deleteAsset };
    }
    const pick = (...names: string[]) => names.map((name) => {
      const file = new File([new Uint8Array([1])], name);
      Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode(name.endsWith(".json") ? '{"chars":[]}' : "x").buffer });
      return file;
    });
    afterEach(() => {
      msdf.generate.mockReset();
      localStorage.clear();
    });

    it("generates each imported font's atlas with the defaults after the batch, attaching it to the Font", async () => {
      const { importFile } = fontImportRegistry();
      msdf.generate.mockResolvedValue(generated());
      render(<ContentBrowserWorkspace />);
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: pick("Body.ttf") } });
      await waitFor(() => expect(importFile).toHaveBeenCalledTimes(2));
      expect(msdf.generate).toHaveBeenCalledWith(
        new Uint8Array([1, 2]),
        expect.objectContaining({ charset: "latinExtended", glyphSize: 42, distanceRange: 8, padding: 2, maxAtlasSize: 2048, weight: 400, pageName: "Body-msdf.png" }),
        expect.anything(),
      );
      expect(importFile).toHaveBeenLastCalledWith("project", "", "Body-msdf.json", new Uint8Array([0x7b, 0x7d]),
        expect.objectContaining({ attachToGuid: "font-0", sidecars: { "Body-msdf.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]) } }));
    });

    it("keeps an MSDF pair imported with the font instead of generating one", async () => {
      const { importFile } = fontImportRegistry();
      render(<ContentBrowserWorkspace />);
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: pick("Body.ttf", "Body-msdf.json", "Body-msdf.png") } });
      await waitFor(() => expect(importFile.mock.calls.map((call) => call[2])).toContain("Body.ttf"));
      await waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
      expect(msdf.generate).not.toHaveBeenCalled();
    });

    it("keeps the font when its atlas cannot be made, listing why", async () => {
      const { deleteAsset } = fontImportRegistry();
      msdf.generate.mockRejectedValue(new Error("The font could not be read: broken glyf table"));
      render(<ContentBrowserWorkspace />);
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: pick("Body.ttf") } });
      expect(await screen.findByText(/Body.hasset: Imported without an MSDF atlas. The font could not be read: broken glyf table/)).toBeTruthy();
      expect(deleteAsset).not.toHaveBeenCalled();
    });

    it("imports fonts without an atlas when Engine Settings turn generation off", async () => {
      const { createAppSettingsStore, defaultEngineSettings } = await import("@haptic/vfs");
      await createAppSettingsStore().save({ ...defaultEngineSettings(), fontImportGenerateMsdf: false });
      const { importFile } = fontImportRegistry();
      render(<ContentBrowserWorkspace />);
      fireEvent.change(screen.getByTestId("content-browser-import-input"), { target: { files: pick("Body.ttf") } });
      await waitFor(() => expect(importFile).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
      expect(msdf.generate).not.toHaveBeenCalled();
    });

    it("generates a Font's atlas from its tile menu with the chosen options", async () => {
      const font = texture(0);
      font.path = "assets/Display.font.hasset";
      font.header = { ...font.header, type: "Font", name: "Display", guid: "font-1", payload: { family: "Display", weight: 700, representations: { source: true } } };
      installRegistry([font]);
      const importFile = vi.fn(async () => []);
      docs.assetRegistry = { ...(docs.assetRegistry as object), importFile, readChunk: vi.fn(async () => new Uint8Array([3])) };
      msdf.generate.mockResolvedValue(generated());
      render(<ContentBrowserWorkspace />);
      fireEvent.contextMenu(screen.getByTestId("content-item-assets/Display.font.hasset"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Generate MSDF Atlas…" }));
      const dialog = await screen.findByTestId("msdf-atlas-dialog");
      expect(within(dialog).getByRole("heading").textContent).toBe("Generate MSDF Atlas");
      fireEvent.click(within(dialog).getByTestId("msdf-atlas-generate"));
      await waitFor(() => expect(importFile).toHaveBeenCalled());
      expect(msdf.generate).toHaveBeenCalledWith(new Uint8Array([3]), expect.objectContaining({ weight: 700, pageName: "Display-msdf.png" }), expect.anything());
      expect(importFile).toHaveBeenCalledWith("project", "", "Display-msdf.json", expect.anything(), expect.objectContaining({ attachToGuid: "font-1" }));
    });

    it("disables Generate and Import MSDF Atlas for a Font in a read-only root", () => {
      const font = texture(0);
      font.path = "assets/Display.font.hasset";
      font.header = { ...font.header, type: "Font", name: "Display", guid: "font-1", payload: { family: "Display", representations: { source: true } } };
      installRegistry([font]);
      // The Font's root as Engine Content mounts: read-only.
      docs.assetRegistry = { ...(docs.assetRegistry as object), getRoot: () => ({ ...projectContentRoot(), label: "Engine Content", readOnly: true }) };
      render(<ContentBrowserWorkspace />);
      fireEvent.contextMenu(screen.getByTestId("content-item-assets/Display.font.hasset"));
      for (const name of ["Generate MSDF Atlas…", "Import MSDF Atlas…"]) {
        expect((screen.getByRole("menuitem", { name }) as HTMLButtonElement).disabled).toBe(true);
      }
    });

    it("offers no Generate MSDF Atlas for a pixel font", () => {
      const font = texture(0);
      font.path = "assets/Pixel.font.hasset";
      font.header = { ...font.header, type: "Font", name: "Pixel", guid: "font-1", payload: { family: "Pixel", pixelSize: 12, representations: { source: true } } };
      installRegistry([font]);
      render(<ContentBrowserWorkspace />);
      fireEvent.contextMenu(screen.getByTestId("content-item-assets/Pixel.font.hasset"));
      expect(screen.getByRole("menuitem", { name: "Import MSDF Atlas…" })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: "Generate MSDF Atlas…" })).toBeNull();
    });
  });

  it("opens the connected reference graph focused on the target and navigates to a selected asset", async () => {
    const asset = texture(0);
    const dependency = texture(1);
    asset.header.dependencies = [dependency.header.guid];
    installRegistry([asset, dependency]);
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Show References" }));
    const dialog = screen.getByTestId("content-browser-refs-dialog");
    const root = within(dialog).getByTestId("asset-reference-node-tex-0");
    await waitFor(() => expect(root.getAttribute("data-selected")).toBe("true"));
    expect(within(dialog).queryByTestId("graph-add-node")).toBeNull();
    fireEvent.click(within(dialog).getByTestId("asset-reference-node-tex-1"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Open Asset" }));
    await waitFor(() => expect(docs.openDocument).toHaveBeenCalledWith({ kind: "texture", path: "assets/tex-1.hasset", label: "tex-1" }));
  });
  it("explains a failed New Folder and creates the folder on the next try", async () => {
    installRegistry([]);
    const createFolder = vi.fn().mockRejectedValueOnce(new Error("Storage is read-only")).mockResolvedValue(undefined);
    docs.assetRegistry = { ...(docs.assetRegistry as object), createFolder };
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(await screen.findByTestId("content-browser-asset-grid"));
    fireEvent.click(screen.getByTestId("context-menu-item-new-folder"));
    expect(await screen.findByText("Storage is read-only")).toBeTruthy();
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();

    fireEvent.contextMenu(screen.getByTestId("content-browser-asset-grid"));
    fireEvent.click(screen.getByTestId("context-menu-item-new-folder"));
    await waitFor(() => expect(createFolder).toHaveBeenCalledTimes(2));
    expect(createFolder).toHaveBeenLastCalledWith("project", "NewFolder");
    await waitFor(() => expect(screen.queryByText("Storage is read-only")).toBeNull());
  });

  it("lists only the filtered asset types in the tree and keeps every folder", async () => {
    const rock = texture(2);
    rock.path = "assets/Characters/Rock.mat.hasset";
    rock.header = { ...rock.header, type: "Material", name: "Rock", guid: "rock" };
    const skin = texture(3);
    skin.path = "assets/Props/skin.hasset";
    skin.header = { ...skin.header, guid: "skin" };
    installRegistry([texture(1), rock, skin], ["Characters", "Props"]);
    render(<ContentBrowserWorkspace />);
    expect(screen.getByTestId("tree-row-assets/tex-1.hasset")).toBeTruthy();

    fireEvent.click(screen.getByTestId("content-browser-filter"));
    fireEvent.click(await screen.findByTestId("content-browser-filter-Material"));

    await waitFor(() => expect(screen.queryByTestId("tree-row-assets/tex-1.hasset")).toBeNull());
    expect(screen.getByTestId("tree-row-assets/Characters")).toBeTruthy();
    expect(screen.getByTestId("tree-row-assets/Props")).toBeTruthy();
    // A folder whose assets are all filtered out has nothing to expand.
    expect(screen.getByTestId("tree-row-assets/Props").hasAttribute("aria-expanded")).toBe(false);
    fireEvent.click(screen.getByTestId("tree-row-assets/Characters").querySelector("button")!);
    expect(await screen.findByTestId("tree-row-assets/Characters/Rock.mat.hasset")).toBeTruthy();
  });

  it("lists the tree's folders and assets in the grid's order, and follows Sort", async () => {
    docs.thumbnailsEnabled = false;
    // Guids run against the names, so an unsorted tree shows in either direction.
    const named = (guid: string, name: string, type: string): IndexedAsset => {
      const asset = { ...texture(0), path: `assets/${name}.hasset` };
      asset.header = { ...asset.header, guid, name, type };
      return asset;
    };
    installRegistry([named("guid-1", "Walnut", "Material"), named("guid-2", "birch", "Texture"), named("guid-3", "Aspen", "Texture")], ["Characters", "Props"]);
    render(<ContentBrowserWorkspace />);
    const tree = () => screen.getAllByTestId(/^tree-row-assets\//).map((row) => row.dataset.testid!.slice("tree-row-assets/".length));
    const grid = () => Array.from(document.querySelectorAll("[data-asset-guid]"), (tile) => tile.getAttribute("data-asset-guid"));
    expect(grid()).toEqual(["guid-3", "guid-2", "guid-1"]);
    expect(tree()).toEqual(["Characters", "Props", "Aspen.hasset", "birch.hasset", "Walnut.hasset"]);

    fireEvent.click(screen.getByTestId("content-browser-sort"));
    fireEvent.click(await screen.findByTestId("content-browser-sort-name-desc"));
    await waitFor(() => expect(grid()).toEqual(["guid-1", "guid-2", "guid-3"]));
    expect(tree()).toEqual(["Props", "Characters", "Walnut.hasset", "birch.hasset", "Aspen.hasset"]);
  });

  it("names asset types in words in the Filter menu, sorted by that name, and finds an asset by its type's name", async () => {
    const layer = texture(2);
    layer.path = "assets/Hud.scenelayer.hasset";
    layer.header = { ...layer.header, type: "SceneLayer", name: "Hud", guid: "hud" };
    const tint = texture(3);
    tint.path = "assets/Tint.matinst.hasset";
    tint.header = { ...tint.header, type: "MaterialInstance", name: "Tint", guid: "tint" };
    installRegistry([texture(1), layer, tint]);
    render(<ContentBrowserWorkspace />);

    fireEvent.click(screen.getByTestId("content-browser-filter"));
    const menu = await screen.findByTestId("content-browser-filter-menu");
    expect([...menu.querySelectorAll("[data-testid^='content-browser-filter-']")].map((item) => item.textContent))
      .toEqual(["Material Instance", "Scene Layer", "Texture"]);
    fireEvent.keyDown(menu, { key: "Escape" });

    fireEvent.change(screen.getByTestId("content-browser-search"), { target: { value: "scene layer" } });
    await waitFor(() =>
      expect(Array.from(document.querySelectorAll("[data-asset-guid]"), (tile) => tile.getAttribute("data-asset-guid"))).toEqual(["hud"]),
    );
  });

  it("navigates back to Content with the location bar after opening a folder", async () => {
    installRegistry([], ["Characters"]);
    render(<ContentBrowserWorkspace />);
    fireEvent.doubleClick(await screen.findByTestId("content-folder-assets/Characters"));
    const location = await screen.findByRole("navigation", { name: "Folder Location" });
    expect(location.querySelector('[aria-current="page"]')?.textContent).toBe("Characters");
    fireEvent.click(screen.getByRole("button", { name: "Parent Folder" }));
    expect(await screen.findByTestId("content-folder-assets/Characters")).toBeTruthy();
    expect(location.querySelector('[aria-current="page"]')?.textContent).toBe("Content");
    expect(screen.getByRole("button", { name: "Parent Folder" }).hasAttribute("disabled")).toBe(true);
  });

  it("enters a selected folder with Enter, as the Open action does", async () => {
    installRegistry([], ["Characters"]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-folder-assets/Characters"));
    fireEvent.keyDown(screen.getByTestId("content-browser-asset-grid"), { key: "Enter" });
    const location = await screen.findByRole("navigation", { name: "Folder Location" });
    expect(location.querySelector('[aria-current="page"]')?.textContent).toBe("Characters");
  });

  it("disables New Folder, New Asset and Import in the empty-space menus of a read-only root", () => {
    docs.thumbnailsEnabled = false;
    docs.showPluginContent = true;
    const plugin = {
      pluginGuid: "starter", source: "engine", folderName: "starter", readOnly: true,
      folderPath: "plugins/starter", contentPath: "plugins/starter/assets",
      settingsPath: "plugins/starter/starter.plugin.hasset",
      settings: { ...createDefaultPluginSettings({ pluginGuid: "starter", displayName: "Starter" }), enabledByDefault: true },
    };
    docs.pluginDescriptors = [plugin];
    const root = projectContentRoot();
    docs.assetRegistry = {
      isCodeSourceMissing: () => false,
      sourceFilePaths: () => new Set<string>(),
      getRoot: (id: string) => id === "project" ? root : { ...root, id, pathPrefix: plugin.contentPath, readOnly: true },
      list: () => [],
      folderTree: (id: string) => ({ name: "assets", path: id === "project" ? "assets" : plugin.contentPath, children: [], assets: [] }),
    };
    render(<ContentBrowserWorkspace />);
    tapTreeRow(screen.getByTestId("tree-row-plugins/starter/assets"));
    fireEvent.contextMenu(screen.getByTestId("content-browser-asset-grid"));
    for (const id of ["new-folder", "new-asset", "import"]) {
      expect((screen.getByTestId(`context-menu-item-${id}`) as HTMLButtonElement).disabled).toBe(true);
    }
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.contextMenu(screen.getByTestId("content-browser-folder-tree"));
    expect((screen.getAllByTestId("context-menu-item-new-folder").at(-1) as HTMLButtonElement).disabled).toBe(true);
  });

  it("offers no change to the files of a read-only root: not in a tile's menu, and a shortcut says why", async () => {
    docs.thumbnailsEnabled = false;
    docs.showPluginContent = true;
    const plugin = {
      pluginGuid: "starter", source: "engine", folderName: "starter", readOnly: true,
      folderPath: "plugins/starter", contentPath: "plugins/starter/assets",
      settingsPath: "plugins/starter/starter.plugin.hasset",
      settings: { ...createDefaultPluginSettings({ pluginGuid: "starter", displayName: "Starter" }), enabledByDefault: true },
    };
    docs.pluginDescriptors = [plugin];
    const root = projectContentRoot();
    const crate = { ...texture(0), path: "plugins/starter/assets/Crate.hasset" };
    crate.header = { ...crate.header, guid: "crate", name: "Crate" };
    docs.assetRegistry = {
      isCodeSourceMissing: () => false,
      sourceFilePaths: () => new Set<string>(),
      getRoot: (id: string) => id === "project" ? root : { ...root, id, pathPrefix: plugin.contentPath, readOnly: true },
      list: (filter?: { rootId?: string }) => filter?.rootId === "project" ? [] : [crate],
      getByGuid: (guid: string) => guid === "crate" ? crate : undefined,
      folderTree: (id: string) => id === "project" ? { name: "assets", path: "assets", children: [], assets: [] }
        : { name: "assets", path: plugin.contentPath, children: [{ name: "Props", path: `${plugin.contentPath}/Props`, children: [], assets: [] }], assets: ["crate"] },
    };
    const { rerender } = render(<KeybindProvider><ContentBrowserWorkspace /></KeybindProvider>);
    tapTreeRow(screen.getByTestId("tree-row-plugins/starter/assets"));
    const items = (tile: HTMLElement) => {
      fireEvent.contextMenu(tile);
      const shown = Object.fromEntries([...document.querySelectorAll<HTMLButtonElement>('[data-testid^="context-menu-item-"]')]
        .map((item) => [item.dataset.testid!.replace("context-menu-item-", ""), !item.disabled]));
      fireEvent.click(screen.getByTestId("context-menu-backdrop"));
      return shown;
    };
    const refused = { duplicate: false, rename: false, move: false, copy: false, delete: false };
    expect(items(document.querySelector<HTMLElement>('[data-asset-guid="crate"]')!)).toMatchObject({ ...refused, open: true, select: true, "copy-asset-reference": true });
    expect(items(screen.getByTestId("content-folder-plugins/starter/assets/Props"))).toMatchObject(refused);

    // The keys do the same work, and a key that did nothing would look broken.
    const tile = screen.getByTestId("content-item-plugins/starter/assets/Crate.hasset");
    fireEvent.click(tile);
    // The toolbar's Delete is off as the menu's is.
    expect(screen.getByTestId<HTMLButtonElement>("content-browser-delete-selected").disabled).toBe(true);
    expect(screen.getByTestId<HTMLButtonElement>("content-browser-deselect-all").disabled).toBe(false);
    for (const [key, modifiers] of [["F2", {}], ["Delete", {}], ["d", { ctrlKey: true }]] as const) {
      tile.focus();
      fireEvent.keyDown(tile, { key, code: key === "d" ? "KeyD" : key, ...modifiers });
      expect(await screen.findByText("plugins/starter/assets is read-only.")).toBeTruthy();
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(screen.queryByDisplayValue("Crate")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(screen.queryByText("plugins/starter/assets is read-only.")).toBeNull();
    }

    // A phone has Delete under the grid, off as well.
    layout.phone = true;
    rerender(<KeybindProvider><ContentBrowserWorkspace /></KeybindProvider>);
    const bar = within(screen.getByTestId("content-browser-phone-selection"));
    expect(bar.getByTestId<HTMLButtonElement>("content-browser-delete-selected").disabled).toBe(true);
    expect(bar.getByTestId<HTMLButtonElement>("content-browser-deselect-all").disabled).toBe(false);
  });

  it("searches every sub-folder from the top folder, and only the open folder anywhere else", async () => {
    docs.thumbnailsEnabled = false;
    const named = (guid: string, name: string, path: string): IndexedAsset => {
      const asset = { ...texture(0), path };
      asset.header = { ...asset.header, guid, name };
      return asset;
    };
    const top = named("top-rock", "Rock", "assets/Rock.hasset");
    const shallow = named("char-rock", "RockGolem", "assets/Characters/RockGolem.hasset");
    const deep = named("deep-rock", "HeroRock", "assets/Characters/Heroes/HeroRock.hasset");
    const knight = named("knight", "Knight", "assets/Characters/Heroes/Knight.hasset");
    const root = projectContentRoot();
    const assets = [top, shallow, deep, knight];
    docs.assetRegistry = {
      isCodeSourceMissing: () => false,
      sourceFilePaths: () => new Set<string>(),
      getRoot: (id: string) => (id === "project" ? root : undefined),
      list: () => assets,
      folderTree: () => ({
        name: "assets", path: "assets", assets: ["top-rock"],
        children: [{
          name: "Characters", path: "assets/Characters", assets: ["char-rock"],
          children: [
            { name: "Heroes", path: "assets/Characters/Heroes", assets: ["deep-rock", "knight"], children: [] },
            { name: "Rocks", path: "assets/Characters/Rocks", assets: [], children: [] },
          ],
        }],
      }),
      getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
    };
    render(<ContentBrowserWorkspace />);
    const shown = () => ({
      assets: Array.from(document.querySelectorAll("[data-asset-guid]"), (tile) => tile.getAttribute("data-asset-guid")),
      folders: Array.from(document.querySelectorAll('[data-testid^="content-folder-"]'), (tile) => tile.getAttribute("data-testid")),
    });
    const search = (value: string) => fireEvent.change(screen.getByTestId("content-browser-search"), { target: { value } });

    expect(shown()).toEqual({ assets: ["top-rock"], folders: ["content-folder-assets/Characters"] });

    search("rock");
    await waitFor(() => expect(shown()).toEqual({
      assets: ["deep-rock", "top-rock", "char-rock"],
      folders: ["content-folder-assets/Characters/Rocks"],
    }));

    search("");
    await waitFor(() => expect(shown().assets).toEqual(["top-rock"]));
    fireEvent.doubleClick(screen.getByTestId("content-folder-assets/Characters"));
    await waitFor(() => expect(shown().assets).toEqual(["char-rock"]));
    search("rock");
    await waitFor(() => expect(shown()).toEqual({
      assets: ["char-rock"],
      folders: ["content-folder-assets/Characters/Rocks"],
    }));
  });

  it("clears an unsuccessful search without leaving the current folder", async () => {
    installRegistry([texture(1)]);
    render(<ContentBrowserWorkspace />);
    fireEvent.change(screen.getByTestId("content-browser-search"), { target: { value: "missing" } });
    fireEvent.click(await screen.findByRole("button", { name: "Clear Filters" }));
    expect((screen.getByTestId("content-browser-search") as HTMLInputElement).value).toBe("");
    expect(await screen.findByTestId("content-item-assets/tex-1.hasset")).toBeTruthy();
  });

  beforeEach(() => {
    docs.repairAfterAssetDelete.mockReset().mockResolvedValue(undefined);
    installRegistry(Array.from({ length: 80 }, (_, index) => texture(index)));
  });

  it("blocks editing with progress until deletion and reference cleanup finish", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([texture(0)]);
    let finishDelete!: () => void;
    let finishRepair!: () => void;
    const deleting = new Promise<void>((resolve) => { finishDelete = resolve; });
    const repairing = new Promise<void>((resolve) => { finishRepair = resolve; });
    const deleteAsset = vi.fn(() => deleting);
    Object.assign(docs.assetRegistry as object, { deleteAsset });
    docs.repairAfterAssetDelete.mockImplementation(() => repairing);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));

    const progress = screen.getByRole("dialog", { name: "Deleting Assets" });
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("0");
    expect(deleteAsset).not.toHaveBeenCalled();
    fireEvent.keyDown(progress, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Deleting Assets" })).toBeTruthy();
    await waitFor(() => expect(deleteAsset).toHaveBeenCalledWith("tex-0"));

    await act(async () => { finishDelete(); });
    await waitFor(() => expect(docs.repairAfterAssetDelete).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Deleting Assets" }).textContent).toContain("Updating References");
    await act(async () => { finishRepair(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Deleting Assets" })).toBeNull());
    expect((screen.getByTestId("content-browser-new-asset") as HTMLButtonElement).disabled).toBe(false);
  });

  it("names the asset a reference pass is at without a paint for each one, and names a later one", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([texture(0)]);
    Object.assign(docs.assetRegistry as object, { deleteAsset: async () => {} });
    const clock = vi.spyOn(performance, "now");
    let waited = 0;
    let finish!: () => void;
    const held = new Promise<void>((resolve) => { finish = resolve; });
    docs.repairAfterAssetDelete.mockImplementation(async (...args: unknown[]) => {
      const onProgress = args[2] as (name: string) => Promise<void>;
      const now = performance.now();
      clock.mockImplementation(() => now);
      const timers = vi.spyOn(globalThis, "setTimeout");
      for (let index = 0; index < 1000; index++) await onProgress(`asset-${index}`);
      waited = timers.mock.calls.length;
      timers.mockRestore();
      clock.mockImplementation(() => now + 60_000);
      await onProgress("late-asset");
      clock.mockRestore();
      await held;
    });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Deleting Assets" }).textContent).toContain("late-asset"));
    expect(waited).toBeLessThanOrEqual(1);
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Deleting Assets" })).toBeNull());
  });

  it("unblocks editing and reports a deletion failure", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([texture(0)]);
    Object.assign(docs.assetRegistry as object, {
      deleteAsset: async () => { throw new Error("Storage unavailable"); },
    });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: "Delete Failed" })).toBeTruthy());
    expect(screen.getByRole("alertdialog", { name: "Delete Failed" }).textContent).toContain("Storage unavailable");
    expect(screen.queryByRole("dialog", { name: "Deleting Assets" })).toBeNull();
  });

  it("refreshes the project after deleting an empty folder", async () => {
    docs.thumbnailsEnabled = false;
    installRegistry([], ["Empty"]);
    Object.assign(docs.assetRegistry as object, { deleteFolder: async () => {} });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-folder-assets/Empty"));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(docs.repairAfterAssetDelete).toHaveBeenCalledWith(
      new Set(), new Set(), expect.any(Function), ["assets/Empty"],
    ));
  });

  it("repairs only removed Class assets when a later deletion fails", async () => {
    docs.thumbnailsEnabled = false;
    const textureAsset = texture(0);
    const classAsset = texture(1);
    textureAsset.header.name = "Enemy";
    classAsset.header.name = "Enemy";
    classAsset.header.type = "Class";
    installRegistry([textureAsset, classAsset]);
    Object.assign(docs.assetRegistry as object, {
      deleteAsset: async (guid: string) => {
        if (guid === "tex-1") throw new Error("Class is locked");
      },
    });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: "Delete Failed" })).toBeTruthy());
    expect(docs.repairAfterAssetDelete).toHaveBeenCalledWith(new Set(["tex-0"]), new Set(), expect.any(Function), []);
  });

  it("keeps the tabs of assets a failed deletion did not reach", async () => {
    docs.thumbnailsEnabled = false;
    docs.closeDocumentsForPaths.mockClear();
    installRegistry([texture(0), texture(1), texture(2)]);
    Object.assign(docs.assetRegistry as object, {
      deleteAsset: async (guid: string) => {
        if (guid === "tex-1") throw new Error("Storage unavailable");
      },
    });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/tex-1.hasset"), { ctrlKey: true });
    fireEvent.click(screen.getByTestId("content-item-assets/tex-2.hasset"), { ctrlKey: true });
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: "Delete Failed" })).toBeTruthy());
    const closed = docs.closeDocumentsForPaths.mock.calls.flatMap(([paths]) => [...paths as Iterable<string>]);
    expect(closed).toContain("assets/tex-0.hasset");
    expect(closed).not.toContain("assets/tex-2.hasset");
  });

  it("changes nothing when a chosen folder holds a file its deletion would refuse", async () => {
    docs.thumbnailsEnabled = false;
    docs.closeDocumentsForPaths.mockClear();
    const { storage, registry } = await registryOnDisk({
      "assets/Actors/Hero.class.hasset": { type: "Class", guid: "hero" },
      "assets/Broken/cut-short.hasset": new Uint8Array(),
    });
    docs.assetRegistry = registry;
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-folder-assets/Actors"));
    fireEvent.click(screen.getByTestId("content-folder-assets/Broken"), { ctrlKey: true });
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: "Delete Failed" })).toBeTruthy());

    expect(screen.getByRole("alertdialog", { name: "Delete Failed" }).textContent).toContain("assets/Broken/cut-short.hasset");
    expect(docs.replaceClassReferencesBeforeDelete).not.toHaveBeenCalled();
    expect(docs.closeDocumentsForPaths).not.toHaveBeenCalled();
    expect(await storage.exists("assets/Actors/Hero.class.hasset")).toBe(true);
  });

  it("repairs the assets a folder deletion removed before it failed", async () => {
    docs.thumbnailsEnabled = false;
    const { storage, registry } = await registryOnDisk({
      "assets/Props/a.hasset": { type: "Material", guid: "a" },
      "assets/Props/b.hasset": { type: "Material", guid: "b" },
    });
    const remove = storage.remove.bind(storage);
    vi.spyOn(storage, "remove").mockImplementation(async (path) => {
      if (path === "assets/Props/b.hasset") throw new Error("Storage unavailable");
      await remove(path);
    });
    docs.assetRegistry = registry;
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-folder-assets/Props"));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(screen.getByRole("alertdialog", { name: "Delete Failed" })).toBeTruthy());

    expect(await storage.exists("assets/Props/a.hasset")).toBe(false);
    expect(docs.repairAfterAssetDelete).toHaveBeenCalledWith(new Set(["a"]), new Set(), expect.any(Function), []);
  });

  it("repairs a deleted Class by its compile id, not its display name", async () => {
    docs.thumbnailsEnabled = false;
    const classAsset = texture(0);
    classAsset.path = "assets/Rain-Weather.class.hasset";
    classAsset.header = { ...classAsset.header, type: "Class", name: "Actor", guid: "rain" };
    installRegistry([classAsset]);
    Object.assign(docs.assetRegistry as object, { deleteAsset: async () => {} });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId(`content-item-${classAsset.path}`));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    await waitFor(() => expect((screen.getByTestId("content-browser-delete-confirm") as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(docs.repairAfterAssetDelete).toHaveBeenCalledWith(
      new Set(["rain"]), new Set(["Rain_Weather"]), expect.any(Function), [],
    ));
  });

  it("mounts no tiles while hidden and shows the current folder again when visible", () => {
    docs.thumbnailsEnabled = false;
    stubGridSize(
      CONTENT_BROWSER_GRID_PAD_PX * 2 +
        CONTENT_BROWSER_TILE_WIDTH_PX * 4 +
        CONTENT_BROWSER_GRID_GAP_PX * 3,
      CONTENT_BROWSER_GRID_PAD_PX * 2 +
        CONTENT_BROWSER_TILE_HEIGHT_PX * 2 +
        CONTENT_BROWSER_GRID_GAP_PX,
    );
    const textures = Array.from({ length: 300 }, (_, index) => texture(index));
    installRegistry(textures);
    const tiles = () => document.querySelectorAll("[data-asset-path]");
    const { rerender } = render(<ContentBrowserWorkspace />);
    expect(tiles().length).toBeGreaterThan(0);

    rerender(<ContentBrowserWorkspace hidden />);
    expect(tiles()).toHaveLength(0);

    // A registry change while hidden appears once the browser is shown.
    const added = { ...texture(0), path: "assets/added.hasset" };
    added.header = { ...added.header, guid: "added", name: "added" };
    installRegistry([added, ...textures]);
    rerender(<ContentBrowserWorkspace hidden />);
    expect(tiles()).toHaveLength(0);

    rerender(<ContentBrowserWorkspace />);
    expect(screen.getByTestId("content-item-assets/added.hasset")).toBeTruthy();
    expect(screen.getByTestId("content-item-assets/tex-0.hasset")).toBeTruthy();
    expect(screen.queryByTestId("content-item-assets/tex-299.hasset")).toBeNull();
  });

  it("badges a Texture as Encoding when its encode starts, though its indexed header did not change", () => {
    docs.thumbnailsEnabled = false;
    const assets = [texture(0), texture(1)];
    installRegistry(assets);
    const { rerender } = render(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId("texture-compression-tex-0")).toBeNull();

    // An encode runs in memory: only the registry epoch and the running set tell the grid.
    docs.encodingTextures = new Set(["tex-0"]);
    docs.registryEpoch += 1;
    rerender(<ContentBrowserWorkspace />);
    expect(screen.getByTestId("texture-compression-tex-0").textContent).toBe("Encoding");
    expect(screen.queryByTestId("texture-compression-tex-1")).toBeNull();

    docs.encodingTextures = new Set();
    docs.registryEpoch += 1;
    rerender(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId("texture-compression-tex-0")).toBeNull();
  });

  it("filters the sorted grid in full sort order, including name ties", () => {
    docs.thumbnailsEnabled = false;
    const named = (guid: string, name: string, path: string): IndexedAsset => {
      const asset = { ...texture(0), path };
      asset.header = { ...asset.header, guid, name };
      return asset;
    };
    installRegistry([
      named("guid-b", "Rock", "assets/Rock.hasset"),
      named("guid-e", "Pebble", "assets/pebble.hasset"),
      named("guid-f", "Rockface", "assets/Rockface.hasset"),
      named("guid-a", "rock", "assets/rock-2.hasset"),
      named("guid-c", "Rock.png", "assets/Rock-png.hasset"),
      named("guid-d", "Boulder", "assets/boulder-rock.hasset"),
    ]);
    render(<ContentBrowserWorkspace />);
    const order = () =>
      Array.from(document.querySelectorAll("[data-asset-guid]"), (tile) =>
        tile.getAttribute("data-asset-guid"),
      );
    expect(order()).toEqual(["guid-d", "guid-e", "guid-a", "guid-b", "guid-c", "guid-f"]);

    fireEvent.change(screen.getByTestId("content-browser-search"), {
      target: { value: "ROCK" },
    });
    // "Rock" and "rock" tie on name and fall back to guid; "Rock.png" shows
    // as "Rock" but its full name sorts after them.
    expect(order()).toEqual(["guid-d", "guid-a", "guid-b", "guid-c", "guid-f"]);
  });

  it("shows thumbnails a batch at a time while the later ones are still loading", async () => {
    const assets = Array.from({ length: 6 }, (_, index) => texture(index));
    installRegistry(assets);
    const stalled = new Promise<Uint8Array>(() => {});
    // The first batch of four reads at once; the rest never finishes.
    loadAssetThumbnail.mockImplementation((guid) =>
      Number(guid.slice("tex-".length)) < 4
        ? Promise.resolve(new Uint8Array([137, 80, 78, 71]))
        : stalled);
    let sequence = 0;
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:batch-${++sequence}`);
    const imageFor = (asset: IndexedAsset) =>
      screen.getByTestId(`content-item-${asset.path}`).querySelector("img");
    try {
      render(<ContentBrowserWorkspace />);
      await waitFor(() => expect(imageFor(assets[3]!)).not.toBeNull());
      expect(imageFor(assets[0]!)).not.toBeNull();
      expect(imageFor(assets[4]!)).toBeNull();
      expect(imageFor(assets[5]!)).toBeNull();
    } finally {
      createUrl.mockRestore();
      loadAssetThumbnail.mockResolvedValue(new Uint8Array([1, 2, 3]));
    }
  });

  it("reads thumbnails once for changes that arrive together instead of once per change", async () => {
    installRegistry([texture(0)]);
    render(<ContentBrowserWorkspace />);
    await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledTimes(1));
    loadAssetThumbnail.mockClear();

    // Two captures land back to back, as a scroll changes the mounted tiles row after row.
    act(() => docs.thumbnailVersions.bump(["tex-0"]));
    act(() => docs.thumbnailVersions.bump(["tex-0"]));

    await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith("tex-0"));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(loadAssetThumbnail).toHaveBeenCalledTimes(1);
  });

  it("does not decode thumbnails while CSS-hidden", async () => {
    loadAssetThumbnail.mockClear();
    render(<ContentBrowserWorkspace hidden />);
    await Promise.resolve();
    await Promise.resolve();
    expect(loadAssetThumbnail).not.toHaveBeenCalled();
  });

  it("generates only explicitly selected thumbnails without capturing merely browsed assets", async () => {
    const selected = [texture(0), texture(1)];
    selected[0]!.header.type = "Material";
    selected[1]!.header.type = "Class";
    selected[1]!.header.parentClass = "Actor";
    const unselected = texture(2);
    unselected.header.type = "Model";
    installRegistry([...selected, unselected]);
    loadAssetThumbnail.mockResolvedValue(null);
    const jobs: ModelThumbnailJob[] = [];
    const unsubscribe = subscribeModelThumbnailJobs((batch) => jobs.push(...batch));
    try {
      render(<ContentBrowserWorkspace />);
      await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith(unselected.header.guid));
      expect(jobs).toEqual([]);
      fireEvent.click(screen.getByTestId(`content-item-${selected[0]!.path}`));
      fireEvent.click(screen.getByTestId(`content-item-${selected[1]!.path}`), { ctrlKey: true });
      fireEvent.contextMenu(screen.getByTestId(`content-item-${selected[1]!.path}`));
      fireEvent.click(screen.getByRole("menuitem", { name: "Generate Thumbnails" }));
      await waitFor(() => expect(jobs).toHaveLength(2));
      expect(jobs.map(({ guid }) => guid)).toEqual(selected.map(({ header }) => header.guid));
      expect(jobs.every((job) => job.projectGuid === docs.projectGuid && job.cacheKey?.includes(".preview-v1."))).toBe(true);
    } finally {
      unsubscribe();
      loadAssetThumbnail.mockResolvedValue(new Uint8Array([1, 2, 3]));
    }
  });

  it("offers no thumbnail for a Material that draws on no surface, and leaves it out of a selection", async () => {
    const [surface, particle] = [texture(0), texture(1)];
    for (const [asset, domain] of [[surface!, "surface"], [particle!, "particle"]] as const) {
      asset.header.type = "Material";
      asset.header.payload = { domain };
    }
    installRegistry([surface!, particle!]);
    const jobs: ModelThumbnailJob[] = [];
    const unsubscribe = subscribeModelThumbnailJobs((batch) => jobs.push(...batch));
    try {
      render(<ContentBrowserWorkspace />);
      fireEvent.contextMenu(screen.getByTestId(`content-item-${particle!.path}`));
      expect(screen.getByRole("menuitem", { name: /Rename/ })).toBeTruthy();
      expect(screen.queryByRole("menuitem", { name: "Generate Thumbnail" })).toBeNull();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      fireEvent.click(screen.getByTestId(`content-item-${particle!.path}`));
      fireEvent.click(screen.getByTestId(`content-item-${surface!.path}`), { ctrlKey: true });
      fireEvent.contextMenu(screen.getByTestId(`content-item-${surface!.path}`));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Generate Thumbnails" }));
      await waitFor(() => expect(jobs.map(({ guid }) => guid)).toEqual([surface!.header.guid]));
    } finally {
      unsubscribe();
    }
  });

  it.each([["Model", "Animation"], ["Material", "Class"]])("shows %s and %s thumbnails when capture finishes, then replaces recaptures", async (firstType, secondType) => {
    const model = texture(0);
    model.header.type = firstType!;
    const animation = texture(1);
    animation.header.type = secondType!;
    if (secondType === "Class") animation.header.parentClass = "Actor";
    installRegistry([model, animation]);
    const createUrl = vi.spyOn(URL, "createObjectURL");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL");
    let available = false;
    let sequence = 0;
    createUrl.mockImplementation(() => `blob:thumbnail-${++sequence}`);
    loadAssetThumbnail.mockImplementation(async () => available ? new Uint8Array([137, 80, 78, 71]) : null);
    try {
      render(<ContentBrowserWorkspace />);
      await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith(animation.header.guid));
      expect(screen.getByTestId(`content-item-${model.path}`).querySelector("img")).toBeNull();
      available = true;
      act(() => docs.thumbnailVersions.bump([model.header.guid, animation.header.guid]));
      await waitFor(() => expect(screen.getByTestId(`content-item-${animation.path}`).querySelector("img")).not.toBeNull());
      const oldUrl = screen.getByTestId(`content-item-${model.path}`).querySelector("img")!.getAttribute("src");
      let srcWhenRevoked: string | null | undefined;
      revokeUrl.mockImplementation((url) => {
        if (url === oldUrl) {
          srcWhenRevoked = screen.getByTestId(`content-item-${model.path}`).querySelector("img")?.getAttribute("src");
        }
      });
      act(() => docs.thumbnailVersions.bump([model.header.guid]));
      await waitFor(() => {
        const image = screen.getByTestId(`content-item-${model.path}`).querySelector("img");
        expect(image).not.toBeNull();
        expect(image!.getAttribute("src")).not.toBe(oldUrl);
      });
      // The replaced URL is revoked once the new one has rendered, not while the old image still shows it.
      await waitFor(() => expect(revokeUrl).toHaveBeenCalledWith(oldUrl));
      expect(srcWhenRevoked).toBeTruthy();
      expect(srcWhenRevoked).not.toBe(oldUrl);
    } finally {
      createUrl.mockRestore();
      revokeUrl.mockRestore();
      loadAssetThumbnail.mockResolvedValue(new Uint8Array([1, 2, 3]));
    }
  });

  it("keeps existing images mounted through consecutive captures and a delayed replacement", async () => {
    const model = texture(0);
    model.header.type = "Model";
    const animation = texture(1);
    animation.header.type = "Animation";
    const unchanged = texture(2);
    installRegistry([model, animation, unchanged]);
    let sequence = 0;
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:stable-${++sequence}`);
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL");
    const imageFor = (path: string) => screen.getByTestId(`content-item-${path}`).querySelector("img");
    try {
      render(<ContentBrowserWorkspace />);
      await waitFor(() => expect(imageFor(unchanged.path)).not.toBeNull());
      const modelImage = imageFor(model.path)!;
      const modelUrl = modelImage.getAttribute("src");
      const animationImage = imageFor(animation.path)!;
      const animationUrl = animationImage.getAttribute("src");
      const textureImage = imageFor(unchanged.path)!;
      const textureUrl = textureImage.getAttribute("src");
      let resolveReplacement!: (bytes: Uint8Array) => void;
      const replacement = new Promise<Uint8Array>((resolve) => { resolveReplacement = resolve; });
      loadAssetThumbnail.mockImplementation((guid) => guid === model.header.guid
        ? replacement : Promise.resolve(new Uint8Array([1, 2, 3])));
      loadAssetThumbnail.mockClear();
      act(() => docs.thumbnailVersions.bump([model.header.guid]));
      await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith(model.header.guid));
      expect(imageFor(model.path)).toBe(modelImage);
      expect(modelImage.getAttribute("src")).toBe(modelUrl);
      expect(imageFor(animation.path)).toBe(animationImage);
      expect(animationImage.getAttribute("src")).toBe(animationUrl);
      expect(revokeUrl).not.toHaveBeenCalled();

      // Another completion supersedes the pending refresh without blanking any tile.
      act(() => docs.thumbnailVersions.bump([animation.header.guid]));
      expect(imageFor(model.path)).toBe(modelImage);
      expect(modelImage.getAttribute("src")).toBe(modelUrl);
      expect(imageFor(unchanged.path)).toBe(textureImage);
      await act(async () => { resolveReplacement(new Uint8Array([137, 80, 78, 71])); });
      await waitFor(() => expect(modelImage.getAttribute("src")).not.toBe(modelUrl));
      expect(imageFor(animation.path)).toBe(animationImage);
      expect(animationImage.getAttribute("src")).not.toBe(animationUrl);
      expect(imageFor(unchanged.path)).toBe(textureImage);
      expect(textureImage.getAttribute("src")).toBe(textureUrl);
      expect(loadAssetThumbnail).not.toHaveBeenCalledWith(unchanged.header.guid);
      await waitFor(() => {
        expect(revokeUrl).toHaveBeenCalledWith(modelUrl);
        expect(revokeUrl).toHaveBeenCalledWith(animationUrl);
      });
      expect(revokeUrl).not.toHaveBeenCalledWith(textureUrl);
    } finally {
      createUrl.mockRestore();
      revokeUrl.mockRestore();
      loadAssetThumbnail.mockResolvedValue(new Uint8Array([1, 2, 3]));
    }
  });

  it("abandons a deferred thumbnail when a newer capture replaces it", async () => {
    const model = texture(0);
    model.header.type = "Model";
    installRegistry([model]);
    let resolveOld!: (bytes: Uint8Array) => void;
    const oldLoad = new Promise<Uint8Array>((resolve) => { resolveOld = resolve; });
    loadAssetThumbnail.mockImplementationOnce(() => oldLoad);
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:current");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL");
    try {
      render(<ContentBrowserWorkspace />);
      await waitFor(() => expect(loadAssetThumbnail).toHaveBeenCalledWith(model.header.guid));
      act(() => docs.thumbnailVersions.bump([model.header.guid]));
      await waitFor(() => {
        expect(screen.getByTestId(`content-item-${model.path}`).querySelector("img")?.getAttribute("src")).toBe("blob:current");
      });
      await act(async () => { resolveOld(new Uint8Array([1, 2, 3])); });
      expect(createUrl).toHaveBeenCalledTimes(1);
      expect(revokeUrl).not.toHaveBeenCalledWith("blob:current");
      expect(screen.getByTestId(`content-item-${model.path}`).querySelector("img")?.getAttribute("src")).toBe("blob:current");
    } finally {
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });

  it("uses an on-demand folder drawer on phones and returns to the chosen folder", async () => {
    layout.phone = true;
    docs.thumbnailsEnabled = false;
    const nested = { ...texture(1), path: "assets/Textures/tex-1.hasset" };
    installRegistry([texture(0), nested], ["Textures"]);
    render(<ContentBrowserWorkspace />);

    expect(screen.queryByTestId("content-browser-folder-tree")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Browse Folders" }));
    expect(screen.getByRole("dialog", { name: "Folders" })).toBeTruthy();
    const folder = screen.getByTestId("tree-row-assets/Textures");
    tapTreeRow(folder, "touch");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Folders" })).toBeNull();
    });
    expect(
      screen.getByRole("button", { name: "Browse Folders" }).textContent,
    ).toContain("Textures");
    expect(
      screen.getByTestId("content-item-assets/Textures/tex-1.hasset"),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("content-item-assets/tex-0.hasset"),
    ).toBeNull();
  });

  it("extends a keyboard range in the tree from the row where it started", () => {
    docs.thumbnailsEnabled = false;
    installRegistry([texture(0), texture(1), texture(2)]);
    render(<ContentBrowserWorkspace />);
    const tree = screen.getByTestId("content-browser-folder-tree");
    tapTreeRow(screen.getByTestId("tree-row-assets/tex-1.hasset"));
    fireEvent.keyDown(tree, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(tree, { key: "ArrowUp", shiftKey: true });

    const selected = (index: number) =>
      screen.getByTestId(`content-item-assets/tex-${index}.hasset`).getAttribute("data-selected");
    expect([selected(0), selected(1), selected(2)]).toEqual(["false", "true", "false"]);
  });

  it("keeps folder navigation alongside assets on larger screens", () => {
    docs.thumbnailsEnabled = false;
    render(<ContentBrowserWorkspace />);
    expect(screen.getByTestId("content-browser-folder-tree")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Browse Folders" })).toBeNull();
  });

  it("restores the folder pane when a phone window widens", () => {
    // StrictMode re-registers the returning pane after the assets pane; the
    // resizable group must not keep that order and crash on its separator.
    layout.phone = true;
    docs.thumbnailsEnabled = false;
    const { rerender } = render(<StrictMode><ContentBrowserWorkspace /></StrictMode>);
    layout.phone = false;
    rerender(<StrictMode><ContentBrowserWorkspace /></StrictMode>);
    expect(screen.getByTestId("content-browser-folder-tree")).toBeTruthy();
  });

  it("dismisses folder navigation when the Content Browser becomes hidden", async () => {
    layout.phone = true;
    docs.thumbnailsEnabled = false;
    const { rerender } = render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByRole("button", { name: "Browse Folders" }));
    expect(screen.getByRole("dialog", { name: "Folders" })).toBeTruthy();
    rerender(<ContentBrowserWorkspace hidden />);
    rerender(<ContentBrowserWorkspace />);
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Folders" })).toBeNull();
    });
  });

  it("does not offer Open for an asset without a document editor", () => {
    layout.phone = true;
    docs.thumbnailsEnabled = false;
    const mesh = texture(0);
    mesh.header.type = "Mesh";
    installRegistry([mesh]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    expect(screen.queryByRole("button", { name: "Open Selected Item" })).toBeNull();
    expect(screen.getByTestId("content-browser-delete-selected")).toBeTruthy();
  });

  it("offers a direct Open action for the selected asset on phones", async () => {
    layout.phone = true;
    docs.thumbnailsEnabled = false;
    installRegistry([texture(0)]);
    render(<ContentBrowserWorkspace />);

    expect(
      screen.queryByRole("button", { name: "Open Selected Item" }),
    ).toBeNull();
    fireEvent.click(screen.getByTestId("content-item-assets/tex-0.hasset"));
    fireEvent.click(screen.getByRole("button", { name: "Open Selected Item" }));

    await waitFor(() =>
      expect(docs.openDocument).toHaveBeenCalledWith({
        kind: "texture",
        path: "assets/tex-0.hasset",
        label: "tex-0",
      }),
    );
    fireEvent.click(screen.getByTestId("content-browser-deselect-all"));
    expect(
      screen.queryByRole("button", { name: "Open Selected Item" }),
    ).toBeNull();
  });
});

describe("ContentBrowserWorkspace Select mode", () => {
  const tile = (index: number) => screen.getByTestId(`content-item-assets/tex-${index}.hasset`);
  const isSelected = (element: HTMLElement) => element.getAttribute("data-selected") === "true";
  const selectMode = () => screen.getByTestId("content-browser-select-mode");
  const deleteLabel = () => screen.getByTestId("content-browser-delete-selected").textContent;

  beforeEach(() => {
    docs.thumbnailsEnabled = false;
  });

  it("toggles tiles with a plain tap, opens nothing and keeps the selection on empty space until Cancel", async () => {
    installRegistry([texture(0), texture(1)], ["Characters"]);
    render(<ContentBrowserWorkspace />);
    const grid = screen.getByTestId("content-browser-asset-grid");
    const folder = screen.getByTestId("content-folder-assets/Characters");

    // Outside Select mode a tap replaces the selection and empty space clears it.
    fireEvent.click(tile(0));
    fireEvent.click(tile(1));
    expect([isSelected(tile(0)), isSelected(tile(1))]).toEqual([false, true]);
    fireEvent.click(grid);
    expect(isSelected(tile(1))).toBe(false);
    expect(screen.queryByTestId("content-browser-tile-select-mark")).toBeNull();

    fireEvent.click(selectMode());
    expect(selectMode().textContent).toBe("Cancel");
    expect(selectMode().getAttribute("aria-label")).toBe("Cancel Selection");
    expect(screen.getAllByTestId("content-browser-tile-select-mark")).toHaveLength(3);
    // Deselect All and Cancel take the standalone Deselect's place.
    expect(screen.queryByTestId("content-browser-deselect-all")).toBeNull();
    expect(deleteLabel()).toBe("Delete (0)");

    fireEvent.click(tile(0));
    fireEvent.click(tile(1));
    fireEvent.click(folder);
    expect([isSelected(tile(0)), isSelected(tile(1)), isSelected(folder)]).toEqual([true, true, true]);
    expect(within(tile(0)).getByTestId("content-browser-tile-select-mark").getAttribute("data-selected")).toBe("true");
    fireEvent.click(tile(1));
    expect(isSelected(tile(1))).toBe(false);
    expect(deleteLabel()).toBe("Delete (2)");

    fireEvent.doubleClick(tile(0));
    fireEvent.doubleClick(folder);
    fireEvent.keyDown(tile(0), { key: "Enter" });
    fireEvent.click(grid);
    fireEvent.doubleClick(grid);
    await act(async () => {});
    expect(docs.openDocument).not.toHaveBeenCalled();
    expect(screen.getByTestId("content-folder-assets/Characters")).toBeTruthy();
    expect(screen.queryByTestId("new-asset-type-menu-query")).toBeNull();
    expect([isSelected(tile(0)), isSelected(folder)]).toEqual([true, true]);

    fireEvent.click(selectMode());
    expect(selectMode().textContent).toBe("Select");
    expect(screen.queryByTestId("content-browser-tile-select-mark")).toBeNull();
    expect([isSelected(tile(0)), isSelected(folder)]).toEqual([false, false]);
    expect(screen.queryByTestId("content-browser-delete-selected")).toBeNull();
  });

  it("adds a Shift range to the selection in Select mode", () => {
    installRegistry([0, 1, 2, 3].map(texture));
    render(<ContentBrowserWorkspace />);
    fireEvent.click(selectMode());
    fireEvent.click(tile(3));
    fireEvent.click(tile(0));
    fireEvent.click(tile(1), { shiftKey: true });
    expect([0, 1, 2, 3].map((index) => isSelected(tile(index)))).toEqual([true, true, false, true]);
  });

  it("selects every listed tile with Select All, including tiles not mounted, then deselects them all", () => {
    stubGridSize(
      CONTENT_BROWSER_GRID_PAD_PX * 2 + CONTENT_BROWSER_TILE_WIDTH_PX * 4 + CONTENT_BROWSER_GRID_GAP_PX * 3,
      CONTENT_BROWSER_GRID_PAD_PX * 2 + CONTENT_BROWSER_TILE_HEIGHT_PX * 2 + CONTENT_BROWSER_GRID_GAP_PX,
    );
    installRegistry(Array.from({ length: 300 }, (_, index) => texture(index)), ["Characters"]);
    render(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId("content-item-assets/tex-299.hasset")).toBeNull();
    fireEvent.click(selectMode());
    fireEvent.click(tile(0));
    const selectAll = screen.getByTestId("content-browser-select-all");
    expect(selectAll.textContent).toBe("Select All");
    fireEvent.click(selectAll);
    // 300 assets and the folder, though only the first rows are mounted.
    expect(document.querySelectorAll("[data-asset-path]").length).toBeLessThan(300);
    expect(deleteLabel()).toBe("Delete (301)");
    expect(selectAll.textContent).toBe("Deselect All");
    expect(selectAll.getAttribute("aria-label")).toBe("Deselect All");

    fireEvent.click(selectAll);
    expect(deleteLabel()).toBe("Delete (0)");
    expect(selectAll.textContent).toBe("Select All");
  });

  it("disables Select All with nothing listed", () => {
    installRegistry([]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(selectMode());
    expect((screen.getByTestId("content-browser-select-all") as HTMLButtonElement).disabled).toBe(true);
  });

  it("clears the selection and leaves Select mode with Escape, but not from a text field", () => {
    installRegistry([texture(0), texture(1)]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(selectMode());
    fireEvent.click(tile(0));
    const search = screen.getByTestId("content-browser-search");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(isSelected(tile(0))).toBe(true);
    fireEvent.keyDown(tile(0), { key: "Escape" });
    expect(isSelected(tile(0))).toBe(false);
    expect(selectMode().textContent).toBe("Select");
  });

  it("leaves Select mode once Delete (N) finishes", async () => {
    installRegistry([texture(0), texture(1)]);
    const deleteAsset = vi.fn(async () => {});
    Object.assign(docs.assetRegistry as object, { deleteAsset });
    render(<ContentBrowserWorkspace />);
    fireEvent.click(selectMode());
    fireEvent.click(tile(0));
    fireEvent.click(tile(1));
    fireEvent.click(screen.getByTestId("content-browser-delete-selected"));
    // Still selecting while the confirmation shows.
    expect(selectMode().textContent).toBe("Cancel");
    fireEvent.click(screen.getByTestId("content-browser-delete-confirm"));
    await waitFor(() => expect(deleteAsset).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(selectMode().textContent).toBe("Select"));
    expect(screen.queryByTestId("content-browser-tile-select-mark")).toBeNull();
  });

  it("enters Select mode from a tile menu's Select with that tile selected, and hides Select while selecting", () => {
    installRegistry([texture(0), texture(1)]);
    render(<ContentBrowserWorkspace />);
    fireEvent.contextMenu(tile(1));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    expect(selectMode().textContent).toBe("Cancel");
    expect([isSelected(tile(0)), isSelected(tile(1))]).toEqual([false, true]);

    fireEvent.contextMenu(tile(1));
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Select" })).toBeNull();
  });

  it("leaves Select mode when the Open action opens the selection", async () => {
    installRegistry([texture(0)]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(selectMode());
    fireEvent.click(tile(0));
    fireEvent.click(screen.getByTestId("content-browser-open-selected"));
    await waitFor(() => expect(docs.openDocument).toHaveBeenCalledOnce());
    expect(selectMode().textContent).toBe("Select");
  });

  it("leaves Select mode when an asset's menu opens it", async () => {
    installRegistry([texture(0)]);
    render(<ContentBrowserWorkspace />);
    fireEvent.click(selectMode());
    fireEvent.contextMenu(tile(0));
    fireEvent.click(screen.getByRole("menuitem", { name: "Open" }));
    await waitFor(() => expect(docs.openDocument).toHaveBeenCalledOnce());
    expect(selectMode().textContent).toBe("Select");
  });

  it("offers Select, Select All and Delete on phones, with Select as an icon in the toolbar", () => {
    layout.phone = true;
    installRegistry([texture(0), texture(1)]);
    render(<ContentBrowserWorkspace />);
    expect(screen.queryByTestId("content-browser-phone-selection")).toBeNull();
    expect(selectMode().textContent).toBe("");
    expect(selectMode().getAttribute("aria-label")).toBe("Select Assets");
    fireEvent.click(selectMode());
    const bar = screen.getByTestId("content-browser-phone-selection");
    fireEvent.click(within(bar).getByTestId("content-browser-select-all"));
    expect([isSelected(tile(0)), isSelected(tile(1))]).toEqual([true, true]);
    expect(within(bar).getByTestId("content-browser-delete-selected").textContent).toBe("Delete (2)");
  });

  it.each(["mouse", "touch"] as const)("selects nothing with a %s drag across tiles", (pointerType) => {
    installRegistry([texture(0), texture(1), texture(2)]);
    render(<ContentBrowserWorkspace />);
    const original = document.elementFromPoint;
    document.elementFromPoint = () => tile(2);
    try {
      dispatchPointerEvent(tile(0), "pointerdown", { pointerType, clientX: 10, clientY: 10, buttons: 1 });
      for (const x of [40, 120, 240]) {
        dispatchPointerEvent(tile(0), "pointermove", { pointerType, clientX: x, clientY: 10, buttons: 1 });
      }
      dispatchPointerEvent(tile(2), "pointerup", { pointerType, clientX: 240, clientY: 10 });
    } finally {
      document.elementFromPoint = original;
    }
    expect([0, 1, 2].map((index) => isSelected(tile(index)))).toEqual([false, false, false]);
  });
});

describe("ContentBrowserWorkspace reveals what it selects", () => {
  const COLUMNS = 4;
  const stride = CONTENT_BROWSER_TILE_HEIGHT_PX + CONTENT_BROWSER_GRID_GAP_PX;
  const gridWidth = CONTENT_BROWSER_GRID_PAD_PX * 2 + COLUMNS * (CONTENT_BROWSER_TILE_WIDTH_PX + CONTENT_BROWSER_GRID_GAP_PX);
  const grid = () => screen.getByTestId("content-browser-asset-grid");
  const many = () => Array.from({ length: 100 }, (_, index) => {
    const asset = texture(index);
    return { ...asset, header: { ...asset.header, name: `tex-${String(index).padStart(3, "0")}` } };
  });
  /** The tile's row is inside the 400 px the grid shows. */
  function expectShown(path: string, index: number) {
    // jsdom sends no scroll event for a scroll the grid makes itself.
    fireEvent.scroll(grid());
    const tile = screen.getByTestId(`content-item-${path}`);
    expect(tile.getAttribute("data-selected")).toBe("true");
    const top = CONTENT_BROWSER_GRID_PAD_PX + Math.floor(index / COLUMNS) * stride;
    expect(grid().scrollTop).toBeLessThanOrEqual(top);
    expect(grid().scrollTop + 400).toBeGreaterThanOrEqual(top + CONTENT_BROWSER_TILE_HEIGHT_PX);
  }

  it("scrolls to the asset Find selects, also when its tab was hidden, and to the same one again", async () => {
    stubGridSize(gridWidth, 400);
    installRegistry(many());
    const view = render(<ContentBrowserWorkspace hidden />);
    const find = () => act(() => projectSearch.set({ kind: "class", classId: "", guid: "tex-90", path: "assets/tex-90.hasset" }));
    find();
    view.rerender(<ContentBrowserWorkspace hidden={false} />);
    await waitFor(() => expectShown("assets/tex-90.hasset", 90));

    // Scrolled away, then found again: the selection is the same, the grid still goes there.
    grid().scrollTop = 0;
    fireEvent.scroll(grid());
    await waitFor(() => expect(screen.queryByTestId("content-item-assets/tex-90.hasset")).toBeNull());
    find();
    await waitFor(() => expectShown("assets/tex-90.hasset", 90));
  });

  it("scrolls to a new asset, and leaves the scroll alone once it has", async () => {
    stubGridSize(gridWidth, 400);
    const assets = many();
    installRegistry(assets);
    const created = { ...texture(0), path: "assets/zebra.mat.hasset", header: { ...texture(0).header, type: "Material", name: "zebra", guid: "zebra" } };
    docs.assetRegistry = { ...(docs.assetRegistry as object), createAsset: vi.fn(async () => { assets.push(created); return created; }) };
    docs.noteAssetsCreated.mockImplementation(() => { docs.registryEpoch += 1; });
    const view = render(<ContentBrowserWorkspace />);
    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Material"));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "zebra" } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    await waitFor(() => expectShown("assets/zebra.mat.hasset", 100));

    grid().scrollTop = 0;
    fireEvent.scroll(grid());
    assets.push(texture(500));
    docs.registryEpoch += 1;
    view.rerender(<ContentBrowserWorkspace />);
    expect(grid().scrollTop).toBe(0);
  });
});

describe("ContentBrowserWorkspace creating assets", () => {
  /**
   * A real registry over memory storage with the editor's pending writes, so
   * creations stay unsaved as in the editor. `noteAssetsCreated` advances the
   * epoch and re-renders as the provider does, so what the grid and dialogs
   * show after a create is exactly what the mounted registry indexed.
   */
  async function mountProject() {
    const disk = new MemoryStorageAdapter("documents");
    await disk.openDocumentsProject("test.hproject");
    const storage = new PendingWriteStorage(disk);
    const registry = new AssetRegistry(storage, { pendingWrites: storage });
    await registry.mountRoot(projectContentRoot());
    docs.assetRegistry = registry;
    docs.thumbnailsEnabled = false;
    const view = render(<ContentBrowserWorkspace />);
    const indexChanged = () => {
      docs.registryEpoch += 1;
      act(() => view.rerender(<ContentBrowserWorkspace />));
    };
    docs.noteAssetsCreated.mockImplementation(indexChanged);
    // A folder rename rescans; the registry already moved it in place.
    docs.refreshAssetRegistry.mockImplementation(async () => indexChanged());
    return registry;
  }

  async function createAsset(type: string, name: string) {
    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId(`search-item-${type}`));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: name } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-new-asset-dialog")).toBeNull());
  }

  it("lists a created Class and offers it as a parent without remounting the registry", async () => {
    await mountProject();
    await createAsset("Class", "Hero");

    expect(await screen.findByTestId("content-item-assets/Hero.class.hasset")).toBeTruthy();
    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-Class"));
    expect(screen.getByTestId("tree-row-Hero")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(docs.noteAssetsCreated).toHaveBeenCalledTimes(1);
    expect(docs.refreshAssetRegistry).not.toHaveBeenCalled();
  });

  it("starts a Data Tree without the Data Definition chosen last once that is deleted, and keeps one that still exists", async () => {
    const registry = await mountProject();
    const named = (name: string) => registry.list().find((asset) => asset.header.name === name)!;
    const definitionOf = async (name: string) => {
      await waitFor(() => expect(named(name)).toBeTruthy());
      return (await registry.readAssetDocument(named(name).header.guid)).payload.defaultDefinitionGuid;
    };
    await createAsset("DataDefinition", "Stats");
    const stats = named("Stats").header.guid;
    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-DataTree"));
    fireEvent.click(screen.getByTestId("new-asset-definition"));
    fireEvent.click(await screen.findByTestId(`search-item-${stats}`));
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Loot" } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    expect(await definitionOf("Loot")).toBe(stats);
    await createAsset("DataTree", "Kept");
    expect(await definitionOf("Kept")).toBe(stats);

    for (const name of ["Loot", "Kept", "Stats"]) await registry.deleteAsset(named(name).header.guid);
    act(() => docs.noteAssetsCreated());
    await createAsset("DataTree", "Empty");
    expect(await definitionOf("Empty")).toBeNull();
  }, 30_000);

  it("offers no deleted Parent Class again, and keeps the last choice that still exists", async () => {
    const registry = await mountProject();
    const pickParent = (id: string) => tapTreeRow(screen.getByTestId(`tree-row-${id}`));
    const openClassDialog = () => {
      fireEvent.click(screen.getByTestId("content-browser-new-asset"));
      fireEvent.click(screen.getByTestId("search-item-Class"));
    };
    await createAsset("Class", "Hero");
    openClassDialog();
    pickParent("Hero");
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Knight" } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    await waitFor(() => expect(registry.list().find((asset) => asset.header.name === "Knight")?.header.parentClass).toBe("Hero"));

    openClassDialog();
    expect(screen.getByTestId("tree-row-Hero").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    for (const name of ["Knight", "Hero"]) await registry.deleteAsset(registry.list().find((asset) => asset.header.name === name)!.header.guid);
    act(() => docs.noteAssetsCreated());
    await createAsset("Class", "Loner");
    expect(registry.list().find((asset) => asset.header.name === "Loner")?.header.parentClass).toBe("Object");
    // Four passes through the New Asset dialog, each over the whole Parent Class tree.
  }, 30_000);

  it("picks the type from a menu opened by double-tapping empty grid space", async () => {
    await mountProject();
    fireEvent.doubleClick(screen.getByTestId("content-browser-asset-grid"), { clientX: 120, clientY: 80 });
    expect(screen.queryByTestId("content-browser-new-asset-dialog")).toBeNull();
    fireEvent.change(screen.getByTestId("new-asset-type-menu-query"), { target: { value: "water" } });
    fireEvent.click(screen.getByTestId("search-item-Water"));
    await waitFor(() => expect(screen.queryByTestId("new-asset-type-menu")).toBeNull());
    expect(screen.getByTestId("new-asset-type-description").textContent).toMatch(/water appearance/);
    fireEvent.change(screen.getByTestId("new-asset-name"), { target: { value: "Lagoon" } });
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    expect(await screen.findByTestId("content-item-assets/Lagoon.water.hasset")).toBeTruthy();
  });

  it("opens every asset New Asset makes, whatever its kind", async () => {
    await mountProject();
    for (const [type, kind] of [["Class", "graph"], ["Material", "material"], ["Enum", "enum"], ["InputAction", "input-action"], ["RenderTarget", "render-target"]]) {
      docs.openDocument.mockClear();
      await createAsset(type!, `New ${type}`);
      await waitFor(() => expect(docs.openDocument).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind, label: `New ${type}` })));
    }
  }, 30_000);

  it("opens a created Scene without remounting the registry", async () => {
    await mountProject();
    await createAsset("Scene", "Level");

    await waitFor(() =>
      expect(docs.openDocument).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scene", path: "assets/Level.scene.hasset" }),
      ),
    );
    expect(docs.refreshAssetRegistry).not.toHaveBeenCalled();
  });

  it("renames a new folder inline in its tile, then lists a Material Instance beside its parent without remounting the registry", async () => {
    const registry = await mountProject();
    fireEvent.click(screen.getByTestId("content-browser-new-asset"));
    fireEvent.click(screen.getByTestId("search-item-folder"));
    const field = await screen.findByTestId("content-folder-rename-assets/NewFolder") as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(screen.getByTestId("content-folder-assets/NewFolder").getAttribute("data-selected")).toBe("true");
    fireEvent.change(field, { target: { value: "Looks" } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(registry.folderTree("project").children.map((folder) => folder.path)).toEqual(["assets/Looks"]));
    fireEvent.doubleClick(await screen.findByTestId("content-folder-assets/Looks"));
    const location = await screen.findByRole("navigation", { name: "Folder Location" });
    await waitFor(() => expect(location.querySelector('[aria-current="page"]')?.textContent).toBe("Looks"));
    docs.refreshAssetRegistry.mockClear();
    docs.noteAssetsCreated.mockClear();

    await createAsset("Material", "Rock");
    const rock = registry.list().find((asset) => asset.header.name === "Rock")!;
    fireEvent.contextMenu(await screen.findByTestId(`content-item-${rock.path}`));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create Instance" }));

    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "MaterialInstance")).toBe(true));
    const instance = registry.list().find((asset) => asset.header.type === "MaterialInstance")!;
    expect(instance.header.name).toBe("Rock_Instance");
    expect(instance.path).toBe("assets/Looks/Rock_Instance.matinst.hasset");
    expect(await screen.findByTestId(`content-item-${instance.path}`)).toBeTruthy();
    expect(docs.noteAssetsCreated).toHaveBeenCalledTimes(2);
    expect(docs.refreshAssetRegistry).not.toHaveBeenCalled();
  });

  it("creates a Sprite Animation from Textures and a Sprite in name order, and a Tileset from one Texture", async () => {
    const registry = await mountProject();
    for (const name of ["Run_10", "Run_2"]) {
      await registry.createAsset("project", `${name}.texture.hasset`, {
        guid: `tex-${name}`, name, type: "Texture", version: 1, dependencies: [], payload: { width: 64, height: 32 }, chunks: [],
      });
    }
    await createAsset("Sprite", "Run_1");
    const sprite = registry.list().find((asset) => asset.header.type === "Sprite")!;
    fireEvent.click(await screen.findByTestId("content-item-assets/Run_10.texture.hasset"));
    fireEvent.click(screen.getByTestId("content-item-assets/Run_2.texture.hasset"), { ctrlKey: true });
    fireEvent.click(screen.getByTestId(`content-item-${sprite.path}`), { ctrlKey: true });
    fireEvent.contextMenu(screen.getByTestId(`content-item-${sprite.path}`));
    expect(screen.queryByRole("menuitem", { name: "Create Tileset" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Create Sprite Animation" }));

    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "SpriteAnimation")).toBe(true));
    const animation = registry.list().find((asset) => asset.header.type === "SpriteAnimation")!;
    // Named after the first frame without its number.
    expect(animation.header.name).toBe("Run");
    expect(animation.path).toBe("assets/Run.spriteanim.hasset");
    const frames = (animation.header.payload as { frames: Array<{ spriteGuid?: string; textureGuid: string }> }).frames;
    expect(frames.map((frame) => frame.spriteGuid ?? frame.textureGuid)).toEqual([sprite.header.guid, "tex-Run_2", "tex-Run_10"]);
    await waitFor(() =>
      expect(docs.openDocument).toHaveBeenCalledWith(expect.objectContaining({ path: animation.path })),
    );

    // Right-clicking an unselected tile acts on it alone.
    const animationTile = await screen.findByTestId(`content-item-${animation.path}`);
    // A new press ends the menu's hold on the next click.
    fireEvent.pointerDown(animationTile);
    fireEvent.click(animationTile);
    fireEvent.contextMenu(screen.getByTestId("content-item-assets/Run_2.texture.hasset"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create Tileset" }));
    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "Tileset")).toBe(true));
    const tileset = registry.list().find((asset) => asset.header.type === "Tileset")!;
    expect(tileset.header.name).toBe("Run_2");
    expect(tileset.header.payload).toMatchObject({ textureGuid: "tex-Run_2", atlasWidth: 64, atlasHeight: 32 });
    expect(tileset.header.dependencies).toEqual(["tex-Run_2"]);
  });

  it("says of a Material made from a dx normal map that nothing turns round that its bumps look upside down, in a window over the tab that opens", async () => {
    const registry = await mountProject();
    for (const name of ["Rock_albedo", "Rock_nor_dx", "Slate_nor_gl"]) {
      await registry.createAsset("project", `${name}.texture.hasset`, {
        guid: `tex-${name}`, name, type: "Texture", version: 1, dependencies: [], payload: { width: 64, height: 64 }, chunks: [],
      });
    }
    // Made in the window, so that it lists the Textures too.
    await createAsset("Sprite", "Dot");
    const tile = (name: string) => screen.findByTestId(`content-item-assets/${name}.texture.hasset`);
    const create = async (...names: string[]) => {
      const made = () => registry.list().filter((asset) => asset.header.type === "Material").length, before = made();
      for (const [index, name] of names.entries()) {
        fireEvent.pointerDown(await tile(name));
        fireEvent.click(await tile(name), index ? { ctrlKey: true } : {});
      }
      fireEvent.contextMenu(await tile(names[0]!));
      fireEvent.click(screen.getByRole("menuitem", { name: "Create Material" }));
      await waitFor(() => expect(made()).toBe(before + 1));
    };
    await create("Rock_albedo", "Rock_nor_dx");
    expect((await screen.findByTestId("content-browser-create-notice")).textContent).toMatch(/Rock has a DirectX normal map.*upside down.*turn on Flip Green Channel/);
    // No failure: the Material is there.
    expect(screen.queryByText("Asset Action Failed")).toBeNull();
    fireEvent.click(screen.getByTestId("content-browser-create-notice-dismiss"));
    await waitFor(() => expect(screen.queryByTestId("content-browser-create-notice")).toBeNull());
    await create("Slate_nor_gl");
    await waitFor(() => expect(docs.openDocument).toHaveBeenCalledWith(expect.objectContaining({ label: "Slate" })));
    expect(screen.queryByTestId("content-browser-create-notice")).toBeNull();
  });

  /** A press then a tap, as a pointer makes: a menu's hold on the next click ends with the press. */
  function tapTile(path: string, init: { ctrlKey?: boolean } = {}) {
    const tile = screen.getByTestId(`content-item-${path}`);
    fireEvent.pointerDown(tile, init);
    fireEvent.click(tile, init);
  }

  function chooseFromMenu(path: string, name: string) {
    fireEvent.contextMenu(screen.getByTestId(`content-item-${path}`));
    fireEvent.click(screen.getByRole("menuitem", { name }));
  }

  /** Opens the tile's menu, then its Convert to 2D submenu, and chooses `name` there. */
  function chooseFromConvertTo2D(path: string, name: string) {
    fireEvent.contextMenu(screen.getByTestId(`content-item-${path}`));
    expect(screen.queryByRole("menuitem", { name: "Create Sprite Animation" })).toBeNull();
    fireEvent.click(screen.getByTestId("context-menu-item-convert-to-2d"));
    fireEvent.click(within(screen.getByTestId("context-menu-sub-convert-to-2d")).getByRole("menuitem", { name }));
  }

  it("converts selected Textures to one Sprite Animation with a frame each, or a Sheet Sprite Animation each", async () => {
    const registry = await mountProject();
    for (const [name, width, height] of [["Run_10", 64, 32], ["Run_2", 20, 30]] as const) {
      await registry.createAsset("project", `${name}.texture.hasset`, {
        guid: `tex-${name}`, name, type: "Texture", version: 1, dependencies: [], payload: { width, height }, chunks: [],
      });
    }
    act(() => docs.noteAssetsCreated());
    tapTile("assets/Run_10.texture.hasset");
    tapTile("assets/Run_2.texture.hasset", { ctrlKey: true });
    chooseFromConvertTo2D("assets/Run_2.texture.hasset", "Create Animation");
    await waitFor(() => expect(registry.list().filter((asset) => asset.header.type === "SpriteAnimation")).toHaveLength(1));
    const animation = registry.list().find((asset) => asset.header.type === "SpriteAnimation")!;
    // One animation for the whole selection, its frames in name order.
    expect((animation.header.payload as { source: string; frames: Array<{ textureGuid: string }> })).toMatchObject({
      source: "frames", frames: [{ textureGuid: "tex-Run_2" }, { textureGuid: "tex-Run_10" }],
    });

    tapTile("assets/Run_10.texture.hasset");
    tapTile("assets/Run_2.texture.hasset", { ctrlKey: true });
    chooseFromConvertTo2D("assets/Run_2.texture.hasset", "Create Sheet Animations");
    await waitFor(() => expect(registry.list().filter((asset) => asset.header.type === "SpriteAnimation")).toHaveLength(3));
    const sheets = registry.list().filter((asset) => asset.header.type === "SpriteAnimation" && asset.header.guid !== animation.header.guid)
      .map((asset) => asset.header.payload as { source: string; sheet: { textureGuid: string; cellWidth: number; cellHeight: number }; frames: Array<{ cell?: number }> })
      .sort((a, b) => a.sheet.textureGuid.localeCompare(b.sheet.textureGuid));
    // Each is a whole animation, so it keeps its Texture's name, number and all.
    expect(registry.list().filter((asset) => sheets.some((sheet) => sheet === asset.header.payload)).map((asset) => asset.header.name).sort()).toEqual(["Run_10", "Run_2"]);
    // A 64 × 32 strip cuts two square cells; a 20 × 30 image that is no strip is one frame.
    expect(sheets.map((sheet) => [sheet.source, sheet.sheet.textureGuid, sheet.sheet.cellWidth, sheet.sheet.cellHeight, sheet.frames.map((frame) => frame.cell)]))
      .toEqual([["sheet", "tex-Run_10", 32, 32, [1, 2]], ["sheet", "tex-Run_2", 20, 30, [1]]]);
  });

  it("creates a Sprite per Texture, an Actor from a Sprite and a Child Class of that Actor", async () => {
    const registry = await mountProject();
    for (const name of ["Coin", "Gem"]) {
      await registry.createAsset("project", `${name}.texture.hasset`, {
        guid: `tex-${name}`, name, type: "Texture", version: 1, dependencies: [], payload: { width: 16, height: 16 }, chunks: [],
      });
    }
    act(() => docs.noteAssetsCreated());
    tapTile("assets/Coin.texture.hasset");
    tapTile("assets/Gem.texture.hasset", { ctrlKey: true });
    chooseFromConvertTo2D("assets/Gem.texture.hasset", "Create Sprites");
    await waitFor(() =>
      expect(registry.list().filter((asset) => asset.header.type === "Sprite").map((asset) => asset.header.name).sort()).toEqual(["Coin", "Gem"]),
    );
    // Several new assets open none of them.
    expect(docs.openDocument).not.toHaveBeenCalled();

    const coin = registry.list().find((asset) => asset.header.type === "Sprite" && asset.header.name === "Coin")!;
    expect(coin.header.dependencies).toEqual(["tex-Coin"]);
    tapTile(coin.path);
    chooseFromMenu(coin.path, "Create Actor");
    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "Class")).toBe(true));
    const actor = registry.list().find((asset) => asset.header.type === "Class")!;
    expect(actor.header).toMatchObject({ name: "Coin", parentClass: "Actor" });
    expect(actor.header.dependencies).toContain(coin.header.guid);
    expect((await registry.readAssetDocument(actor.header.guid)).payload.components).toEqual([
      expect.objectContaining({ classId: "SpriteComponent", properties: expect.objectContaining({ assetGuid: coin.header.guid }) }),
    ]);
    await waitFor(() => expect(docs.openDocument).toHaveBeenCalledWith(expect.objectContaining({ path: actor.path })));

    tapTile(actor.path);
    chooseFromMenu(actor.path, "Create Child Class");
    await waitFor(() => expect(registry.list().filter((asset) => asset.header.type === "Class")).toHaveLength(2));
    expect(registry.list().find((asset) => asset.header.name === "Coin_Child")?.header.parentClass).toBe("Coin");
  });

  it("creates a Tilemap from a Tileset, and a Data Definition, its Data Tree and a linked Save Game from a Structure", async () => {
    const registry = await mountProject();
    await createAsset("Tileset", "Ground");
    const ground = registry.list().find((asset) => asset.header.type === "Tileset")!;
    tapTile(ground.path);
    chooseFromMenu(ground.path, "Create Tilemap");
    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "Tilemap")).toBe(true));
    const map = registry.list().find((asset) => asset.header.type === "Tilemap")!;
    expect(map.header.name).toBe("Ground");
    expect((await registry.readAssetDocument(map.header.guid)).payload.tilesets).toEqual([
      expect.objectContaining({ guid: ground.header.guid, firstGid: 1 }),
    ]);

    await createAsset("Structure", "Weapon");
    const structure = registry.list().find((asset) => asset.header.type === "Structure")!;
    tapTile(structure.path);
    chooseFromMenu(structure.path, "Create Data Definition");
    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "DataDefinition")).toBe(true));
    const definition = registry.list().find((asset) => asset.header.type === "DataDefinition")!;
    expect(definition.header.name).toBe("Weapon");

    tapTile(definition.path);
    chooseFromMenu(definition.path, "Create Data Tree");
    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "DataTree")).toBe(true));
    const tree = registry.list().find((asset) => asset.header.type === "DataTree")!;
    expect((await registry.readAssetDocument(tree.header.guid)).payload).toMatchObject({ kind: "dataTree", defaultDefinitionGuid: definition.header.guid });

    tapTile(definition.path);
    chooseFromMenu(definition.path, "Create Linked Save Game");
    await waitFor(() => expect(registry.list().some((asset) => asset.header.type === "SaveGame")).toBe(true));
    const save = registry.list().find((asset) => asset.header.type === "SaveGame")!;
    expect(save.header.name).toBe("Weapon");
    expect(save.header.requiredDependencies).toContain(definition.header.guid);
    expect((await registry.readAssetDocument(save.header.guid)).payload).toMatchObject({ fields: [], dataDefinitionId: definition.header.guid });
  });

  it("names a folder from the tree's empty space inline and keeps the generated name on Escape", async () => {
    const registry = await mountProject();
    fireEvent.contextMenu(screen.getByTestId("content-browser-folder-tree"));
    fireEvent.click(screen.getByTestId("context-menu-item-new-folder"));
    const field = await screen.findByTestId("tree-rename-assets/NewFolder");
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("tree-rename-assets/NewFolder")).toBeNull());
    expect(screen.getByTestId("tree-row-assets/NewFolder")).toBeTruthy();

    fireEvent.contextMenu(screen.getByTestId("content-browser-folder-tree"));
    fireEvent.click(screen.getByTestId("context-menu-item-new-folder"));
    expect(await screen.findByTestId("tree-rename-assets/NewFolder_2")).toBeTruthy();
    expect(registry.folderTree("project").children.map((folder) => folder.path).sort()).toEqual(["assets/NewFolder", "assets/NewFolder_2"]);
    expect(screen.queryByTestId("content-browser-name-dialog")).toBeNull();
  });

  it("holds the on-screen keyboard from a touch tap on New Folder until the new rename field takes focus", async () => {
    // iOS raises the keyboard only for a focus inside the tap; the field mounts after the write.
    const proxy = () => document.querySelector("input[data-soft-keyboard-proxy]");
    const touchTap = (element: Element) => {
      dispatchPointerEvent(element, "pointerdown", { pointerType: "touch" });
      fireEvent.click(element);
    };
    const originalMatchMedia = window.matchMedia;
    await mountProject();
    window.matchMedia = ((query: string) => ({
      matches: query === "(any-pointer: coarse)",
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      fireEvent.click(screen.getByTestId("content-browser-new-asset"));
      touchTap(screen.getByTestId("search-item-folder"));
      // Focused synchronously inside the tap, before the folder is written.
      expect(proxy()).not.toBeNull();
      expect(document.activeElement).toBe(proxy());
      const field = await screen.findByTestId("content-folder-rename-assets/NewFolder") as HTMLInputElement;
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([0, "NewFolder".length]);
      expect(proxy()).toBeNull();
      fireEvent.keyDown(field, { key: "Escape" });
      await waitFor(() => expect(screen.queryByTestId("content-folder-rename-assets/NewFolder")).toBeNull());

      fireEvent.contextMenu(screen.getByTestId("content-browser-folder-tree"));
      touchTap(screen.getByTestId("context-menu-item-new-folder"));
      expect(document.activeElement).toBe(proxy());
      const treeField = await screen.findByTestId("tree-rename-assets/NewFolder_2");
      expect(document.activeElement).toBe(treeField);
      expect(proxy()).toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});
