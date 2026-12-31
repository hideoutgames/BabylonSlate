import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { AssetRegistry, projectContentRoot } from "@haptic/assets";
import { createActor, createDefaultScene, identitySerializedTransform } from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { DocumentWorkspace } from "./document-workspace";
import type { OpenDocument } from "../services/document-service";

const state = vi.hoisted(() => ({
  registry: null as AssetRegistry | null,
  mountedIds: new Set<string>(),
  tabs: [] as string[],
  documents: null as OpenDocument[] | null,
  simulationDocumentId: null as string | null,
  passthrough: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  tabOrder: state.tabs,
  activeDocumentId: state.tabs[0],
  openDocuments: state.documents ?? state.tabs.map((id) => ({
    id,
    ref: { kind: "graph", path: `assets/${id}.class.hasset` },
    content: { nodes: [], edges: [] },
    layout: null,
  })),
  projectDocument: { metadata: { name: "Test" }, settings: { editorUtilityObjects: [] } },
  assetRegistry: state.registry,
  registryEpoch: state.registry?.generation ?? 0,
  sourceControl: { enabled: false, lockPrompt: [], isDocumentReadOnly: () => false },
  captureLayoutForId: () => {},
  unregisterDockviewApi: () => {},
})));
vi.mock("../lib/document-working-set", () => ({
  useDocumentWorkingSet: () => state.mountedIds,
}));
// Isolate workspace routing from engine sessions and DockView mounting.
vi.mock("../context/audio-reverb-bake-context", () => ({
  AudioReverbBakeProvider: state.passthrough,
}));
vi.mock("../context/document-workspace-context", () => ({
  // Marks which document a dock belongs to, so a window can tell when its document is behind another.
  DocumentWorkspaceProvider: ({ documentId, children }: { documentId: string; children: ReactNode }) => (
    <div data-workspace-document={documentId}>{children}</div>
  ),
}));
vi.mock("../context/data-definition-editing-context", () => ({
  DataDefinitionEditingProvider: state.passthrough,
}));
vi.mock("../context/data-asset-editing-context", () => ({
  DataAssetEditingProvider: state.passthrough,
}));
vi.mock("../context/scene-tools-context", () => ({
  SceneToolsProvider: state.passthrough,
}));
vi.mock("../context/nav-bake-context", () => ({
  NavBakeProvider: state.passthrough,
}));
vi.mock("../context/prefab-editing-context", () => ({
  PrefabEditingProvider: state.passthrough,
  usePrefabEditing: () => ({ setSelectedId: () => {} }),
}));
vi.mock("../context/graph-editing-context", () => ({
  GraphEditingProvider: state.passthrough,
  useGraphEditing: () => ({ setSelectedMemberId: () => {} }),
  useGraphSelection: () => ({ selectedNodeIds: [], selectedMemberId: null }),
}));
vi.mock("../context/project-search-context", () => ({
  useProjectSearch: () => ({ pendingTarget: null, clearPendingTarget: () => {} }),
}));
vi.mock("../context/scene-editing-context", () => ({
  SceneEditingProvider: (props: {
    documentId: string;
    initialViewportMode: string;
    initialViewportShadingMode: string;
    children: ReactNode;
  }) => (
    <div
      data-testid={props.documentId}
      data-mode={props.initialViewportMode}
      data-shading={props.initialViewportShadingMode}
    >
      {props.children}
    </div>
  ),
  useOptionalSceneEditing: () => null,
}));
vi.mock("../shell/dockview-shell", () => ({
  DockviewShell: ({ actorPrefab, documentKind }: { actorPrefab?: boolean; documentKind: string }) => (
    <div data-testid="prefab-docks" data-prefab={String(actorPrefab)} data-kind={documentKind} />
  ),
}));
vi.mock("../context/play-context", () => ({ useOptionalPlay: () => ({ simulationDocumentId: state.simulationDocumentId }) }));
vi.mock("./tab-registry-state", () => ({
  TabRegistryState: ({ live, children }: { live: boolean; children: ReactNode }) => <div data-live={String(live)}>{children}</div>,
}));
vi.mock("./text-editor-workspace", () => ({ TextEditorWorkspace: () => null }));
vi.mock("./document-lock-banner", () => ({ DocumentLockBanner: () => null }));
vi.mock("./code-asset-editor", () => ({
  CodeAssetEditor: ({ active }: { active: boolean }) => <div data-testid="code-editor-stub" data-active={String(active)} />,
}));

