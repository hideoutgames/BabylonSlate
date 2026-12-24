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

  it("leaves a value that was changed since, and a list whose entries moved", () => {
    const edited = {
      ...after,
      members: [
        { id: "tint", defaultValue: "green" },
        { id: "tints", defaultValue: ["red", "red", "red", "red"] },
        { id: "loadout", defaultValue: { color: "red", ammo: 9 } },
      ],
    };
    const restored = restoreDocumentChanges(edited, changes);
    expect(restored.members).toEqual([edited.members[0], edited.members[1], { id: "loadout", defaultValue: { color: "blue", ammo: 9 } }]);
  });

  it("asks before putting an element back, and restores a list the rewrite emptied", () => {
    const emptied = { nodes: [{ id: "n" }], edges: [] as Array<{ id: string }> };
    const wires = documentChanges({ ...emptied, edges: [{ id: "a" }, { id: "b" }] }, emptied);
    expect(restoreDocumentChanges(emptied, wires, (edge, slice) => slice.nodes === emptied.nodes && edge.id === "b").edges).toEqual([{ id: "b" }]);
    expect(restoreDocumentChanges(emptied, wires).edges).toEqual([{ id: "a" }, { id: "b" }]);
  });
});
