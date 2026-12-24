import { describe, expect, it } from "vitest";
import { documentChanges, restoreDocumentChanges } from "./document-changes";

describe("documentChanges", () => {
  const before = {
    name: "Hero",
    members: [
      { id: "tint", defaultValue: "blue" },
      { id: "tints", defaultValue: ["red", "blue", "blue"] },
      { id: "loadout", defaultValue: { color: "blue", ammo: 3 } },
    ],
    edges: [{ id: "a" }, { id: "b" }, { id: "c" }],
  };
  // Blue became Red, the Structure lost its Ammo field, and wires a and b went with a pin.
  const after = {
    name: "Hero",
    members: [
      { id: "tint", defaultValue: "red" },
      { id: "tints", defaultValue: ["red", "red", "red"] },
      { id: "loadout", defaultValue: { color: "red" } },
    ],
    edges: [{ id: "c" }],
  };
  const changes = documentChanges(before, after);

  it("puts a rewritten document back as it was, sharing nothing it need not", () => {
    expect(restoreDocumentChanges(after, changes)).toEqual(before);
    // Again changes nothing: it already holds the old values.
    expect(restoreDocumentChanges(before, changes)).toBe(before);
    expect(documentChanges(before, structuredClone(before))).toEqual([]);
  });

  it("finds each value by id in a document edited since", () => {
    const edited = {
      ...after,
      members: [{ id: "new", defaultValue: "red" }, after.members[2]!, after.members[0]!],
      edges: [{ id: "c" }, { id: "d" }],
    };
    expect(restoreDocumentChanges(edited, changes)).toEqual({
      name: "Hero",
      members: [{ id: "new", defaultValue: "red" }, before.members[2], before.members[0]],
      edges: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }],
    });
  });

  it("leaves a value that was changed since", () => {
    const edited = {
      ...after,
      members: [
        { id: "tint", defaultValue: "green" },
        { id: "tints", defaultValue: "none" },
        { id: "loadout", defaultValue: { color: "red", ammo: 9 } },
      ],
    };
    const restored = restoreDocumentChanges(edited, changes);
    expect(restored.members).toEqual([edited.members[0], edited.members[1], { id: "loadout", defaultValue: { color: "blue", ammo: 9 } }]);
  });

  // Colours by letter, B for a blue the rewrite made red (r).
  it.each([
    ["an entry changed beside it", "rBB", "grr", "gBB"],
    ["the entry itself changed", "rBB", "rgr", "rgB"],
    ["one added at the end", "rBB", "rrrr", "rBBr"],
    ["one added in front", "gB", "pgr", "pgB"],
    ["one removed in front", "gpB", "pr", "pB"],
    ["entries swapped", "gB", "rg", "Bg"],
    ["equal entries swapped with another", "gBB", "rgr", "rgB"],
    ["a list rewritten by the user", "gB", "ppp", "ppp"],
  ])("finds the entries of a list without ids after %s", (_what, was, now, expected) => {
    const colours = (text: string) => [...text].map((letter) => letter === "B" ? "blue" : letter);
    const left = (text: string) => [...text].map((letter) => letter === "B" ? "r" : letter);
    const recorded = documentChanges({ list: colours(was) }, { list: left(was) });
    expect(restoreDocumentChanges({ list: [...now] }, recorded)).toEqual({ list: colours(expected) });
    // As fields of records too, beside an edit in the same record's other field.
    const records = documentChanges({ keys: colours(was).map((value) => ({ value, n: 1 })) }, { keys: left(was).map((value) => ({ value, n: 1 })) });
    expect(restoreDocumentChanges({ keys: [...now].map((value) => ({ value, n: 1 })) }, records)).toEqual({ keys: colours(expected).map((value) => ({ value, n: 1 })) });
  });

  it("puts a value back into a record of a list whose other field was edited, not into another record moved there", () => {
    const was = [{ name: "Side", value: "blue" }, { name: "Team", value: "red" }], left = [{ name: "Side", value: "red" }, { name: "Team", value: "red" }];
    const recorded = documentChanges({ keys: was }, { keys: left });
    expect(restoreDocumentChanges({ keys: [{ name: "Group", value: "red" }, left[1]] }, recorded)).toEqual({ keys: [{ name: "Group", value: "blue" }, left[1]] });
    expect(restoreDocumentChanges({ keys: [left[1], left[0]] }, recorded)).toEqual({ keys: [left[1], was[0]] });
    expect(restoreDocumentChanges({ keys: [left[1], { name: "Group", value: "red" }] }, recorded)).toEqual({ keys: [left[1], { name: "Group", value: "red" }] });
  });

  it("asks before putting an element back, and restores a list the rewrite emptied", () => {
    const emptied = { nodes: [{ id: "n" }], edges: [] as Array<{ id: string }> };
    const wires = documentChanges({ ...emptied, edges: [{ id: "a" }, { id: "b" }] }, emptied);
    expect(restoreDocumentChanges(emptied, wires, (edge, slice) => slice.nodes === emptied.nodes && edge.id === "b").edges).toEqual([{ id: "b" }]);
    expect(restoreDocumentChanges(emptied, wires).edges).toEqual([{ id: "a" }, { id: "b" }]);
  });
});
