import { describe, expect, it } from "vitest";
import {
  assetRowIdentity,
  classRowIdentity,
} from "./picker-identity";

describe("assetRowIdentity", () => {
  it("maps an asset to picker button fields", () => {
    expect(assetRowIdentity({ name: "Boss.Phase", type: "Scene" })).toEqual({
      displayLabel: "Boss.Phase",
      displayType: "Scene",
      visual: { assetType: "Scene" },
    });
    // The type as the picker's own rows name it, not its stored id.
    expect(assetRowIdentity({ name: "Master", type: "AudioMixer" }).displayType).toBe("Audio Mixer");
    expect(assetRowIdentity(undefined)).toEqual({});
  });
});

describe("classRowIdentity", () => {
  it("maps a class entry to picker button fields", () => {
    expect(classRowIdentity({ id: "Hero", name: "Hero" })).toEqual({
      displayLabel: "Hero",
      displayType: "Class",
      visual: { classId: "Hero", family: "class" },
    });
    expect(classRowIdentity(undefined, "Object")).toEqual({
      displayLabel: "Object",
      displayType: "Class",
      visual: { classId: "Object", family: "class" },
    });
    expect(classRowIdentity(undefined)).toEqual({});
  });
});
