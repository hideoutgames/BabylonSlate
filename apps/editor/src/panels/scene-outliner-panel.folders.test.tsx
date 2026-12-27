import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { SerializedScene } from "@haptic/core";
import { createActor, createDefaultScene } from "@haptic/core";
import { EditSession, diffSceneCommands } from "@haptic/edit";
import { actorRowId, applyOutlinerRowSelect, folderRowId } from "../lib/outliner-drop";
import { SceneOutlinerPanel } from "./scene-outliner-panel";

/** jsdom has no PointerEvent; a MouseEvent with pointer fields drives TreeView. */
function dispatchPointerEvent(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  init: { clientX: number; clientY: number },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  target.dispatchEvent(event);
}

const applySceneChange = vi.hoisted(() =>
  vi.fn<(id: string, scene: SerializedScene) => Promise<boolean>>(async () => true),
);
const selectActor = vi.hoisted(() => vi.fn());
const harness = vi.hoisted(() => ({
  scene: null as SerializedScene | null,
  selectedActorIds: [] as string[],
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "scene:assets/Main.scene.hasset" }),
}));

vi.mock("../context/scene-editing-context", () => ({
  useSceneEditing: () => ({
    selectedActorIds: harness.selectedActorIds,
    selectActor,
    setSelectedActorIds: (ids: string[]) => { harness.selectedActorIds = ids; },
    frameActor: vi.fn(),
  }),
  selectionAfterLockChange: (ids: string[]) => ids,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "scene:assets/Main.scene.hasset",
      ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
      content: harness.scene,
      layout: null,
      dirty: false,
    },
  ],
  applySceneChange,
  assetRegistry: { list: () => [] },
  loadGraphDocument: vi.fn(),
})));

function renderOutliner(scene: SerializedScene) {
  harness.scene = scene;
  return render(<SceneOutlinerPanel {...({} as IDockviewPanelProps)} />);
}

it("distinguishes an unsuccessful actor search from an empty scene and restores the tree when cleared", () => {
  const scene = createDefaultScene();
  scene.actors = [createActor("hero", "Hero")];
  renderOutliner(scene);
  fireEvent.change(screen.getByTestId("outliner-search"), { target: { value: "missing" } });
  expect(screen.getByText("No Matching Actors")).toBeTruthy();
  expect(screen.queryByTestId(`tree-row-${actorRowId("hero")}`)).toBeNull();
  fireEvent.click(screen.getByTestId("outliner-search-clear"));
  expect(screen.getByTestId(`tree-row-${actorRowId("hero")}`)).toBeTruthy();
});

it("grows and shrinks a Shift selection around the row it started from", () => {
  const scene = createDefaultScene();
  scene.actors = ["a", "b", "c", "d"].map((id) => createActor(id, id.toUpperCase()));
  // Picked in the viewport, so the tree never saw it chosen.
  harness.selectedActorIds = ["b"];
  const view = renderOutliner(scene);
  const seen = ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp", "ArrowUp"].map((key) => {
    fireEvent.keyDown(screen.getByTestId("outliner-tree"), { key, shiftKey: true });
    view.rerender(<SceneOutlinerPanel {...({} as IDockviewPanelProps)} />);
    return harness.selectedActorIds.join("");
  });
  harness.selectedActorIds = [];
  expect(seen).toEqual(["bc", "bcd", "bc", "b", "ab"]);
});

function lastScene(): SerializedScene {
  const calls = applySceneChange.mock.calls;
  return calls[calls.length - 1]![1];
}

