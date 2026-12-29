import { describe, expect, it } from "vitest";
import type { DebugInspectNode } from "@haptic/object-model";
import {
  flattenInspectTree,
  inspectNodeName,
  nextInspectSelection,
} from "./play-inspect-tree";

const nodes: DebugInspectNode[] = [
  {
    id: "gi",
    kind: "gameInstance",
    label: "GameInstance",
    classId: "GameInstance",
    parentId: null,
    variables: { score: 1 },
  },
  {
    id: "hero",
    kind: "actor",
    label: "Hero",
    classId: "Actor",
    parentId: null,
    variables: { health: 10 },
  },
  {
    id: "mesh",
    kind: "component",
    label: "MeshComponent",
    classId: "MeshComponent",
    parentId: "hero",
    variables: { meshKind: "box" },
  },
  {
    id: "sword",
    kind: "actor",
    label: "Sword",
    classId: "Actor",
    parentId: "hero",
    variables: {},
  },
];

describe("flattenInspectTree", () => {
  it("keeps parent-before-child order with component depth under the actor", () => {
    const rows = flattenInspectTree(nodes, new Set(["hero"]), "");
    expect(rows.map((row) => [row.id, row.depth, row.hasChildren])).toEqual([
      ["gi", 0, false],
      ["hero", 0, true],
      ["mesh", 1, false],
      ["sword", 1, false],
    ]);
  });

  it("hides children of collapsed actors", () => {
    const rows = flattenInspectTree(nodes, new Set(), "");
    expect(rows.map((row) => row.id)).toEqual(["gi", "hero"]);
  });

  it("filters by label, class, or guid and keeps ancestors", () => {
    const rows = flattenInspectTree(nodes, new Set(["hero"]), "mesh");
    expect(rows.map((row) => row.id)).toEqual(["hero", "mesh"]);
  });

  it("finds an object by its words in another order, over its name, class and guid", () => {
    expect(flattenInspectTree(nodes, new Set(["hero"]), "actor sword").map((row) => row.id)).toEqual(["hero", "sword"]);
  });

  it("offers to open only the rows a search leaves something under", () => {
    const opens = (query: string) => flattenInspectTree(nodes, new Set(["hero"]), query).map((row) => [row.id, row.hasChildren]);
    // Hero matches; neither its Mesh nor its Sword does.
    expect(opens("hero")).toEqual([["hero", false]]);
    expect(opens("sword")).toEqual([["hero", true], ["sword", false]]);
  });
});

describe("nextInspectSelection", () => {
  it("keeps the previous guid when it still exists", () => {
    expect(nextInspectSelection("hero", nodes)).toBe("hero");
  });

  it("clears the selection when the guid is gone", () => {
    expect(nextInspectSelection("missing", nodes)).toBeNull();
    expect(nextInspectSelection(null, nodes)).toBeNull();
  });
});

describe("inspectNodeName", () => {
  it.each([
    ["an engine component without a name", "RigidBodyComponent", "RigidBodyComponent", "Rigid Body"],
    ["the Game Instance", "GameInstance", "GameInstance", "Game Instance"],
    ["a named component", "Left Wheel", "MeshComponent", "Left Wheel"],
    // A project's own class keeps its name as written.
    ["a class of the project", "RegenHealth", "RegenHealth", "RegenHealth"],
  ])("names %s", (_what, label, classId, name) => {
    expect(inspectNodeName({ label, classId })).toBe(name);
  });

  it("finds an object by the name it shows", () => {
    const body: DebugInspectNode = { id: "body", kind: "component", label: "RigidBodyComponent", classId: "RigidBodyComponent", parentId: "hero", variables: {} };
    expect(flattenInspectTree([...nodes, body], new Set(), "rigid body").map((row) => row.id)).toEqual(["hero", "body"]);
  });
});
