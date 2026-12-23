import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readProjectArchive } from "./project-import";

const text = (value: string) => new TextEncoder().encode(value);

describe("readProjectArchive", () => {
  it("reads a project folder compressed by macOS Finder, without its metadata", () => {
    const files = readProjectArchive(zipSync({
      "Garden/project.json": text("{}"),
      "Garden/assets/Main.scene.hasset": text("scene"),
      "__MACOSX/Garden/._project.json": text("fork"),
      "__MACOSX/._Garden": text("fork"),
    }));
    expect(files.map((file) => file.path).sort()).toEqual(["assets/Main.scene.hasset", "project.json"]);
  });
});
