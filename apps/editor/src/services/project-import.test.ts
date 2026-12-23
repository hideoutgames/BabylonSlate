import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { readProjectArchive } from "./project-import";

const text = (value: string) => new TextEncoder().encode(value);

/** `archive` as macOS Finder writes it: UTF-8 names without the flag that says so. */
function withoutUtf8Flag(archive: Uint8Array): Uint8Array {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  for (let offset = 0; offset + 4 <= archive.length; offset++) {
    const signature = view.getUint32(offset, true);
    const flags = signature === 0x04034b50 ? offset + 6 : signature === 0x02014b50 ? offset + 8 : -1;
    if (flags >= 0) view.setUint16(flags, view.getUint16(flags, true) & ~0x800, true);
  }
  return archive;
}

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

  it("reads names a ZIP does not mark as UTF-8", () => {
    const names = ["assets/Größe.hasset", "assets/木.hasset"];
    const files = Object.fromEntries(["project.json", ...names].map((name) => [name, text("{}")]));
    for (const archive of [zipSync(files), withoutUtf8Flag(zipSync(files))]) {
      expect(readProjectArchive(archive).map((file) => file.path).sort()).toEqual([...names, "project.json"].sort());
    }
  });
});
