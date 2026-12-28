import { describe, expect, it, vi } from "vitest";
import { classIdForAssetPath } from "./asset-catalog";
import {
  caseOnlyNameMessage, exportFileStem, foldNameCase, nextAssetCopyName, portableNameProblem, portablePathError, portablePathProblem,
  safeAssetFileStem, safeFolderName, safeProjectFolderName, uniqueAssetFileStem,
} from "./asset-file-name";

describe("exportFileStem", () => {
  it.each([
    ["Sum Sprint", "Sum_Sprint"],
    ["Doom: Remake", "Doom_Remake"],
    ["What Now?", "What_Now"],
    ["AC/DC \\ <Live> | \"Loud\" *", "ACDC_Live_Loud"],
    ["Line\nBreak\tTab", "LineBreakTab"],
    ["Café 日本", "Café_日本"],
    ["To Be Continued...", "To_Be_Continued"],
    ["???", "Game"],
    ["..", "Game"],
  ])("starts the file exported from %j with %j", (name, stem) => {
    expect(exportFileStem(name, "-Web.zip")).toBe(stem);
  });

  it("leaves room for the suffix in a file name of at most 255 bytes, never cutting a character", () => {
    expect(exportFileStem("x".repeat(400), "-Web.zip")).toBe("x".repeat(247));
    expect(exportFileStem("日".repeat(400), "-Web.zip")).toBe("日".repeat(82));
  });
});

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

  // A class id is read off every Class's path on each catalog walk (Play preparation, pickers, the Scene Viewport's
  // asset key), thousands of times per Play start.
  it("reads the class id of a stem the editor wrote without running the naming rule", () => {
    const normalize = vi.spyOn(String.prototype, "normalize");
    const encode = vi.spyOn(TextEncoder.prototype, "encode");
    try {
      expect(classIdForAssetPath("assets/FeatureTest/Scripting/FT_ScriptSpinner.class.hasset")).toBe("FT_ScriptSpinner");
      expect(normalize).not.toHaveBeenCalled();
      expect(encode).not.toHaveBeenCalled();
    } finally {
      normalize.mockRestore();
      encode.mockRestore();
    }
    // The shortcut keeps the limits: a reserved name, one past the cap, and one a long suffix leaves no room for.
    expect(safeAssetFileStem("CON")).toBe("CON_");
    expect(safeAssetFileStem("y".repeat(65))).toBe("y".repeat(64));
    expect(safeAssetFileStem("abcdefgh", { suffix: "s".repeat(243) })).toBe("abcd");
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
    // A timestamp is not a copy number: past 2^53, counting on from one never ends.
    expect(nextAssetCopyName("Shot 20231225123456789", (name) => name === "Shot 20231225123456789")).toBe("Shot 20231225123456789 2");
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

describe("portable (Windows) name and path rule", () => {
  it.each([
    ["Hero.png", null],
    ["日本_Level.scene.hasset", null],
    ["Con_.png", null],
    ["CONSOLE.png", null],
    ["COMPASS", null],
    ["LPT", null],
    [".gitignore", null],
    ["a:b", "characters"],
    ["a<b", "characters"],
    ["a>b", "characters"],
    ['a"b', "characters"],
    ["a|b", "characters"],
    ["a?b", "characters"],
    ["a*b", "characters"],
    ["a\\b", "characters"],
    ["a\u0001b", "characters"],
    ["a\u001fb", "characters"],
    ["CON", "reserved"],
    ["con", "reserved"],
    ["Nul.txt", "reserved"],
    ["aux.tar.gz", "reserved"],
    ["PRN .png", "reserved"],
    ["COM1", "reserved"],
    ["com9.hasset", "reserved"],
    ["LPT1", "reserved"],
    ["lpt9.png", "reserved"],
    ["Hero.", "trailing"],
    ["Hero ", "trailing"],
    ["CON.", "trailing"],
    ["x".repeat(255), null],
    ["x".repeat(256), "name-length"],
    // UTF-16 units, as Windows counts: an emoji is two.
    ["😀".repeat(127) + "x", null],
    ["😀".repeat(128), "name-length"],
  ])("%j is %j", (name, problem) => {
    expect(portableNameProblem(name)).toBe(problem);
  });

  it("allows a project path of 160 UTF-16 units and refuses 161, naming the length", () => {
    const at = (length: number) => `assets/${"a".repeat(length - "assets/".length - ".hasset".length)}.hasset`;
    expect(at(160)).toHaveLength(160);
    expect(portablePathProblem(at(160))).toBeNull();
    expect(portablePathProblem(at(161))).toEqual({ kind: "path-length", length: 161 });
    expect(portablePathError(at(161))).toBe(
      `The path ${at(161)} would be 161 characters long. Project paths stay within 160 characters so the project opens on Windows. Choose a shorter name, or a folder nearer the top of the project.`,
    );
    // Counted in UTF-16 units, not bytes: 150 accented letters are 150, not 300.
    expect(portablePathProblem(`assets/${"é".repeat(150)}`)).toBeNull();
  });

  it("reports the first bad name of a path before its length, and names it", () => {
    expect(portablePathProblem(`assets/CON/${"a".repeat(200)}`)).toEqual({ kind: "reserved", name: "CON" });
    expect(portablePathError("assets/Props./Rock.hasset")).toBe(
      'The name "Props." ends with a period or a space, which Windows drops. Remove it from the end of the name.',
    );
    expect(portablePathError("assets/a:b.png")).toContain('The name "a:b.png" holds a character Windows does not allow');
    expect(portablePathError("assets/lpt1.png")).toContain('The name "lpt1.png" is a device name Windows reserves');
  });

  it("says which sibling a case-only name clashes with and why that counts", () => {
    expect(caseOnlyNameMessage("file", "hero.png")).toBe('A file named "hero.png" already exists here. Names that differ only by letter case cannot share a folder.');
    expect(caseOnlyNameMessage("asset", "Hero")).toBe('An asset named "Hero" already exists here. Names that differ only by letter case cannot share a folder.');
  });

  it("folds case in every cased script after NFC, so a decomposed and a composed name clash", () => {
    expect(foldNameCase("Ärger")).toBe(foldNameCase("a\u0308rger".toUpperCase()));
    expect(foldNameCase("ΣΟΦΙΑ")).toBe(foldNameCase("σοφια"));
    expect(foldNameCase("Ամառ")).toBe(foldNameCase("ամառ"));
  });
});

describe("safeProjectFolderName", () => {
  it.each([
    // What a project's folder keeps as typed.
    ["My Game", "My Game"],
    ["  Hero  ", "Hero"],
    ["Café 日本 🤖", "Café 日本 🤖"],
    ["COMPASS", "COMPASS"],
    ["v1.2", "v1.2"],
    // Characters Windows refuses, periods and spaces at the end.
    ["Who?", "Who"],
    ["A/B: C", "A_B_C"],
    ["Ends. . ", "Ends"],
    ["..", "Project"],
    ["???", "Project"],
    ["   ", ""],
    // Device names, in any letter case and with any extension.
    ["CON", "CON_"], ["prn", "prn_"], ["Aux", "Aux_"], ["NUL", "NUL_"], ["com1", "com1_"], ["COM9", "COM9_"], ["LPT1", "LPT1_"], ["lpt9", "lpt9_"],
    ["nul.game", "nul_.game"],
    ["Con?", "Con_"],
  ])("%j gives %j", (name, folder) => {
    expect(safeProjectFolderName(name)).toBe(folder);
    if (folder) expect(portableNameProblem(folder)).toBeNull();
  });

  it("stays within the longest name a disk keeps", () => {
    expect(new TextEncoder().encode(safeProjectFolderName("日".repeat(300))).byteLength).toBeLessThanOrEqual(255);
  });

  it("gives every reserved name a file stem and an export name Windows can hold", () => {
    const names = ["CON", "PRN", "AUX", "NUL", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((index) => [`COM${index}`, `LPT${index}`])];
    for (const name of names.flatMap((entry) => [entry, entry.toLowerCase(), `${entry} `, `${entry}.`, `${entry}.png`])) {
      expect(portableNameProblem(`${safeAssetFileStem(name)}.class.hasset`), name).toBeNull();
      expect(portableNameProblem(safeFolderName(name)), name).toBeNull();
      expect(portableNameProblem(`${exportFileStem(name, ".zip")}.zip`), name).toBeNull();
    }
  });
});