/** TreeView rows are absolutely positioned by index, so drops map by row order. */
function dragRow(fromRowId: string, toRowId: string | null, rowIndex: number) {
  const tree = screen.getByTestId("outliner-tree");
  const row = screen.getByTestId(`tree-row-${fromRowId}`);
  vi.spyOn(tree, "getBoundingClientRect").mockReturnValue({
    top: 0,
    left: 0,
    right: 200,
    bottom: 200,
    width: 200,
    height: 200,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  // Row centre, and always past the 8px drag threshold.
  const targetY = toRowId === null ? 10_000 : rowIndex * 28 + 14;

  dispatchPointerEvent(row, "pointerdown", { clientX: 0, clientY: 0 });
  dispatchPointerEvent(tree, "pointermove", { clientX: 0, clientY: targetY });
  dispatchPointerEvent(tree, "pointerup", { clientX: 0, clientY: targetY });
}

afterEach(() => {
  cleanup();
  applySceneChange.mockClear();
  selectActor.mockClear();
  harness.selectedActorIds = [];
  vi.restoreAllMocks();
});

describe("Scene Outliner folders", () => {
  it("creates a uniquely named folder from the toolbar", () => {
    renderOutliner({ ...createDefaultScene(), folders: [], actors: [] });
    fireEvent.click(screen.getByTestId("outliner-add-folder"));
    expect(lastScene().folders).toEqual([
      { id: "folder-1", name: "New Folder", parentFolderId: null },
    ]);
  });

  it("renames a folder through the row menu", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "One", parentFolderId: null }],
      actors: [],
    });
    fireEvent.click(screen.getByTestId(`outliner-menu-${folderRowId("f1")}`));
    fireEvent.click(screen.getByTestId("outliner-rename-folder-f1"));
    fireEvent.change(screen.getByTestId("name-prompt-input"), {
      target: { value: "Lighting" },
    });
    fireEvent.click(screen.getByTestId("name-prompt-confirm"));
    expect(lastScene().folders[0]!.name).toBe("Lighting");
  });

  it("renames an actor inline from a label double-click without its duplicate-name suffix", async () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [],
      actors: [createActor("lamp-1", "Lamp"), createActor("lamp-2", "Lamp")],
    });
    const label = screen.getByTitle("Lamp (Actor) (lamp-1) (double-click to rename)");
    for (let click = 0; click < 2; click++) {
      dispatchPointerEvent(label, "pointerdown", { clientX: 0, clientY: 0 });
      dispatchPointerEvent(label, "pointerup", { clientX: 0, clientY: 0 });
    }
    const input = await screen.findByRole("textbox", { name: "Rename Lamp (Actor) (lamp-1)" }) as HTMLInputElement;
    expect(input.value).toBe("Lamp");
    fireEvent.change(input, { target: { value: "Desk Lamp" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(lastScene().actors.map((actor) => actor.name)).toEqual(["Desk Lamp", "Lamp"]);
  });

  it("promotes actors instead of deleting them when a folder is removed", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [
        { id: "outer", name: "Outer", parentFolderId: null },
        { id: "inner", name: "Inner", parentFolderId: "outer" },
      ],
      actors: [{ ...createActor("lamp", "Lamp"), folderId: "inner" }],
    });
    fireEvent.click(screen.getByTestId(`outliner-menu-${folderRowId("inner")}`));
    fireEvent.click(screen.getByTestId("outliner-delete-folder-inner"));

    expect(applySceneChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Folder Only" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    const next = lastScene();
    expect(next.folders.map((folder) => folder.id)).toEqual(["outer"]);
    expect(next.actors).toHaveLength(1);
    expect(next.actors[0]!.folderId).toBe("outer");
  });

  it("cancels folder deletion without changing the scene", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "Lighting", parentFolderId: null }],
      actors: [{ ...createActor("lamp", "Lamp"), folderId: "f1" }],
    });
    fireEvent.click(screen.getByTestId(`outliner-menu-${folderRowId("f1")}`));
    fireEvent.click(screen.getByTestId("outliner-delete-folder-f1"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(applySceneChange).not.toHaveBeenCalled();
    expect(screen.getByTestId(`tree-row-${actorRowId("lamp")}`)).toBeTruthy();
  });

  it("keeps an actor attached to a parent outside the folder with Folder and Contents", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "old", name: "Old", parentFolderId: null }, { id: "new", name: "New", parentFolderId: null }],
      actors: [
        { ...createActor("car", "Car"), folderId: "new" },
        // Listed under Car in New: moving Car there left the folder its wheel was once in.
        { ...createActor("wheel", "Wheel", { parentId: "car" }), folderId: "old" },
        { ...createActor("sign", "Sign"), folderId: "old" },
      ],
    });
    fireEvent.click(screen.getByTestId(`outliner-menu-${folderRowId("old")}`));
    fireEvent.click(screen.getByTestId("outliner-delete-folder-old"));
    fireEvent.click(screen.getByRole("button", { name: "Folder and Contents" }));
    expect(lastScene().actors.map((actor) => actor.id)).toEqual(["car", "wheel"]);
  });

  it.each(["Folder Only", "Folder and Contents"])(
    "restores the complete folder hierarchy and order in one undo after %s",
    (choice) => {
      const before: SerializedScene = {
        ...createDefaultScene(),
        folders: [
          { id: "outer", name: "Outer", parentFolderId: null },
          { id: "inner", name: "Inner", parentFolderId: "outer" },
          { id: "nested", name: "Nested", parentFolderId: "inner" },
          { id: "unrelated", name: "Unrelated", parentFolderId: null },
          { id: "nested-b", name: "Nested B", parentFolderId: "inner" },
          { id: "nested-c", name: "Nested C", parentFolderId: "inner" },
        ],
        actors: [
          { ...createActor("lamp", "Lamp"), folderId: "inner" },
          { ...createActor("nested-lamp", "Nested Lamp"), folderId: "nested" },
          createActor("attached", "Attached", { parentId: "lamp" }),
          createActor("control", "Control"),
        ],
      };
      const session = new EditSession();
      applySceneChange.mockImplementationOnce(async (id, next) => {
        harness.scene = session.applyBatch(id, before, diffSceneCommands(before, next))!.doc;
        return true;
      });
      const view = renderOutliner(before);
      fireEvent.click(screen.getByTestId(`outliner-menu-${folderRowId("inner")}`));
      fireEvent.click(screen.getByTestId("outliner-delete-folder-inner"));
      fireEvent.click(screen.getByRole("button", { name: choice }));
      view.rerender(<SceneOutlinerPanel {...({} as IDockviewPanelProps)} />);
      const deleted = harness.scene!;
      expect(applySceneChange).toHaveBeenCalledTimes(1);
      if (choice === "Folder and Contents") {
        expect(deleted.folders.map((folder) => folder.id)).toEqual([
          "outer",
          "unrelated",
        ]);
        expect(deleted.actors.map((actor) => actor.id)).toEqual(["control"]);
        expect(screen.queryByTestId(`tree-row-${actorRowId("lamp")}`)).toBeNull();
      } else {
        expect(deleted.folders).toEqual([
          before.folders[0],
          { id: "nested", name: "Nested", parentFolderId: "outer" },
          before.folders[3],
          { id: "nested-b", name: "Nested B", parentFolderId: "outer" },
          { id: "nested-c", name: "Nested C", parentFolderId: "outer" },
        ]);
        expect(deleted.actors[0]!.folderId).toBe("outer");
        expect(deleted.actors).toHaveLength(4);
      }
      const id = "scene:assets/Main.scene.hasset";
      harness.scene = session.undo(id, deleted)!.doc;
      view.rerender(<SceneOutlinerPanel {...({} as IDockviewPanelProps)} />);
      expect(harness.scene).toEqual(before);
      expect(session.canUndo(id)).toBe(false);
      for (const actor of before.actors) {
        expect(screen.getByTestId(`tree-row-${actorRowId(actor.id)}`)).toBeTruthy();
      }
      expect(session.redo(id, harness.scene)!.doc).toEqual(deleted);
    },
  );

  it("does not offer visibility or lock toggles on a folder row", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "One", parentFolderId: null }],
      actors: [],
    });
    expect(screen.queryByTestId("outliner-visibility-f1")).toBeNull();
    expect(screen.queryByTestId("outliner-lock-f1")).toBeNull();
  });

  it("clears the actor selection when a folder row is selected", () => {
    harness.selectedActorIds = ["lamp"];
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "One", parentFolderId: null }],
      actors: [createActor("lamp", "Lamp")],
    });
    fireEvent.click(screen.getByTestId(`tree-row-${folderRowId("f1")}`));
    dispatchPointerEvent(
      screen.getByTestId(`tree-row-${folderRowId("f1")}`),
      "pointerdown",
      { clientX: 0, clientY: 0 },
    );
    dispatchPointerEvent(screen.getByTestId("outliner-tree"), "pointerup", {
      clientX: 0,
      clientY: 0,
    });
    expect(selectActor).toHaveBeenCalledWith(null);
  });

  it("moves an actor into a folder without giving it a transform parent", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "One", parentFolderId: null }],
      actors: [createActor("lamp", "Lamp")],
    });
    // Rows: 0 = folder f1, 1 = actor lamp.
    dragRow(actorRowId("lamp"), folderRowId("f1"), 0);

    const moved = lastScene().actors[0]!;
    expect(moved.folderId).toBe("f1");
    expect(moved.parentId).toBeNull();
  });

  it("keeps actor-on-actor drops as transform parenting", () => {
    renderOutliner({
      ...createDefaultScene(),
      folders: [],
      actors: [createActor("hero", "Hero"), createActor("sword", "Sword")],
    });
    // Rows: 0 = hero, 1 = sword.
    dragRow(actorRowId("sword"), actorRowId("hero"), 0);

    const moved = lastScene().actors.find((actor) => actor.id === "sword")!;
    expect(moved.parentId).toBe("hero");
    expect(moved.folderId).toBeNull();
  });

  it("writes the new parent and the place under it as one change, so one Undo takes both back", () => {
    const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    renderOutliner({
      ...createDefaultScene(),
      folders: [],
      actors: [createActor("hero", "Hero", { transform: at(3) }), createActor("sword", "Sword", { transform: at(5) })],
    });
    // Rows: 0 = hero, 1 = sword.
    dragRow(actorRowId("sword"), actorRowId("hero"), 0);

    // One change with no merge key is one step of the document's history.
    expect(applySceneChange).toHaveBeenCalledOnce();
    expect(applySceneChange.mock.calls[0]).toHaveLength(2);
    expect(lastScene().actors.find((actor) => actor.id === "sword")).toMatchObject({ parentId: "hero", transform: at(2) });
  });

  it("moves every selected sibling actor into a folder in one drop", () => {
    harness.selectedActorIds = ["lamp", "hero"];
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "One", parentFolderId: null }],
      actors: [createActor("lamp", "Lamp"), createActor("hero", "Hero")],
    });
    // Rows: 0 = folder f1, 1 = lamp, 2 = hero.
    dragRow(actorRowId("lamp"), folderRowId("f1"), 0);

    const next = lastScene();
    expect(next.actors).toHaveLength(2);
    expect(next.actors.find((actor) => actor.id === "lamp")?.folderId).toBe("f1");
    expect(next.actors.find((actor) => actor.id === "hero")?.folderId).toBe("f1");
    expect(next.actors.every((actor) => actor.parentId === null)).toBe(true);
  });

  it("does not also reparent a selected child when its parent is dragged", () => {
    harness.selectedActorIds = ["hero", "sword"];
    renderOutliner({
      ...createDefaultScene(),
      folders: [{ id: "f1", name: "One", parentFolderId: null }],
      actors: [
        createActor("hero", "Hero"),
        createActor("sword", "Sword", { parentId: "hero" }),
      ],
    });
    dragRow(actorRowId("hero"), folderRowId("f1"), 0);

    const next = lastScene();
    expect(next.actors).toHaveLength(2);
    expect(next.actors.find((actor) => actor.id === "hero")).toMatchObject({
      folderId: "f1",
      parentId: null,
    });
    expect(next.actors.find((actor) => actor.id === "sword")).toMatchObject({
      parentId: "hero",
      folderId: null,
    });
  });
});

