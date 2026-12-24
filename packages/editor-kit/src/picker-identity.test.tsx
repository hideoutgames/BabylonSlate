import { describe, expect, it } from "vitest";
import {
  assetRowIdentity,
  classRowIdentity,
  typeAssetRowIdentity,
  unresolvedPickerLabel,
} from "./picker-identity";

describe("a picked asset that is gone", () => {
  const guid = "3f0c1b9a-7d52-4c1e-9f6e-0a8b2c4d6e8f";

  it("reads as Missing Asset, never as its guid, while a class or engine id keeps its name", () => {
    expect(unresolvedPickerLabel(guid)).toBe("Missing Asset");
    expect(unresolvedPickerLabel("engine:FloatRange")).toBe("engine:FloatRange");
    expect(unresolvedPickerLabel("Hero")).toBe("Hero");
  });

  it("keeps the kind of a type row's Enum or Structure", () => {
    expect(typeAssetRowIdentity(undefined, guid, "Enum")).toMatchObject({ displayLabel: "Missing Asset", displayType: "Enum" });
    expect(typeAssetRowIdentity({ name: "Mood", type: "Enum" }, guid, "Enum")).toMatchObject({ displayLabel: "Mood" });
    expect(typeAssetRowIdentity(undefined, "", "Enum")).toEqual({});
  });
});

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
