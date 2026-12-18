import { describe, expect, it } from "vitest";
import { classIdForAssetPath } from "./asset-catalog";
import { foldNameCase, nextAssetCopyName, safeAssetFileStem, safeFolderName, uniqueAssetFileStem } from "./asset-file-name";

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
    // Letters of scripts the table does not cover stay as typed (NFC); only what is unsafe becomes `_`.
    ["日本 Level", "日本_Level"],
    ["名前", "名前"],
    ["日本", "日本"],
    ["Café 日本", "Cafe_日本"],
    ["名前:テスト/版", "名前_テスト_版"],
    ["  名前.  ", "名前"],
    ["\u30AB\u3099\u30A4\u30C8\u3099", "ガイド"],
    ["مرحبا بالعالم", "مرحبا_بالعالم"],
    ["שלום", "שלום"],
    ["हिन्दी नाम", "हिन्दी_नाम"],
    ["สวัสดี", "สวัสดี"],
    ["한국어", "한국어"],
    // Emoji and other symbols are dropped; nothing left gives a usable stem.
    ["Hero 🤖", "Hero"],
    ["🤖 Bot", "Bot"],
    ["🤖", "Asset"],
    ["★✓", "Asset"],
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
    // Transliterated input is ASCII once named.
    expect(safeAssetFileStem("é".repeat(300))).toBe("e".repeat(64));
    // Kept letters count in bytes too, with the file's suffix and room for a collision number.
    expect(safeAssetFileStem("名".repeat(100), { suffix: ".class.hasset" })).toBe("名".repeat(64));
    const wide = safeAssetFileStem("𠀀".repeat(100), { suffix: ".class.hasset" });
    expect(wide).toBe("𠀀".repeat(58));
    expect(new TextEncoder().encode(`${wide}_9999999.class.hasset`).length).toBeLessThanOrEqual(255);
  });

  it("names a folder by the same rule, falling back to Folder", () => {
    expect(["My Props", "Café", "名前 箱", "🤖", "CON"].map(safeFolderName)).toEqual(["My_Props", "Cafe", "名前_箱", "Folder", "CON_"]);
  });

  it("numbers a stem another file holds in any case, and keeps the number within the cap", () => {
    const taken = new Set(["hero", "hero_2"]);
    expect(uniqueAssetFileStem("Hero", (stem) => taken.has(stem.toLowerCase()))).toBe("Hero_3");
    expect(uniqueAssetFileStem("Café", (stem) => stem.toLowerCase() === "cafe")).toBe("Cafe_2");
    expect(uniqueAssetFileStem("🤖", (stem) => stem === "Asset")).toBe("Asset_2");
    expect(uniqueAssetFileStem("名前", (stem) => stem === "名前")).toBe("名前_2");
    const long = uniqueAssetFileStem("y".repeat(80), (stem) => stem === "y".repeat(64));
    expect(long).toBe(`${"y".repeat(62)}_2`);
    // Case folds for every script that has case, not only ASCII.
    expect(uniqueAssetFileStem("Ամառ", (stem) => foldNameCase(stem) === "ամառ")).toBe("Ամառ_2");
    expect(foldNameCase("\u30AB\u3099")).toBe("ガ");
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
    // A stem with letters outside ASCII gets an ASCII class id: its ASCII part (or `Class`) and a stable hash of the stem.
    expect(classIdForAssetPath("assets/日本_Level.class.hasset")).toBe("Level_c477a4");
    expect(classIdForAssetPath("assets/名前.class.hasset")).toBe("Class_ae08bf");
    expect(classIdForAssetPath("assets/日本.code.hasset")).toBe("Class_5ffcbe");
    expect(classIdForAssetPath("assets/🤖.class.hasset")).toBe("Asset");
  });
});
