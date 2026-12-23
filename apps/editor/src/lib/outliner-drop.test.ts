import { describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  type SerializedScene,
} from "@haptic/core";
import {
  actorRowId,
  applyOutlinerDropMoves,
  folderRowId,
  outlinerTreeDropMoves,
} from "./outliner-drop";

function scene(partial: Partial<SerializedScene>): SerializedScene {
  return { ...createDefaultScene(), folders: [], actors: [], ...partial };
}

describe("outlinerTreeDropMoves", () => {
  it("moves only the dragged row when it is not in the selection", () => {
    const world = scene({
      folders: [{ id: "dest", name: "Dest", parentFolderId: null }],
      actors: [createActor("a", "A"), createActor("b", "B")],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("b"),
        targetRowId: folderRowId("dest"),
        selectedRowIds: [actorRowId("a")],
        scene: world,
      }),
    ).toEqual([
      { kind: "actor", id: "b", parentId: null, folderId: "dest" },
    ]);
  });

  it("omits a selected child when its transform parent is also selected", () => {
    const world = scene({
      folders: [{ id: "dest", name: "Dest", parentFolderId: null }],
      actors: [
        createActor("parent", "Parent"),
        createActor("child", "Child", { parentId: "parent" }),
      ],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("parent"),
        targetRowId: folderRowId("dest"),
        selectedRowIds: [actorRowId("parent"), actorRowId("child")],
        scene: world,
      }),
    ).toEqual([
      { kind: "actor", id: "parent", parentId: null, folderId: "dest" },
    ]);
  });

  it("finishes when an actor's parents loop without reaching the selection", () => {
    const world = scene({
      folders: [{ id: "dest", name: "Dest", parentFolderId: null }],
      actors: [
        createActor("child", "Child", { parentId: "ring-a" }),
        createActor("ring-a", "Ring A", { parentId: "ring-b" }),
        createActor("ring-b", "Ring B", { parentId: "ring-a" }),
      ],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("child"),
        targetRowId: folderRowId("dest"),
        selectedRowIds: [actorRowId("child")],
        scene: world,
      }),
    ).toEqual([
      { kind: "actor", id: "child", parentId: null, folderId: "dest" },
    ]);
  });

  it("omits a nested folder when an ancestor folder is also selected", () => {
    const world = scene({
      folders: [
        { id: "outer", name: "Outer", parentFolderId: null },
        { id: "inner", name: "Inner", parentFolderId: "outer" },
        { id: "dest", name: "Dest", parentFolderId: null },
      ],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: folderRowId("outer"),
        targetRowId: folderRowId("dest"),
        selectedRowIds: [folderRowId("outer"), folderRowId("inner")],
        scene: world,
      }),
    ).toEqual([{ kind: "folder", id: "outer", parentFolderId: "dest" }]);
  });

  it("omits an actor that lives in a selected folder subtree", () => {
    const world = scene({
      folders: [
        { id: "pack", name: "Pack", parentFolderId: null },
        { id: "dest", name: "Dest", parentFolderId: null },
      ],
      actors: [createActor("lamp", "Lamp", { folderId: "pack" })],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: folderRowId("pack"),
        targetRowId: folderRowId("dest"),
        selectedRowIds: [folderRowId("pack"), actorRowId("lamp")],
        scene: world,
      }),
    ).toEqual([{ kind: "folder", id: "pack", parentFolderId: "dest" }]);
  });

  it("moves sibling actors onto a folder, an actor, or empty space", () => {
    const world = scene({
      folders: [{ id: "dest", name: "Dest", parentFolderId: null }],
      actors: [
        createActor("a", "A"),
        createActor("b", "B"),
        createActor("hero", "Hero"),
      ],
    });
    const selected = [actorRowId("a"), actorRowId("b")];
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("a"),
        targetRowId: folderRowId("dest"),
        selectedRowIds: selected,
        scene: world,
      }),
    ).toEqual([
      { kind: "actor", id: "a", parentId: null, folderId: "dest" },
      { kind: "actor", id: "b", parentId: null, folderId: "dest" },
    ]);
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("a"),
        targetRowId: actorRowId("hero"),
        selectedRowIds: selected,
        scene: world,
      }),
    ).toEqual([
      { kind: "actor", id: "a", parentId: "hero", folderId: null },
      { kind: "actor", id: "b", parentId: "hero", folderId: null },
    ]);
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("a"),
        targetRowId: null,
        selectedRowIds: selected,
        scene: world,
      }),
    ).toEqual([
      { kind: "actor", id: "a", parentId: null, folderId: null },
      { kind: "actor", id: "b", parentId: null, folderId: null },
    ]);
  });

  it("returns no moves when dropping onto a selected descendant", () => {
    const world = scene({
      actors: [
        createActor("parent", "Parent"),
        createActor("child", "Child", { parentId: "parent" }),
      ],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("parent"),
        targetRowId: actorRowId("child"),
        selectedRowIds: [actorRowId("parent"), actorRowId("child")],
        scene: world,
      }),
    ).toEqual([]);
  });

  it("returns no moves when mixed folders and actors drop onto an actor", () => {
    const world = scene({
      folders: [{ id: "pack", name: "Pack", parentFolderId: null }],
      actors: [createActor("lamp", "Lamp"), createActor("hero", "Hero")],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: folderRowId("pack"),
        targetRowId: actorRowId("hero"),
        selectedRowIds: [folderRowId("pack"), actorRowId("lamp")],
        scene: world,
      }),
    ).toEqual([]);
  });

  it("returns no move when an unselected folder drops onto an actor", () => {
    const world = scene({
      folders: [
        { id: "outer", name: "Outer", parentFolderId: null },
        { id: "pack", name: "Pack", parentFolderId: "outer" },
      ],
      actors: [createActor("hero", "Hero", { folderId: "outer" })],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: folderRowId("pack"),
        targetRowId: actorRowId("hero"),
        selectedRowIds: [],
        scene: world,
      }),
    ).toEqual([]);
  });

  it("does not invent extra actors when applying collapsed folder and actor moves", () => {
    const world = scene({
      folders: [
        { id: "outer", name: "Outer", parentFolderId: null },
        { id: "inner", name: "Inner", parentFolderId: "outer" },
        { id: "dest", name: "Dest", parentFolderId: null },
      ],
      actors: [
        createActor("parent", "Parent"),
        createActor("child", "Child", { parentId: "parent" }),
        createActor("lamp", "Lamp", { folderId: "outer" }),
      ],
    });
    const moves = outlinerTreeDropMoves({
      dragRowId: folderRowId("outer"),
      targetRowId: folderRowId("dest"),
      selectedRowIds: [
        folderRowId("outer"),
        folderRowId("inner"),
        actorRowId("parent"),
        actorRowId("child"),
        actorRowId("lamp"),
      ],
      scene: world,
    });
    const next = applyOutlinerDropMoves(world, moves);
    expect(next.actors.map((actor) => actor.id)).toEqual([
      "parent",
      "child",
      "lamp",
    ]);
    expect(next.folders).toHaveLength(3);
    expect(next.folders.find((folder) => folder.id === "outer")?.parentFolderId).toBe(
      "dest",
    );
    expect(next.folders.find((folder) => folder.id === "inner")?.parentFolderId).toBe(
      "outer",
    );
    expect(next.actors.find((actor) => actor.id === "parent")?.folderId).toBe("dest");
    expect(next.actors.find((actor) => actor.id === "child")?.parentId).toBe("parent");
    expect(next.actors.find((actor) => actor.id === "lamp")?.folderId).toBe("outer");
  });

  it("places an actor beside a folder instead of grouping into it", () => {
    const world = scene({
      folders: [
        { id: "pack", name: "Pack", parentFolderId: null },
        { id: "inner", name: "Inner", parentFolderId: "pack" },
      ],
      actors: [createActor("lamp", "Lamp")],
    });
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("lamp"),
        targetRowId: folderRowId("inner"),
        selectedRowIds: [],
        scene: world,
        placement: "before",
      }),
    ).toEqual([
      { kind: "actor", id: "lamp", parentId: null, folderId: "pack" },
    ]);
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("lamp"),
        targetRowId: folderRowId("pack"),
        selectedRowIds: [],
        scene: world,
        placement: "after",
      }),
    ).toEqual([
      { kind: "actor", id: "lamp", parentId: null, folderId: null },
    ]);
  });

  it.each(["before", "after"] as const)("leaves a folder where it is when dropped %s an actor inside it", (placement) => {
    const world = scene({
      folders: [{ id: "pack", name: "Pack", parentFolderId: null }, { id: "inner", name: "Inner", parentFolderId: "pack" }],
      actors: [{ ...createActor("lamp", "Lamp"), folderId: "inner" }],
    });
    for (const id of ["pack", "inner"]) {
      expect(outlinerTreeDropMoves({ dragRowId: folderRowId(id), targetRowId: actorRowId("lamp"), selectedRowIds: [], scene: world, placement })).toEqual([]);
    }
  });

  it("reorders sibling actors and keeps into-parent behavior", () => {
    const world = scene({
      actors: [
        createActor("a", "A"),
        createActor("b", "B"),
        createActor("c", "C", { parentId: "b" }),
      ],
    });
    const before = outlinerTreeDropMoves({
      dragRowId: actorRowId("a"),
      targetRowId: actorRowId("b"),
      selectedRowIds: [],
      scene: world,
      placement: "before",
    });
    expect(before).toEqual([
      {
        kind: "actor",
        id: "a",
        parentId: null,
        folderId: null,
        beforeId: "b",
      },
    ]);
    expect(applyOutlinerDropMoves(world, before).actors.map((actor) => actor.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    const after = outlinerTreeDropMoves({
      dragRowId: actorRowId("a"),
      targetRowId: actorRowId("b"),
      selectedRowIds: [],
      scene: world,
      placement: "after",
    });
    expect(applyOutlinerDropMoves(world, after).actors.map((actor) => actor.id)).toEqual([
      "b",
      "a",
      "c",
    ]);
    expect(
      outlinerTreeDropMoves({
        dragRowId: actorRowId("a"),
        targetRowId: actorRowId("b"),
        selectedRowIds: [],
        scene: world,
        placement: "into",
      }),
    ).toEqual([
      { kind: "actor", id: "a", parentId: "b", folderId: null },
    ]);
  });
});

