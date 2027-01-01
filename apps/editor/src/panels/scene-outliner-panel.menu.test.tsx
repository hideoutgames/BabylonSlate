import { useMemo } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { SerializedScene } from "@haptic/core";
import { createActor, createDefaultScene, createDefaultSceneLayer, createMeshComponent, sceneLayerToEditorScene } from "@haptic/core";
import { SceneOutlinerPanel } from "./scene-outliner-panel";
import { SceneEditingProvider } from "../context/scene-editing-context";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { KeybindProvider } from "../context/keybind-context";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

if (
  typeof window !== "undefined" &&
  typeof window.PointerEvent === "undefined"
) {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const applySceneChange = vi.hoisted(() =>
  vi.fn<(id: string, scene: SerializedScene) => Promise<boolean>>(
    async () => true,
  ),
);
const openDocument = vi.hoisted(() => vi.fn());
const frameActor = vi.hoisted(() => vi.fn());
const harness = vi.hoisted(() => ({
  documentKind: "scene" as "scene" | "scene-layer",
  documentPath: "assets/Main.scene.hasset",
  phone: false,
  assetListReads: 0,
  keybindReads: 0,
  registryEpoch: 0,
  loadGraphDocument: (() => Promise.resolve(null)) as (path: string) => Promise<unknown>,
  scene: null as SerializedScene | null,
  assets: [] as Array<{
    path: string;
    header: { type: string; name: string; guid?: string };
  }>,
}));

const assetRegistry = vi.hoisted(() => ({
  list: () => {
    harness.assetListReads++;
    return harness.assets;
  },
}));

vi.mock("../shell/use-platform-layout", () => ({
  usePhoneLayout: () => harness.phone,
  usePhoneTouchSizing: () => harness.phone,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({
    documentId: `${harness.documentKind}:${harness.documentPath}`,
  }),
}));

// Counts chord lookups: building a row menu reads one per shortcut it shows.
vi.mock("../context/keybind-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/keybind-context")>();
  return {
    ...actual,
    useKeybindings: () => {
      const bindings = actual.useKeybindings();
      return useMemo(
        () =>
          ({
            get: (commandId: Parameters<typeof bindings.get>[0]) => {
              harness.keybindReads++;
              return bindings.get(commandId);
            },
          }) as typeof bindings,
        [bindings],
      );
    },
  };
});

vi.mock("../context/scene-editing-context", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../context/scene-editing-context")>();
  return {
    ...actual,
    useSceneEditing: () => ({ ...actual.useSceneEditing(), frameActor }),
  };
});

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: `${harness.documentKind}:${harness.documentPath}`,
      ref: {
        kind: harness.documentKind,
        path: harness.documentPath,
        label: "Main",
      },
      content: harness.scene,
      layout: null,
      dirty: false,
    },
  ],
  applySceneChange,
  assetRegistry,
  registryEpoch: harness.registryEpoch,
  loadGraphDocument: (path: string) => harness.loadGraphDocument(path),
  openDocument,
})));

afterEach(() => {
  cleanup();
  applySceneChange.mockClear();
  openDocument.mockClear();
  frameActor.mockClear();
  harness.assets = [];
  harness.documentKind = "scene";
  harness.documentPath = "assets/Main.scene.hasset";
  harness.phone = false;
  harness.assetListReads = 0;
  harness.keybindReads = 0;
  harness.registryEpoch = 0;
  harness.loadGraphDocument = () => Promise.resolve(null);
});