function lockIconName(actorId: string): string | null {
  const svg = screen.getByTestId(`outliner-lock-${actorId}`).querySelector("svg");
  const className = svg?.getAttribute("class") ?? "";
  if (className.includes("lucide-lock-open")) return "unlock";
  if (/(?:^|\s)lucide-lock(?:\s|$)/.test(className)) return "lock";
  return null;
}

describe("Scene Outliner lock icons", () => {
  it("switches the lock glyph after the toggle is clicked", () => {
    const view = renderOutliner({
      ...createDefaultScene(),
      folders: [],
      actors: [createActor("lamp", "Lamp")],
    });
    expect(lockIconName("lamp")).toBe("unlock");
    fireEvent.click(screen.getByTestId("outliner-lock-lamp"));
    expect(lastScene().actors[0]!.locked).toBe(true);

    harness.scene = lastScene();
    view.rerender(<SceneOutlinerPanel {...({} as IDockviewPanelProps)} />);
    expect(lockIconName("lamp")).toBe("lock");
    fireEvent.click(screen.getByRole("button", { name: "Unlock Lamp (Actor)" }));
    expect(lastScene().actors[0]!.locked).toBe(false);
    harness.scene = lastScene();
    view.rerender(<SceneOutlinerPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("outliner-lock-lamp").textContent).not.toContain("Locked");
    expect(lockIconName("lamp")).toBe("unlock");
  });
});