describe("Named Slot choices on a drop", () => {
  it("drops a child's Slot Name when it moves to another parent, so it starts in Default there, and keeps it on a reorder", () => {
    const world = scene({ actors: [
      createActor("card", "Card"), createActor("other", "Other"),
      { ...createActor("child", "Child", { parentId: "card" }), layoutSlot: { slotName: "Content", paddingLeft: 4 } },
      { ...createActor("named", "Named", { parentId: "card" }), layoutSlot: { slotName: "Content" } },
    ] });
    const moved = applyOutlinerDropMoves(world, [
      { kind: "actor", id: "child", parentId: "other", folderId: null },
      { kind: "actor", id: "named", parentId: "other", folderId: null },
    ]);
    expect(moved.actors.find((actor) => actor.id === "child")?.layoutSlot).toEqual({ paddingLeft: 4 });
    expect(moved.actors.find((actor) => actor.id === "named")).not.toHaveProperty("layoutSlot");
    const reordered = applyOutlinerDropMoves(world, [{ kind: "actor", id: "named", parentId: "card", folderId: null, beforeId: "child" }]);
    expect(reordered.actors.find((actor) => actor.id === "named")?.layoutSlot).toEqual({ slotName: "Content" });
  });
});

describe("the place of an attached or detached actor", () => {
  const quarterTurnY: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
  /** A crate at 10, 0, 0 turned a quarter about Y at twice the size, with a lamp one unit along its own X. */
  const world = () => scene({ actors: [
    createActor("crate", "Crate", { transform: { position: [10, 0, 0], rotation: quarterTurnY, scale: [2, 2, 2] } }),
    createActor("lamp", "Lamp", { parentId: "crate", transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }),
    createActor("post", "Post", { transform: { position: [10, 0, -2], rotation: quarterTurnY, scale: [2, 2, 2] } }),
  ] });
  const expectTransform = (actual: SerializedScene, id: string, expected: { position: number[]; rotation: number[]; scale: number[] }) => {
    const { transform } = actual.actors.find((actor) => actor.id === id)!;
    for (const key of ["position", "rotation", "scale"] as const) {
      expected[key].forEach((value, axis) => expect(transform[key][axis], `${id} ${key} ${axis}`).toBeCloseTo(value, 5));
    }
  };

  it("stays the same in the world", () => {
    const attached = applyOutlinerDropMoves(world(), [{ kind: "actor", id: "post", parentId: "crate", folderId: null }]);
    // Two units along -Z is one unit along the crate's own X.
    expectTransform(attached, "post", { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    for (const folderId of [null, "group"]) {
      const detached = applyOutlinerDropMoves(world(), [{ kind: "actor", id: "lamp", parentId: null, folderId }]);
      expectTransform(detached, "lamp", { position: [10, 0, -2], rotation: quarterTurnY, scale: [2, 2, 2] });
    }
  });

  it("is left alone on a reorder, under a parent scaled to zero, and where a Scene Layer container places it", () => {
    const flat = world();
    flat.actors[0]!.transform.scale = [0, 1, 1];
    const box = createActor("box", "Box", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DVerticalBoxComponent", properties: {} }] });
    const boxed = scene({ actors: [
      { ...box, transform: { ...box.transform, position: [40, 0, 0] } },
      createActor("item", "Item", { parentId: "box", components: [] }),
      createActor("free", "Free", { transform: { position: [7, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }),
    ] });
    for (const [before, id, parentId] of [[world(), "lamp", "crate"], [flat, "post", "crate"], [boxed, "free", "box"], [boxed, "free", "item"], [boxed, "item", null]] as const) {
      const after = applyOutlinerDropMoves(before, [{ kind: "actor", id, parentId, folderId: null }]);
      expect(after.actors.find((actor) => actor.id === id)!.transform).toBe(before.actors.find((actor) => actor.id === id)!.transform);
    }
  });
});