describe("SceneOutlinerPanel menus", () => {
  it("pastes a copied actor into an empty scene after switching documents", async () => {
    harness.scene = { ...createDefaultScene(), actors: [createActor("actor-1", "Copied Cube")] };
    const panel = () => <KeybindProvider><EditorSessionStateProvider><SceneEditingProvider>
      <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
    </SceneEditingProvider></EditorSessionStateProvider></KeybindProvider>;
    const view = render(panel());
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(applySceneChange).not.toHaveBeenCalled();
    harness.documentPath = "assets/Empty.scene.hasset";
    harness.scene = { ...createDefaultScene(), actors: [] };
    view.rerender(panel());
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "v", code: "KeyV", ctrlKey: true });
    await waitFor(() => expect(applySceneChange).toHaveBeenCalledOnce());
    const [documentId, pasted] = applySceneChange.mock.calls[0]!;
    expect(documentId).toBe("scene:assets/Empty.scene.hasset");
    expect(pasted.actors).toEqual([expect.objectContaining({ name: "Copied Cube" })]);
  });

  it("selects every listed actor with Select All, and leaves the shortcut to a search field being typed in", async () => {
    harness.scene = { ...createDefaultScene(), actors: ["Crate", "Barrel", "Crate Lid"].map((name, index) => createActor(`actor-${index}`, name)) };
    render(<KeybindProvider><EditorSessionStateProvider><SceneEditingProvider>
      <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
    </SceneEditingProvider></EditorSessionStateProvider></KeybindProvider>);
    const selected = () => screen.getAllByRole("treeitem").filter((row) => row.getAttribute("aria-selected") === "true").length;
    const selectAll = (target: HTMLElement) => {
      target.focus();
      fireEvent.keyDown(target, { key: "a", code: "KeyA", ctrlKey: true });
    };
    const search = screen.getByTestId("outliner-search");
    selectAll(search);
    expect(selected()).toBe(0);
    selectAll(screen.getByRole("tree"));
    expect(selected()).toBe(3);
    fireEvent.change(search, { target: { value: "crate" } });
    await waitFor(() => expect(screen.getAllByRole("treeitem")).toHaveLength(2));
    selectAll(screen.getByRole("tree"));
    fireEvent.change(search, { target: { value: "" } });
    await waitFor(() => expect(screen.getAllByRole("treeitem")).toHaveLength(3));
    expect(selected()).toBe(2);
  });

  it("pastes into a 2D Scene at the source's Z-Order, and duplicates above the highest drawn actor while stacking", async () => {
    const scene = createDefaultScene("2d");
    scene.actors = [{
      ...createActor("actor-1", "Crate"),
      transform: { position: [2, 3, -5], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      components: [{ id: "crate-sprite", classId: "SpriteComponent", properties: {} }],
    }];
    harness.scene = scene;
    render(<KeybindProvider><EditorSessionStateProvider><SceneEditingProvider>
      <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
    </SceneEditingProvider></EditorSessionStateProvider></KeybindProvider>);
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "v", code: "KeyV", ctrlKey: true });
    await waitFor(() => expect(applySceneChange).toHaveBeenCalledOnce());
    const pasted = applySceneChange.mock.calls[0]![1];
    expect(pasted.actors.at(-1)?.transform.position).toEqual([2, 3, -5]);

    receiveActiveAppSettingsUpdate({ viewportStackNewActors2D: "scenes" });
    onTestFinished(() => receiveActiveAppSettingsUpdate({ viewportStackNewActors2D: "disabled" }));
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByTestId("outliner-duplicate-actor-1"));
    const duplicated = applySceneChange.mock.calls.at(-1)?.[1] as SerializedScene;
    // The Crate draws at Z-Order 5; its duplicate goes to 6, nearer the camera on -Z.
    expect(duplicated.actors.map((actor) => [actor.name, actor.transform.position])).toEqual([
      ["Crate", [2, 3, -5]],
      ["Crate Copy", [2, 3, -6]],
    ]);
  });

  it("bounds actor and asset reads when selection rebuilds many row menus", async () => {
    let actorIdReads = 0;
    const scene = createDefaultScene();
    scene.actors = Array.from({ length: 100 }, (_, index) => ({
      ...createActor(`actor-${index}`, `Actor ${index}`),
      get id() {
        actorIdReads++;
        return `actor-${index}`;
      },
    }));
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    actorIdReads = 0;
    harness.assetListReads = 0;

    fireEvent.click(screen.getByTestId("outliner-menu-actor-0"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(screen.getByTestId("outliner-menu-actor-0"));

    expect(screen.getByRole("menuitem", { name: "Deselect" })).toBeTruthy();
    expect(actorIdReads).toBeLessThanOrEqual(10 * scene.actors.length);
    expect(harness.assetListReads).toBeLessThanOrEqual(4);
  }, 30_000);
  it("builds menu items only for the row menu that opens, not for every row on selection", async () => {
    const scene = createDefaultScene();
    scene.actors = Array.from({ length: 100 }, (_, index) =>
      createActor(`actor-${index}`, `Actor ${index}`),
    );
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    harness.keybindReads = 0;

    fireEvent.click(screen.getByTestId("outliner-menu-actor-3"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    expect(
      screen.getByTestId("tree-row-actor:actor-3").getAttribute("aria-selected"),
    ).toBe("true");
    // One menu shows a handful of chords; a menu per row would read hundreds.
    expect(harness.keybindReads).toBeLessThanOrEqual(40);
  });
  it.each([
    ["Duplicate", "outliner-duplicate-actor-1", ["Cube", "Cube Copy"]],
    ["Delete", "outliner-delete-actor-1", []],
  ])("applies %s from an open row menu to the Scene as it is after an edit that landed while the menu was open", (_name, itemTestId, actorNames) => {
    const scene = createDefaultScene();
    scene.actors = [createActor("actor-1", "Cube")];
    harness.scene = scene;
    const panel = () => (
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>
    );
    const view = render(panel());
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    expect(screen.getByTestId(itemTestId)).toBeTruthy();

    // An edit made elsewhere (a gizmo drag, an Undo) lands while the menu is open.
    harness.scene = { ...scene, name: "Edited While Open" };
    view.rerender(panel());
    fireEvent.click(screen.getByTestId(itemTestId));

    const written = applySceneChange.mock.calls.at(-1)?.[1] as SerializedScene;
    expect(written.name).toBe("Edited While Open");
    expect(written.actors.map((actor) => actor.name)).toEqual(actorNames);
  });
  it("places a Class into the Scene as it is when the Class finishes loading", async () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("actor-1", "Cube")];
    harness.scene = scene;
    harness.assets = [
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", guid: "hero-class" } },
    ];
    let finishLoad!: (graph: unknown) => void;
    const loading = new Promise<unknown>((resolve) => { finishLoad = resolve; });
    harness.loadGraphDocument = () => loading;
    const panel = () => (
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>
    );
    const view = render(panel());
    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    fireEvent.click(screen.getByTestId("place-actors-item-asset-hero-class"));

    // An edit made elsewhere lands while the Class graph loads.
    harness.scene = { ...scene, name: "Edited While Loading" };
    view.rerender(panel());
    await act(async () => { finishLoad(null); await loading; });

    await waitFor(() => expect(applySceneChange).toHaveBeenCalled());
    const written = applySceneChange.mock.calls.at(-1)?.[1] as SerializedScene;
    expect(written.name).toBe("Edited While Loading");
    expect(written.actors).toHaveLength(2);
  });
  it("lists assets added to the registry while Place Actors was closed when it reopens", async () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("actor-1", "Cube")];
    harness.scene = scene;
    harness.assets = [
      { path: "assets/Hero.sprite.hasset", header: { type: "Sprite", name: "Hero", guid: "hero-sprite" } },
    ];
    const panel = () => (
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>
    );
    const view = render(panel());

    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    expect(screen.getByTestId("place-actors-item-asset-hero-sprite")).toBeTruthy();
    expect(screen.queryByTestId("place-actors-item-asset-villain-sprite")).toBeNull();
    // Placing closes the dialog.
    fireEvent.click(screen.getByTestId("place-actors-item-asset-hero-sprite"));
    await waitFor(() => expect(screen.queryByTestId("place-actors-catalog")).toBeNull());

    harness.assets = [
      ...harness.assets,
      { path: "assets/Villain.sprite.hasset", header: { type: "Sprite", name: "Villain", guid: "villain-sprite" } },
    ];
    harness.registryEpoch += 1;
    view.rerender(panel());
    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    fireEvent.click(screen.getByTestId("place-actors-page-project"));
    expect(screen.getByTestId("place-actors-item-asset-hero-sprite")).toBeTruthy();
    expect(screen.getByTestId("place-actors-item-asset-villain-sprite")).toBeTruthy();
  });
  it("places into the selected 2D container in one change and reveals the new child under its collapsed parent", async () => {
    harness.documentKind = "scene-layer";
    harness.documentPath = "assets/Hud.scenelayer.hasset";
    const scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    scene.actors = [
      createActor("box", "Menu", {
        classId: "SceneLayerActor",
        components: [{ id: "box-c", classId: "2DVerticalBoxComponent", properties: {}, parentId: null }],
      }),
      createActor("title", "Title", {
        classId: "SceneLayerActor",
        parentId: "box",
        components: [{ id: "title-c", classId: "2DTextComponent", properties: {}, parentId: null }],
      }),
    ];
    harness.scene = scene;
    const panel = () => (
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>
    );
    const view = render(panel());
    fireEvent.click(screen.getByTestId("outliner-menu-box"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const tree = screen.getByRole("tree");
    tree.focus();
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(screen.getAllByRole("treeitem")).toHaveLength(1);

    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    expect(screen.getByRole("dialog", { name: "Place in Menu" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("place-actors-item-2d-text"));
    await waitFor(() => expect(applySceneChange).toHaveBeenCalledTimes(1));
    const written = applySceneChange.mock.calls[0]![1];
    const placed = written.actors.at(-1)!;
    expect(placed.parentId).toBe("box");
    expect(placed.transform.position.slice(0, 2)).toEqual([0, 0]);

    harness.scene = written;
    view.rerender(panel());
    await waitFor(() => expect(screen.getAllByRole("treeitem")).toHaveLength(3));
  });

  it("places a new 2D Text into the selected 2D Button as its label", async () => {
    harness.documentKind = "scene-layer";
    harness.documentPath = "assets/Hud.scenelayer.hasset";
    const scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    scene.actors = [
      createActor("play", "Play Button", {
        classId: "SceneLayerActor",
        components: [{ id: "play-c", classId: "2DButtonComponent", properties: {}, parentId: null }],
      }),
    ];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-play"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    expect(screen.getByRole("dialog", { name: "Place in Play Button" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("place-actors-item-2d-text"));
    await waitFor(() => expect(applySceneChange).toHaveBeenCalledTimes(1));
    const placed = applySceneChange.mock.calls[0]![1].actors.at(-1)!;
    expect(placed.parentId).toBe("play");
    expect(placed.components.map((component) => component.classId)).toEqual(["2DTextComponent"]);
    expect(placed.layoutSlot).toBeUndefined();
  });

  it("places a new 2D Text into a selected image button, a 2D Texture with a 2D Button, as its label", async () => {
    harness.documentKind = "scene-layer";
    harness.documentPath = "assets/Hud.scenelayer.hasset";
    const scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    scene.actors = [
      createActor("shop", "Shop Button", {
        classId: "SceneLayerActor",
        components: [
          { id: "shop-texture", classId: "2DTextureComponent", properties: {}, parentId: null },
          { id: "shop-button", classId: "2DButtonComponent", properties: {}, parentId: null },
        ],
      }),
    ];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-shop"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    expect(screen.getByRole("dialog", { name: "Place in Shop Button" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("place-actors-item-2d-text"));
    await waitFor(() => expect(applySceneChange).toHaveBeenCalledTimes(1));
    const placed = applySceneChange.mock.calls[0]![1].actors.at(-1)!;
    expect(placed.parentId).toBe("shop");
    expect(placed.layoutSlot).toBeUndefined();
  });

  describe("Wrap With and Replace With in a Scene Layer", () => {
    const useLayer = (boxExtra: Record<string, unknown> = {}) => {
      harness.documentKind = "scene-layer";
      harness.documentPath = "assets/Hud.scenelayer.hasset";
      const scene = sceneLayerToEditorScene(createDefaultSceneLayer());
      scene.actors = [
        createActor("menu", "Menu", { classId: "SceneLayerActor", components: [{ id: "menu-c", classId: "2DVerticalBoxComponent", properties: {}, parentId: null, ...boxExtra }] }),
        createActor("title", "Title", { classId: "SceneLayerActor", parentId: "menu", components: [{ id: "title-c", classId: "2DTextComponent", properties: {}, parentId: null }] }),
        createActor("body", "Body", { classId: "SceneLayerActor", parentId: "menu", components: [{ id: "body-c", classId: "2DTextComponent", properties: {}, parentId: null }] }),
        createActor("free", "Free", { classId: "SceneLayerActor", components: [{ id: "free-c", classId: "2DTextComponent", properties: {}, parentId: null }] }),
      ];
      harness.scene = scene;
      return scene;
    };
    const panel = () => <SceneEditingProvider><SceneOutlinerPanel {...({} as IDockviewPanelProps)} /></SceneEditingProvider>;
    const selectRows = async (ids: string[]) => {
      for (const id of ids) {
        fireEvent.click(screen.getByTestId(`outliner-menu-${id}`));
        fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
        await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      }
    };

    it("wraps the selected siblings in a new container in one change and selects it", async () => {
      useLayer();
      const view = render(panel());
      await selectRows(["title", "body"]);
      fireEvent.click(screen.getByTestId("outliner-menu-body"));
      fireEvent.click(await screen.findByTestId("outliner-body-wrap-with"));
      fireEvent.click(await screen.findByTestId("outliner-body-wrap-2DHorizontalBoxComponent"));
      expect(applySceneChange).toHaveBeenCalledOnce();
      const written = applySceneChange.mock.calls[0]![1];
      const containerId = written.actors[1]!.id;
      expect(written.actors.map((actor) => [actor.id, actor.parentId])).toEqual([
        ["menu", null], [containerId, "menu"], ["title", containerId], ["body", containerId], ["free", null],
      ]);
      harness.scene = written;
      view.rerender(panel());
      await waitFor(() => expect(screen.getByTestId(`tree-row-actor:${containerId}`).getAttribute("aria-selected")).toBe("true"));
    });

    it("says why actors under different parents cannot be wrapped", async () => {
      useLayer();
      render(panel());
      await selectRows(["title", "free"]);
      fireEvent.click(screen.getByTestId("outliner-menu-free"));
      fireEvent.click(await screen.findByTestId("outliner-free-wrap-with"));
      expect((await screen.findByTestId("outliner-free-wrap-reason")).textContent).toBe("Select Actors That Share One Parent");
      expect(screen.getByTestId("outliner-free-wrap-2DOverlayBoxComponent").getAttribute("aria-disabled")).toBe("true");
    });

    it("replaces a container holding children in place, and refuses one that comes from its Class", async () => {
      useLayer();
      const view = render(panel());
      fireEvent.click(screen.getByTestId("outliner-menu-menu"));
      fireEvent.click(await screen.findByTestId("outliner-menu-replace-with"));
      expect(screen.queryByTestId("outliner-menu-replace-2DVerticalBoxComponent")).toBeNull();
      fireEvent.click(await screen.findByTestId("outliner-menu-replace-2DHorizontalBoxComponent"));
      expect(applySceneChange).toHaveBeenCalledOnce();
      expect(applySceneChange.mock.calls[0]![1].actors[0]!.components[0]).toEqual(expect.objectContaining({ id: "menu-c", classId: "2DHorizontalBoxComponent" }));
      view.unmount();

      useLayer({ sourceId: "class-frame" });
      render(panel());
      fireEvent.click(screen.getByTestId("outliner-menu-menu"));
      fireEvent.click(await screen.findByTestId("outliner-menu-replace-with"));
      expect((await screen.findByTestId("outliner-menu-replace-reason")).textContent).toBe("Its Container Comes From Its Class");
    });

    it("offers no Replace With on an actor holding nothing, and neither action in a Scene", async () => {
      useLayer();
      const view = render(panel());
      fireEvent.click(screen.getByTestId("outliner-menu-title"));
      await screen.findByRole("menuitem", { name: "Rename" });
      expect(screen.getByTestId("outliner-title-wrap-with")).toBeTruthy();
      expect(screen.queryByTestId("outliner-title-replace-with")).toBeNull();
      view.unmount();
      harness.documentKind = "scene";
      harness.scene = { ...createDefaultScene(), actors: [createActor("cube", "Cube")] };
      render(panel());
      fireEvent.click(screen.getByTestId("outliner-menu-cube"));
      await screen.findByRole("menuitem", { name: "Rename" });
      expect(screen.queryByTestId("outliner-cube-wrap-with")).toBeNull();
    });
  });

  it("moves focus into the outliner while the Place Actors dialog is still closing, and leaves it there", async () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("actor-1", "Cube")];
    harness.scene = scene;
    // A pending animation keeps the closing dialog mounted, as its real exit does.
    let finish = () => {};
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    Object.defineProperty(Element.prototype, "getAnimations", {
      configurable: true,
      value: () => [{ finished }],
    });
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "getAnimations");
    });
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );

    // As a press focuses it.
    screen.getByTestId("outliner-add-actor").focus();
    fireEvent.click(screen.getByTestId("outliner-add-actor"));
    fireEvent.click(await screen.findByTestId("place-actors-item-shape-box"));

    await waitFor(() => expect(document.querySelector('[data-slot="dialog-content"][data-closed]')).not.toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("tree"));
    finish();
    await waitFor(() => expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("tree"));
  });
  it("toggles an actor from the menu without replacing other selected actors", async () => {
    const scene = createDefaultScene();
    scene.actors = [
      createActor("actor-1", "Cube"),
      createActor("actor-2", "Sphere"),
    ];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(screen.getByTestId("outliner-menu-actor-2"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(
      screen
        .getAllByRole("treeitem")
        .map((row) => row.getAttribute("aria-selected")),
    ).toEqual(["true", "true"]);
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Deselect" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(
      screen
        .getAllByRole("treeitem")
        .map((row) => row.getAttribute("aria-selected")),
    ).toEqual(["false", "true"]);
    fireEvent.click(screen.getByTestId("outliner-menu-actor-2"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Deselect" }));
    expect(
      screen
        .getAllByRole("treeitem")
        .map((row) => row.getAttribute("aria-selected")),
    ).toEqual(["false", "false"]);
    expect(applySceneChange).not.toHaveBeenCalled();
  });
  it("frames the actor from its row menu and exposes visibility state", () => {
    harness.scene = createDefaultScene();
    harness.scene.actors = [createActor("actor-1", "Cube", { visible: false })];
    render(<SceneEditingProvider><SceneOutlinerPanel {...({} as IDockviewPanelProps)} /></SceneEditingProvider>);
    expect(
      screen
        .getByTestId("outliner-visibility-actor-1")
        .getAttribute("aria-pressed"),
    ).toBe("false");
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Frame Selection" }));
    expect(frameActor).toHaveBeenCalledWith("actor-1");
  });

  it("frames every selected actor from a selected row's menu", () => {
    harness.scene = createDefaultScene();
    harness.scene.actors = ["actor-1", "actor-2", "actor-3"].map((id) => createActor(id, id));
    render(<SceneEditingProvider><SceneOutlinerPanel {...({} as IDockviewPanelProps)} /></SceneEditingProvider>);
    for (const id of ["actor-1", "actor-2"]) {
      fireEvent.click(screen.getByTestId(`outliner-menu-${id}`));
      fireEvent.click(screen.getByTestId(`outliner-select-${id}`));
    }
    fireEvent.click(screen.getByTestId("outliner-menu-actor-2"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Frame Selection" }));
    expect(frameActor).toHaveBeenCalledWith("actor-1", "actor-2");
  });

  it("switches a Scene Layer actor's eye between Visible and Collapsed, and shows a Hidden one hidden", () => {
    harness.scene = { ...createDefaultScene("2d"), overlayEditor: true };
    harness.scene.actors = [createActor("card", "Card"), { ...createActor("ghost", "Ghost"), visibility: "hidden" }];
    render(<SceneEditingProvider><SceneOutlinerPanel {...({} as IDockviewPanelProps)} /></SceneEditingProvider>);
    expect(screen.getByTestId("outliner-visibility-card").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("outliner-visibility-ghost").getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByTestId("outliner-visibility-card"));
    const written = applySceneChange.mock.calls.at(-1)![1].actors;
    expect(written[0]).toMatchObject({ visible: true, visibility: "collapsed" });
    // A Hidden one is shown again as Visible.
    fireEvent.click(screen.getByTestId("outliner-visibility-ghost"));
    expect(applySceneChange.mock.calls.at(-1)![1].actors[1]).not.toHaveProperty("visibility");
  });

  it("renames an actor inline from its row menu and from the Rename shortcut, editing only its bare name", async () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("wall", "Wall", { components: [createMeshComponent("wall-mesh", "box")] })];
    harness.scene = scene;
    const panel = () => (
      <KeybindProvider>
        <SceneEditingProvider>
          <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
        </SceneEditingProvider>
      </KeybindProvider>
    );
    const view = render(panel());
    expect(screen.getByTestId("tree-row-actor:wall").textContent).toContain("Wall (Mesh)");
    fireEvent.click(screen.getByTestId("outliner-menu-wall"));
    const rename = screen.getByTestId("outliner-rename-wall");
    // Placed as in the Components tree: last before the Delete separator.
    const items = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(items.indexOf(rename.textContent)).toBe(items.findIndex((text) => text?.startsWith("Delete")) - 1);
    fireEvent.click(rename);
    const input = await screen.findByRole("textbox", { name: "Rename Wall (Mesh)" }) as HTMLInputElement;
    expect(input.value).toBe("Wall");
    fireEvent.change(input, { target: { value: "North Wall" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const renamed = applySceneChange.mock.calls.at(-1)![1];
    expect(renamed.actors[0]!.name).toBe("North Wall");

    harness.scene = renamed;
    view.rerender(panel());
    fireEvent.click(screen.getByTestId("outliner-menu-wall"));
    fireEvent.click(screen.getByTestId("outliner-select-wall"));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    // From a control in the Outliner that is not the tree, which handles F2 itself.
    const newFolder = screen.getByTestId("outliner-add-folder");
    newFolder.focus();
    fireEvent.keyDown(newFolder, { key: "F2" });
    expect((await screen.findByRole("textbox", { name: "Rename North Wall (Mesh)" }) as HTMLInputElement).value).toBe("North Wall");
  });

  it.each(["right-click", "touch hold"])("opens a row's menu with a %s, which selects an unselected row and keeps a selected group", async (gesture) => {
    const scene = createDefaultScene();
    scene.folders = [{ id: "props", name: "Props", parentFolderId: null }];
    scene.actors = [createActor("actor-1", "Cube"), createActor("actor-2", "Ball"), createActor("actor-3", "Cone")];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    const openMenu = (row: HTMLElement) => {
      if (gesture === "right-click") {
        fireEvent.contextMenu(row, { clientX: 20, clientY: 30 });
        return;
      }
      vi.useFakeTimers();
      try {
        fireEvent.pointerDown(row, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 20, clientY: 30 });
        act(() => { vi.advanceTimersByTime(600); });
        fireEvent.pointerUp(row, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: 20, clientY: 30 });
      } finally {
        vi.useRealTimers();
      }
    };
    const selected = () => screen.getAllByRole("treeitem", { hidden: true })
      .filter((row) => row.getAttribute("aria-selected") === "true")
      .map((row) => row.getAttribute("data-testid"));
    const choose = async (testId: string) => {
      const item = screen.getByTestId(testId);
      fireEvent.pointerDown(item, { pointerType: "mouse" });
      fireEvent.click(item);
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    };

    // Another row takes the selection, a folder included; Select adds it to the one it replaced.
    openMenu(screen.getByTestId("tree-row-folder:props"));
    expect(screen.getByTestId("outliner-rename-folder-props")).toBeTruthy();
    expect(selected()).toEqual(["tree-row-folder:props"]);
    expect(screen.getByRole("menuitem", { name: "Select" })).toBeTruthy();
    await choose("outliner-select-folder-props");
    expect(selected()).toEqual(["tree-row-folder:props", "tree-row-actor:actor-1"]);
    openMenu(screen.getByTestId("tree-row-actor:actor-2"));
    expect(selected()).toEqual(["tree-row-actor:actor-2"]);
    expect(screen.getByRole("menuitem", { name: "Select" })).toBeTruthy();
    await choose("outliner-select-actor-2");
    expect(selected()).toEqual(["tree-row-folder:props", "tree-row-actor:actor-1", "tree-row-actor:actor-2"]);

    // A selected row keeps the group: Deselect takes only that row out.
    openMenu(screen.getByTestId("tree-row-folder:props"));
    expect(selected()).toHaveLength(3);
    expect(screen.getByRole("menuitem", { name: "Deselect" })).toBeTruthy();
    await choose("outliner-select-folder-props");
    expect(selected()).toEqual(["tree-row-actor:actor-1", "tree-row-actor:actor-2"]);

    // The rest of the menu acts on the group.
    openMenu(screen.getByTestId("tree-row-actor:actor-2"));
    expect(selected()).toEqual(["tree-row-actor:actor-1", "tree-row-actor:actor-2"]);
    await choose("outliner-duplicate-actor-2");
    expect(applySceneChange.mock.calls[0]![1].actors.map((actor) => actor.name))
      .toEqual(["Cube", "Ball", "Cone", "Cube Copy", "Ball Copy"]);
  });

  it.each(["scene", "scene-layer"] as const)("acts only on an unselected row right-clicked in a %s, and offers no Select without a selection to add to", async (kind) => {
    harness.documentKind = kind;
    const scene = kind === "scene" ? createDefaultScene() : sceneLayerToEditorScene(createDefaultSceneLayer());
    scene.actors = [createActor("actor-1", "Cube"), createActor("actor-2", "Ball"), createActor("actor-3", "Cone")];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    const row = (id: string) => screen.getByTestId(`tree-row-actor:${id}`);
    fireEvent.contextMenu(row("actor-1"), { clientX: 20, clientY: 30 });
    expect(row("actor-1").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("menuitem", { name: /^(Select|Deselect)$/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    fireEvent.click(screen.getByTestId("outliner-menu-actor-2"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.contextMenu(row("actor-3"), { clientX: 20, clientY: 30 });
    // With one actor selected, Delete asks nothing and leaves the replaced selection's actors.
    const remove = screen.getByTestId("outliner-delete-actor-3");
    fireEvent.pointerDown(remove, { pointerType: "mouse" });
    fireEvent.click(remove);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(applySceneChange.mock.calls[0]![1].actors.map((actor) => actor.name)).toEqual(["Cube", "Ball"]);
  });

  it("opens Duplicate/Delete from the row menu button", async () => {
    const scene = createDefaultScene();
    scene.actors = [
      createActor("actor-1", "Cube"),
      // A reference Keep Simulation Changes stored: deleting its actor empties it.
      { ...createActor("watcher", "Watcher"), variables: { target: { $sceneValue: "reference", actorId: "actor-1" } } },
    ];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByTestId("outliner-duplicate-actor-1"));
    const duplicated = applySceneChange.mock.calls[0]?.[1] as SerializedScene;
    expect(duplicated.actors.map((actor) => actor.name)).toEqual(["Cube", "Watcher", "Cube Copy"]);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByTestId("outliner-delete-actor-1"));
    const next = applySceneChange.mock.calls.at(-1)?.[1] as SerializedScene;
    expect(next.actors).toEqual([expect.objectContaining({ id: "watcher", variables: { target: null } })]);
  });

  it.each([
    { clicked: "second", copied: ["First", "Second", "Third"] },
    { clicked: "outside", copied: ["Outside"] },
  ])("duplicates the selection from a selected row's menu, and only the row from another row's ($clicked)", async ({ clicked, copied }) => {
    const scene = createDefaultScene();
    scene.actors = [
      createActor("first", "First"),
      createActor("second", "Second"),
      createActor("third", "Third"),
      createActor("outside", "Outside"),
    ];
    harness.scene = scene;
    const panel = () => (
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>
    );
    const view = render(panel());
    for (const id of ["first", "second", "third"]) {
      fireEvent.click(screen.getByTestId(`outliner-menu-${id}`));
      fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    }

    fireEvent.click(screen.getByTestId(`outliner-menu-${clicked}`));
    fireEvent.click(screen.getByTestId(`outliner-duplicate-${clicked}`));

    expect(applySceneChange).toHaveBeenCalledTimes(1);
    const written = applySceneChange.mock.calls[0]?.[1] as SerializedScene;
    const copies = written.actors.slice(scene.actors.length);
    expect(copies.map((actor) => actor.name)).toEqual(copied.map((name) => `${name} Copy`));
    // The copies become the selection.
    harness.scene = written;
    view.rerender(panel());
    await waitFor(() => expect(screen.getAllByRole("treeitem").filter((row) => row.getAttribute("aria-selected") === "true")
      .map((row) => row.getAttribute("data-testid"))).toEqual(copies.map((actor) => `tree-row-actor:${actor.id}`)));
  });

  it.each(["Duplicate", "Paste"])("%s copies an actor with its attached children, beside the original under its parent", async (action) => {
    const scene = createDefaultScene();
    const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    scene.actors = [
      createActor("room", "Room", { transform: at(100) }),
      createActor("table", "Table", { parentId: "room", transform: at(5) }),
      createActor("lamp", "Lamp", { parentId: "table", transform: at(1) }),
    ];
    harness.scene = scene;
    const panel = () => <KeybindProvider><EditorSessionStateProvider><SceneEditingProvider>
      <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
    </SceneEditingProvider></EditorSessionStateProvider></KeybindProvider>;
    const view = render(panel());
    fireEvent.click(screen.getByTestId("outliner-menu-table"));
    fireEvent.click(screen.getByRole("menuitem", { name: action === "Paste" ? "Copy" : "Duplicate" }));
    if (action === "Paste") {
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      const tree = screen.getByRole("tree");
      tree.focus();
      fireEvent.keyDown(tree, { key: "v", code: "KeyV", ctrlKey: true });
    }
    await waitFor(() => expect(applySceneChange).toHaveBeenCalledOnce());
    const [table, lamp, ...rest] = applySceneChange.mock.calls[0]![1].actors.slice(3);
    expect(rest).toEqual([]);
    expect(table).toMatchObject({ name: "Table Copy", parentId: "room", transform: at(5) });
    expect(lamp).toMatchObject({ name: "Lamp Copy", parentId: table!.id, transform: at(1) });
    // The lamp goes with its table: only the table is selected.
    harness.scene = applySceneChange.mock.calls[0]![1];
    view.rerender(panel());
    await waitFor(() => expect(screen.getAllByRole("treeitem").filter((row) => row.getAttribute("aria-selected") === "true")
      .map((row) => row.getAttribute("data-testid"))).toEqual([`tree-row-actor:${table!.id}`]));
    if (action === "Paste") {
      // With the parent gone, a second paste lands where the original stood in the world.
      harness.scene = { ...scene, actors: [] };
      view.rerender(panel());
      const tree = screen.getByRole("tree");
      tree.focus();
      fireEvent.keyDown(tree, { key: "v", code: "KeyV", ctrlKey: true });
      await waitFor(() => expect(applySceneChange).toHaveBeenCalledTimes(2));
      expect(applySceneChange.mock.calls[1]![1].actors[0]).toMatchObject({ parentId: null, transform: at(105) });
    }
  });

  it.each([
    {
      clicked: "parent",
      choice: "Cancel",
      remaining: null,
      selected: ["parent", "child", "other"],
    },
    {
      clicked: "parent",
      choice: "Delete This Object",
      remaining: ["other", "unselected", "untouched"],
      selected: ["other"],
    },
    {
      clicked: "parent",
      choice: "Delete Selected (3)",
      remaining: ["unselected", "untouched"],
      selected: [],
    },
    {
      clicked: "unselected",
      choice: "Delete This Object",
      remaining: ["parent", "child", "other", "untouched"],
      selected: ["parent", "child", "other"],
    },
    {
      clicked: "unselected",
      choice: "Delete Selected (3)",
      remaining: ["unselected", "untouched"],
      selected: [],
    },
  ])("offers $choice from $clicked's menu without losing the selection", async ({
    clicked, choice, remaining, selected,
  }) => {
    const scene = createDefaultScene();
    scene.actors = [
      createActor("parent", "Parent"),
      createActor("child", "Child", { parentId: "parent" }),
      createActor("other", "Other"),
      createActor("unselected", "Unselected"),
      createActor("untouched", "Untouched"),
    ];
    harness.scene = scene;
    // As the Scene workspace does: the selection follows the document's actors.
    const panel = () => (
      <SceneEditingProvider documentActors={harness.scene!.actors}>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>
    );
    const view = render(panel());
    for (const id of ["parent", "child", "other"]) {
      fireEvent.click(screen.getByTestId(`outliner-menu-${id}`));
      fireEvent.click(screen.getByRole("menuitem", { name: "Select" }));
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    }

    const menu = screen.getByTestId(`outliner-menu-${clicked}`);
    // A mouse press as a browser sends it: the menu opens on mousedown, a frame later, and ignores the click that follows.
    fireEvent.pointerDown(menu, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(menu, { button: 0 });
    fireEvent.pointerUp(menu, { pointerType: "mouse", button: 0 });
    fireEvent.mouseUp(menu, { button: 0 });
    fireEvent.click(menu);
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(applySceneChange).not.toHaveBeenCalled();
    expect(screen.getAllByRole("treeitem", { hidden: true }).map((row) =>
      row.getAttribute("aria-selected"),
    )).toEqual(["true", "true", "true", "false", "false"]);

    fireEvent.click(screen.getByRole("button", { name: choice }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    if (remaining) {
      // Parent and child selections still produce one undoable scene edit.
      expect(applySceneChange).toHaveBeenCalledTimes(1);
      expect(applySceneChange.mock.calls[0]?.[1].actors.map((actor) => actor.id))
        .toEqual(remaining);
      harness.scene = applySceneChange.mock.calls[0]![1];
      view.rerender(panel());
    } else {
      expect(applySceneChange).not.toHaveBeenCalled();
    }
    expect(screen.getAllByRole("treeitem").map((row) =>
      row.getAttribute("aria-selected"),
    )).toEqual(harness.scene!.actors.map((actor) => String(selected.includes(actor.id))));
  });

  it("omits Open Actor for engine Actor classes", () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("actor-1", "Cube")];
    harness.scene = scene;
    render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    expect(screen.queryByTestId("outliner-open-actor-actor-1")).toBeNull();
  });

  it("opens the current project Class after registry and actor changes", async () => {
    const scene = createDefaultScene();
    scene.actors = [createActor("actor-1", "Hero", { classId: "Hero" })];
    harness.scene = scene;
    harness.assets = [
      {
        path: "assets/Hero.class.hasset",
        header: { type: "Class", name: "Hero", guid: "hero-guid" },
      },
    ];
    const { rerender } = render(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByTestId("outliner-open-actor-actor-1"));
    expect(openDocument).toHaveBeenCalledWith({
      kind: "graph",
      path: "assets/Hero.class.hasset",
      label: "Hero",
    });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    // Registry identity stays stable when entries are replaced or moved.
    harness.assets[0] = {
      path: "assets/Characters/Hero.class.hasset",
      header: { type: "Class", name: "Hero", guid: "hero-guid" },
    };
    harness.registryEpoch += 1;
    rerender(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    fireEvent.click(screen.getByTestId("outliner-open-actor-actor-1"));
    expect(openDocument).toHaveBeenLastCalledWith({
      kind: "graph",
      path: "assets/Characters/Hero.class.hasset",
      label: "Hero",
    });
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());

    harness.scene = {
      ...scene,
      actors: [createActor("actor-1", "Hero", { classId: "Actor" })],
    };
    rerender(
      <SceneEditingProvider>
        <SceneOutlinerPanel {...({} as IDockviewPanelProps)} />
      </SceneEditingProvider>,
    );
    fireEvent.click(screen.getByTestId("outliner-menu-actor-1"));
    expect(screen.queryByTestId("outliner-open-actor-actor-1")).toBeNull();
  });
});

it("takes no edit of a read-only Scene's actors and folders, which can still be selected and copied", async () => {
  harness.scene = { ...createDefaultScene(), actors: [createActor("crate", "Crate"), createActor("lamp", "Lamp")], folders: [{ id: "props", name: "Props", parentId: null }] } as unknown as typeof harness.scene;
  render(<ReadOnlyEditor><EditorSessionStateProvider><SceneEditingProvider><SceneOutlinerPanel {...({} as IDockviewPanelProps)} /></SceneEditingProvider></EditorSessionStateProvider></ReadOnlyEditor>);
  const pressed = await tryEveryCommand();
  expect(applySceneChange).not.toHaveBeenCalled();
  expect(pressed.some((name) => name.startsWith("menu: Copy"))).toBe(true);
  expect(screen.queryByRole("textbox", { name: /Rename/ })).toBeNull();
}, 15_000);
