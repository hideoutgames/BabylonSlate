import { describe, expect, it } from "vitest";
import { classIdForAssetPath } from "./asset-catalog";
import { nextAssetCopyName, safeAssetFileStem, uniqueAssetFileStem } from "./asset-file-name";

describe("asset file-name rule", () => {
  it.each([
    ["Hero", "Hero"],
    ["  Hero Ship  ", "Hero_Ship"],
    ["Hero - Ship (Copy)", "Hero_Ship_Copy"],
    ["a/b", "a_b"],
    ["_Private", "_Private"],
    ["2D Player", "2D_Player"],
    // Transliterated where Unicode or the table can.
    ["Café", "Cafe"],
    ["Ünïcødé Straße", "Unicode_Strasse"],
    ["Ærø Łódź", "AEro_Lodz"],
    ["Москва", "Moskva"],
    ["Щука ёж", "Shchuka_yozh"],
    ["Αθήνα", "Athina"],
    // Underscores for what has no transliteration; nothing left gives a usable stem.
    ["Hero 🤖", "Hero"],
    ["🤖 Bot", "Bot"],
    ["日本 Level", "Level"],
    ["名前", "Asset"],
    ["日本", "Asset"],
    ["🤖", "Asset"],
    ["", "Asset"],
    ["   ", "Asset"],
    // Leading and trailing dots and spaces never reach the file.
    [" .hidden. ", "hidden"],
    ["...", "Asset"],
    ["Later.", "Later"],
    // Windows device names.
    ["CON", "CON_"],
    ["nul", "nul_"],
    ["Com1", "Com1_"],
    ["lpt9", "lpt9_"],
    ["Console", "Console"],
  ])("names a file for %j as %j", (typed, stem) => {
    expect(safeAssetFileStem(typed)).toBe(stem);
  });

  it("caps a long name at 64 characters, so any suffix stays far below the 255-byte file name limit", () => {
    const stem = safeAssetFileStem("x".repeat(300));
    expect(stem).toBe("x".repeat(64));
    expect(new TextEncoder().encode(`${stem}_99.rendertargettexture.hasset`).length).toBeLessThan(255);
    // Multi-byte input is ASCII once named.
    expect(safeAssetFileStem("é".repeat(300))).toBe("e".repeat(64));
  });

  it("numbers a stem another file holds in any case, and keeps the number within the cap", () => {
    const taken = new Set(["hero", "hero_2"]);
    expect(uniqueAssetFileStem("Hero", (stem) => taken.has(stem.toLowerCase()))).toBe("Hero_3");
    expect(uniqueAssetFileStem("Café", (stem) => stem.toLowerCase() === "cafe")).toBe("Cafe_2");
    expect(uniqueAssetFileStem("名前", (stem) => stem === "Asset")).toBe("Asset_2");
    const long = uniqueAssetFileStem("y".repeat(80), (stem) => stem === "y".repeat(64));
    expect(long).toBe(`${"y".repeat(62)}_2`);
  });

  it("names a copy Name 2, Name 3, counting on from a trailing number", () => {
    const names = new Set(["hero", "hero 2", "boss 7"]);
    const taken = (name: string) => names.has(name.toLowerCase());
    expect(nextAssetCopyName("Hero", taken)).toBe("Hero 3");
    expect(nextAssetCopyName("Hero 2", taken)).toBe("Hero 3");
    expect(nextAssetCopyName("Boss 7", taken)).toBe("Boss 8");
    expect(nextAssetCopyName("Villain", taken)).toBe("Villain");
    expect(nextAssetCopyName("2", (name) => name === "2")).toBe("2 2");
  });

  it("derives a Class's class id from its file stem by the same rule", () => {
    expect(classIdForAssetPath("assets/Hero_Ship.class.hasset")).toBe("Hero_Ship");
    // A file named before the rule (or by hand) maps the same way.
    expect(classIdForAssetPath("assets/Hero Ship.class.hasset")).toBe("Hero_Ship");
    expect(classIdForAssetPath("assets/Café.code.hasset")).toBe("Cafe");
    expect(classIdForAssetPath("assets/名前.class.hasset")).toBe("Asset");
  });
});
