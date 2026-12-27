import { describe, expect, it } from "vitest";
import { nextMapKey, repeatedMapKeys } from "./map-default-keys";

const entries = (...keys: unknown[]) => keys.map((key) => ({ key }));

describe("Map default keys", () => {
  it("tells keys apart as the Map does: primitives by type, vectors and structures by their values", () => {
    expect([...repeatedMapKeys(entries("1", 1, "1", { x: 1, y: 2 }, { y: 2, x: 1 }))]).toEqual([2, 4]);
  });

  it("makes up a key no entry has, or gives the type's own where it cannot", () => {
    const members = { team: [{ id: "red", name: "Red" }, { id: "blue", name: "Blue" }] };
    const next = (typeId: string, keys: unknown[], typeClassId?: string) => nextMapKey({ typeId, typeClassId }, entries(...keys), members, "seed");
    expect([next("string", []), next("string", ["Key"]), next("int", []), next("float", [4, 2]), next("bool", []), next("bool", [false])])
      .toEqual(["Key", "Key_1", 0, 5, false, true]);
    expect([next("enum", ["red"], "team"), next("enum", ["red", "blue"], "team"), next("asset", ["seed"])]).toEqual(["blue", "seed", "seed"]);
  });
});
