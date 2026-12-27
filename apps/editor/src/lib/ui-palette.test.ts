import { describe, expect, it } from "vitest";
import { SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS } from "@haptic/core";
import { placeActorsForHost, uiElementForPlaceItem } from "./place-actors";
import {
  UI_ELEMENTS,
  recordRecentlyUsed,
  uiGroupElements,
  uiPaletteSections,
  uiSearchRank,
} from "./ui-palette";

describe("2D UI taxonomy", () => {
  it("assigns every Scene Layer-only engine component to a group, so a new 2D element cannot be forgotten", () => {
    const keys = new Set(UI_ELEMENTS.map((entry) => entry.key));
    const missing = SCENE_LAYER_EXCLUSIVE_COMPONENT_CLASS_IDS.filter((classId) => !keys.has(classId));
    expect(missing).toEqual([]);
    expect(keys.size).toBe(UI_ELEMENTS.length);
  });

  it("covers every built-in 2D place item a Scene Layer offers", () => {
    const layerOnly = placeActorsForHost({ overlay: true }).filter(
      (item) => !placeActorsForHost({ overlay: false }).some((world) => world.id === item.id),
    );
    expect(layerOnly.filter((item) => !uiElementForPlaceItem(item)).map((item) => item.id)).toEqual([]);
  });

  it("lists the groups in order, and each element once on a page of every group", () => {
    const sections = uiPaletteSections("place");
    expect(sections.map(({ group }) => group.label)).toEqual([
      "Common", "Layout", "Input", "Form Controls", "Clip and Repeat", "Helpers",
    ]);
    const listed = sections.flatMap(({ elements }) => elements.map((entry) => entry.key));
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.length).toBe(UI_ELEMENTS.length);
    // 2D Button shows in Common on the shared page, and in Input on its own.
    expect(sections[0]!.elements.map((entry) => entry.title)).toEqual([
      "2D Panel", "2D Text", "2D Rich Text", "2D Button", "2D Texture", "2D Material",
    ]);
    expect(sections.find(({ group }) => group.id === "input")!.elements.map((entry) => entry.title)).toEqual([
      "2D Focus Target", "2D Joystick",
    ]);
    expect(uiGroupElements("input", "place").map((entry) => entry.title)).toEqual([
      "2D Button", "2D Focus Target", "2D Joystick",
    ]);
  });

  it("offers the Scene Layer Actor Switcher to Place Actors only", () => {
    const titles = (surface: "place" | "component") =>
      uiGroupElements("helpers", surface).map((entry) => entry.title);
    expect(titles("place")).toContain("2D Scene Layer Actor Switcher");
    expect(titles("component")).not.toContain("2D Scene Layer Actor Switcher");
  });

  it("gives every element its own one-line description", () => {
    const descriptions = UI_ELEMENTS.map((entry) => entry.description);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const description of descriptions) {
      expect(description).toMatch(/^[A-Z][^\n]*[^.]$/);
    }
  });
});

describe("uiSearchRank", () => {
  const text = { title: "2D Text", description: "Draws text from a Font", keywords: ["label"] };
  it.each([
    ["text", 0],
    ["2d te", 0],
    ["box", null],
    ["ext", 2],
    ["font", 3],
    ["label", 3],
  ] as const)("ranks %s as %s", (query, rank) => {
    expect(uiSearchRank(query, text)).toBe(rank);
  });

  it("matches several words in any order, all of them needed", () => {
    const clip = { title: "3D Timeline Clip", description: "Plays a clip of an actor" };
    expect(uiSearchRank("timeline clip 3d", clip)).toBe(1);
    expect(uiSearchRank("clip line", clip)).toBe(2);
    expect(uiSearchRank("actor timeline", clip)).toBe(3);
    expect(uiSearchRank("timeline sound", clip)).toBeNull();
    // Typed as written, the title still comes first.
    expect(uiSearchRank("3d time", clip)).toBe(0);
  });

  it("ranks a later title word below a title prefix", () => {
    expect(uiSearchRank("box", { title: "2D Vertical Box" })).toBe(1);
    expect(uiSearchRank("common", { title: "2D Panel" }, ["Common"])).toBe(3);
  });
});

describe("recordRecentlyUsed", () => {
  it("puts the newest first without repeats and keeps at most six", () => {
    let list: string[] = [];
    for (const id of ["a", "b", "c", "d", "e", "f", "g"]) list = recordRecentlyUsed(list, id);
    expect(list).toEqual(["g", "f", "e", "d", "c", "b"]);
    expect(recordRecentlyUsed(list, "d")).toEqual(["d", "g", "f", "e", "c", "b"]);
  });

  it("prunes saved entries that no longer resolve on the next write", () => {
    expect(recordRecentlyUsed(["gone", "kept"], "new", (id) => id !== "gone")).toEqual(["new", "kept"]);
  });
});