describe("applyOutlinerRowSelect", () => {
  const rows = [
    folderRowId("f1"),
    actorRowId("hero"),
    actorRowId("sword"),
    actorRowId("lamp"),
  ];

  it("selects one actor exclusively by default", () => {
    expect(
      applyOutlinerRowSelect(actorRowId("sword"), undefined, rows, [actorRowId("hero")]),
    ).toEqual({
      folderIds: [],
      actorIds: ["sword"],
    });
  });

  it("toggles an actor into the selection when additive", () => {
    expect(
      applyOutlinerRowSelect(actorRowId("sword"), { additive: true }, rows, [
        actorRowId("hero"),
      ]),
    ).toEqual({ folderIds: [], actorIds: ["hero", "sword"] });
  });

  it("range-selects actors between the anchor and the tapped row", () => {
    expect(
      applyOutlinerRowSelect(actorRowId("lamp"), { range: true }, rows, [
        actorRowId("hero"),
      ]),
    ).toEqual({ folderIds: [], actorIds: ["hero", "sword", "lamp"] });
  });

  it("selects one folder exclusively by default", () => {
    expect(
      applyOutlinerRowSelect(folderRowId("f1"), undefined, rows, [actorRowId("hero")]),
    ).toEqual({ folderIds: ["f1"], actorIds: [] });
  });

  it("toggles a folder into a mixed selection when additive", () => {
    expect(
      applyOutlinerRowSelect(folderRowId("f1"), { additive: true }, rows, [
        actorRowId("hero"),
      ]),
    ).toEqual({ folderIds: ["f1"], actorIds: ["hero"] });
  });

  it("range-selects mixed folder and actor rows", () => {
    expect(
      applyOutlinerRowSelect(actorRowId("sword"), { range: true }, rows, [
        folderRowId("f1"),
      ]),
    ).toEqual({ folderIds: ["f1"], actorIds: ["hero", "sword"] });
  });
});
