import { describe, expect, it } from "vitest";
import { changedPathsMergeKey } from "./changed-paths";

describe("changedPathsMergeKey", () => {
  const doc = { name: "Rock", roughness: 0.5, layers: [{ tint: [1, 1, 1], scale: 1 }, { tint: [0, 0, 0], scale: 2 }] };
  const key = (to: unknown, from: unknown = doc) => changedPathsMergeKey("asset", from, to);

  it("gives every sample of one field's drag the same key, and another field another key", () => {
    const roughness = key({ ...doc, roughness: 0.6 });
    expect(roughness).toBeDefined();
    expect(key({ ...doc, roughness: 0.9 }, { ...doc, roughness: 0.6 })).toBe(roughness);
    expect(key({ ...doc, name: "Stone" })).not.toBe(roughness);
    // A deep field of one list item is not the same field on another item.
    const firstScale = key({ ...doc, layers: [{ ...doc.layers[0]!, scale: 3 }, doc.layers[1]!] });
    const secondScale = key({ ...doc, layers: [doc.layers[0]!, { ...doc.layers[1]!, scale: 3 }] });
    expect(firstScale).toBeDefined();
    expect(firstScale).not.toBe(secondScale);
  });

  it("keys a field first set the same as its later samples", () => {
    const bare = { name: "Rock" };
    expect(key({ name: "Rock", roughness: 0.4 }, bare)).toBe(key({ name: "Rock", roughness: 0.7 }, { name: "Rock", roughness: 0.4 }));
  });

  it.each([
    ["nothing changed", { ...doc }],
    ["an item was added", { ...doc, layers: [...doc.layers, { tint: [1, 0, 0], scale: 1 }] }],
    ["an item was removed", { ...doc, layers: [doc.layers[0]!] }],
  ])("gives no key when %s", (_case, to) => {
    expect(key(to)).toBeUndefined();
  });

  it("gives no key when the whole value is set or cleared", () => {
    expect(changedPathsMergeKey("members", undefined, [{ id: "speed" }])).toBeUndefined();
    expect(changedPathsMergeKey("members", [{ id: "speed" }], undefined)).toBeUndefined();
  });

  it("gives no key to an edit of more fields than one gesture edits", () => {
    const wide = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`f${index}`, 0]));
    const allChanged = Object.fromEntries(Object.keys(wide).map((field) => [field, 1]));
    expect(changedPathsMergeKey("asset", wide, allChanged)).toBeUndefined();
  });
});