/** Resave a Class with another parent, as a save or external change reindexes it. */
async function reparent(registry: AssetRegistry, name: string, parentClass: string) {
  await registry.deleteAsset(name);
  await registry.createAsset("project", `${name}.class.hasset`, {
    guid: name,
    name,
    parentClass,
    type: "Class",
    version: 1,
    dependencies: [],
    payload: {},
    chunks: [],
  });
}

async function createRegistry() {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("test.hproject");
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  for (const [name, parentClass] of [
    ["base", "Actor"],
    ["first", "base"],
    ["second", "base"],
  ]) {
    await registry.createAsset("project", `${name}.class.hasset`, {
      guid: name,
      name,
      parentClass,
      type: "Class",
      version: 1,
      dependencies: [],
      payload: {},
      chunks: [],
    });
  }
  state.registry = registry;
  state.tabs = [
    "first",
    "second",
    ...Array.from({ length: 20 }, (_, i) => `cold-${i}`),
  ];
  return registry;
}

afterEach(() => {
  cleanup();
  state.mountedIds = new Set();
  state.documents = null;
  vi.restoreAllMocks();
});

describe("Source Control tab", () => {
  it("mounts the Source Control dock, which has no content to load", () => {
    state.tabs = ["source-control"];
    state.mountedIds = new Set(state.tabs);
    state.documents = [{ id: "source-control", ref: { kind: "source-control", path: "", label: "Source Control" }, content: null, layout: null, dirty: false }];
    render(<DocumentWorkspace />);
    const workspace = screen.getByTestId("document-workspace-source-control");
    expect(workspace.querySelector("[data-testid='prefab-docks']")?.getAttribute("data-kind")).toBe("source-control");
    // Its windows know the tab's document, so the Items and Diff windows count as hidden behind another tab.
    expect(workspace.querySelector("[data-workspace-document='source-control'] [data-testid='prefab-docks']")).toBeTruthy();
  });
});

describe("Code tab", () => {
  it("is its code editor, with no DockView windows", async () => {
    state.tabs = ["door"];
    state.mountedIds = new Set(state.tabs);
    state.documents = [{ id: "door", ref: { kind: "code", path: "assets/Door.code.hasset", label: "Door" }, content: { source: "" }, layout: null, dirty: false }];
    render(<DocumentWorkspace />);
    const workspace = screen.getByTestId("document-workspace-code");
    expect((await screen.findByTestId("code-editor-stub")).getAttribute("data-active")).toBe("true");
    expect(workspace.querySelector("[data-testid='prefab-docks']")).toBeNull();
  });
});

describe("tabs behind another", () => {
  it("follow no saves, except a running Simulation's, the pinned tabs and a text tab", () => {
    state.tabs = ["front", "behind", "simulated", "source-control", "text-editor:note"];
    state.mountedIds = new Set(state.tabs);
    state.simulationDocumentId = "simulated";
    const kinds: Record<string, string> = { "source-control": "source-control", "text-editor:note": "text-editor" };
    state.documents = state.tabs.map((id) => ({ id, ref: { kind: kinds[id] ?? "graph", path: `assets/${id}.class.hasset`, label: id }, content: { nodes: [], edges: [] }, layout: null, dirty: false }) as OpenDocument);
    try {
      const { container } = render(<DocumentWorkspace />);
      expect([...container.querySelectorAll("[data-live]")].map((tab) => tab.getAttribute("data-live"))).toEqual(["true", "false", "true", "true", "true"]);
    } finally { state.simulationDocumentId = null; }
  });

  it.each([true, false])("a Scene follows them there while its NavMesh bakes at every save (Auto Bake on Save: %s)", (autoBakeOnSave) => {
    state.tabs = ["front", "level"];
    state.mountedIds = new Set(state.tabs);
    const navMesh = createActor("nav", "NavMesh", {
      components: [{ id: "navmesh", classId: "NavMeshComponent", properties: { autoBakeOnSave }, transform: identitySerializedTransform() }],
    });
    state.documents = [
      { id: "front", ref: { kind: "graph", path: "assets/front.class.hasset", label: "front" }, content: { nodes: [], edges: [] }, layout: null, dirty: false },
      { id: "level", ref: { kind: "scene", path: "assets/level.scene.hasset", label: "level" }, content: { ...createDefaultScene(), actors: [navMesh] }, layout: null, dirty: false },
    ];
    const { container } = render(<DocumentWorkspace />);
    expect([...container.querySelectorAll("[data-live]")].map((tab) => tab.getAttribute("data-live"))).toEqual(["true", String(autoBakeOnSave)]);
  });
});

