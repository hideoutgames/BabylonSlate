import { describe, expect, it } from "vitest";
import { projectPathDiagnostics } from "./project-path-diagnostics";

const rows = (paths: string[]) => projectPathDiagnostics(paths).map(({ code, assetGuid, severity }) => [code, assetGuid, severity]);

describe("project path diagnostics", () => {
  it("reports nothing for a project whose paths work everywhere", () => {
    expect(projectPathDiagnostics(["assets/Hero.class.hasset", "assets/Textures/hero.png", "assets/日本/Level.scene.hasset"])).toEqual([]);
  });

  it("warns once per group of names in one folder that differ only by letter case, files and folders alike", () => {
    expect(rows([
      "assets/Textures/hero.png",
      "assets/Textures/Hero.png",
      "assets/Textures/HERO.png",
      // Same name in another folder: no clash.
      "assets/Other/hero.png",
      // Folders clash through the files they hold.
      "assets/Props/Rock.hasset",
      "assets/props/Tree.hasset",
      // Non-ASCII letters fold too, composed (NFC) or not.
      "assets/Ärger.png",
      "assets/a\u0308rger.png",
    ])).toEqual([
      ["path.case_collision", "assets/Props", "warning"],
      ["path.case_collision", "assets/Textures/HERO.png", "warning"],
      ["path.case_collision", "assets/a\u0308rger.png", "warning"],
    ]);
    const [, textures] = projectPathDiagnostics(["assets/Textures/hero.png", "assets/Textures/Hero.png", "assets/Props/a", "assets/props/b"]);
    expect(textures!.message).toBe(
      '"Hero.png", "hero.png" in assets/Textures differ only by letter case, so they are one name on Windows, macOS and iOS and only one would survive a copy there. Rename all but one.',
    );
  });

  it("warns for each name Windows does not allow, folders included", () => {
    expect(rows([
      "assets/CON/Rock.hasset",
      "assets/Props./Tree.hasset",
      "assets/a:b.png",
      "assets/nul.txt",
      "assets/Leaf.png ",
    ])).toEqual([
      ["path.windows_name", "assets/CON", "warning"],
      ["path.windows_name", "assets/Leaf.png ", "warning"],
      ["path.windows_name", "assets/Props.", "warning"],
      ["path.windows_name", "assets/a:b.png", "warning"],
      ["path.windows_name", "assets/nul.txt", "warning"],
    ]);
    expect(projectPathDiagnostics(["assets/CON/Rock.hasset"])[0]!.message).toBe(
      'assets/CON: The name "CON" is a device name Windows reserves (CON, PRN, AUX, NUL, COM1 to COM9, LPT1 to LPT9). Choose another name.',
    );
  });

  it("warns for the shortest path over 160 characters only, not for everything under it", () => {
    const at160 = `assets/${"a".repeat(160 - "assets/".length)}`;
    const folder = `assets/${"b".repeat(161 - "assets/".length)}`;
    expect(rows([at160, `${folder}/One.png`, `${folder}/Two.png`])).toEqual([
      ["path.too_long", folder, "warning"],
    ]);
    expect(projectPathDiagnostics([`${folder}/One.png`])[0]!.message).toBe(
      `The path ${folder} is 161 characters long, over the 160 that keep the project usable on Windows. Rename it, or move it nearer the top of the project.`,
    );
  });
});