describe("workspace registry traversal", () => {
  it("does not mount standalone workspaces for background utility trees until they are revealed", () => {
    state.tabs = ["definition", "sheet"];
    state.mountedIds = new Set(state.tabs);
    const sheet: OpenDocument = {
      id: "sheet", ref: { kind: "data-tree", path: "assets/Weapons.datatree.hasset", label: "Weapons" },
      content: { kind: "dataTree", defaultDefinitionGuid: null, entries: [] }, layout: null, dirty: true, background: true,
    };
    state.documents = [
      { id: "definition", ref: { kind: "data-definition", path: "assets/Stats.datadefinition.hasset", label: "Stats" }, content: { kind: "dataDefinition", fields: [] }, layout: null, dirty: false },
      sheet,
    ];
    const view = render(<DocumentWorkspace />);
    expect(screen.getByTestId("document-workspace-data-definition")).toBeTruthy();
    expect(screen.queryByTestId("document-workspace-data-tree")).toBeNull();
    sheet.background = false;
    view.rerender(<DocumentWorkspace />);
    expect(screen.getByTestId("document-workspace-data-tree")).toBeTruthy();
  });

  it("does no registry reads for unmounted graph workspaces", async () => {
    const registry = await createRegistry();
    const list = vi.spyOn(registry, "list");
    const lookup = vi.spyOn(registry, "getByPath");
    render(<DocumentWorkspace />);
    expect(list).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(screen.queryByTestId("document-workspace-graph")).toBeNull();
  });

  it("bounds full scans per render regardless of open or mounted tab count", async () => {
    const registry = await createRegistry();
    state.mountedIds = new Set(["first"]);
    const list = vi.spyOn(registry, "list");
    const { rerender } = render(<DocumentWorkspace />);
    expect(list.mock.calls.length).toBeLessThanOrEqual(1);
    expect(screen.getAllByTestId("document-workspace-graph")).toHaveLength(1);

    list.mockClear();
    state.mountedIds.add("second");
    rerender(<DocumentWorkspace />);
    expect(list.mock.calls.length).toBeLessThanOrEqual(1);
    expect(screen.getAllByTestId("document-workspace-graph")).toHaveLength(2);
    expect(
      screen
        .getAllByTestId("prefab-docks")
        .map((node) => node.getAttribute("data-prefab")),
    ).toEqual(["true", "true"]);
  });

  it("refreshes inherited workspace modes when the same registry changes", async () => {
    const registry = await createRegistry();
    state.mountedIds = new Set(["first"]);
    const { rerender } = render(<DocumentWorkspace />);
    expect(screen.getByTestId("first").getAttribute("data-mode")).toBe("3d");
    expect(screen.getByTestId("prefab-docks").getAttribute("data-prefab")).toBe(
      "true",
    );

    await reparent(registry, "base", "SceneLayerActor");
    rerender(<DocumentWorkspace />);
    expect(screen.getByTestId("first").getAttribute("data-mode")).toBe("2d");
    expect(screen.getByTestId("first").getAttribute("data-shading")).toBe(
      "unlit",
    );

    await reparent(registry, "base", "Object");
    rerender(<DocumentWorkspace />);
    expect(screen.getByTestId("first").getAttribute("data-mode")).toBe("3d");
    expect(screen.getByTestId("prefab-docks").getAttribute("data-prefab")).toBe(
      "false",
    );
  });
});
