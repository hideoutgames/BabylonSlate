import { describe, expect, it } from "vitest";
import { decodeExtensionSettings, readExtensionCodeFiles } from "@haptic/assets";
import { evaluateExtensionBundle, parseColorPaletteFile, platformSymbols, type ColorPalette } from "@haptic/core";
import { EditorExtensionHost, type EditorExtensionServices, type ExtensionOpenFilesOptions, type ExtensionPickedFile } from "./editor-extension-host";
import { ensureEngineExtensionStorage } from "./engine-extensions";
import { createExtensionPalettesApi } from "./extension-palettes-api";
import { linkExtensionModules } from "./extension-modules";

const GUID = "a1e00000-0000-4000-8000-000000000004";

type Rgba = [number, number, number, number];
type Result = { ok: true; format: string; palette: { name: string; swatches: { name: string; color: Rgba }[] } } | { ok: false; error: string };
interface Formats {
  convertPaletteFile(fileName: string, bytes: Uint8Array, parse: typeof parseColorPaletteFile): Result;
}

async function bundledPaletteConverter() {
  const storage = await ensureEngineExtensionStorage();
  const settings = decodeExtensionSettings(await storage.readBinary("palette-converter/extension.json"));
  const files = await readExtensionCodeFiles(storage, "palette-converter");
  return { settings, files };
}

/** The bundled `code/formats.ts`, linked and evaluated as the editor links extension code. */
let formats: Promise<Formats> | null = null;
function loadFormats(): Promise<Formats> {
  formats ??= (async () => {
    const { files } = await bundledPaletteConverter();
    const bundle = await linkExtensionModules(files, "code/formats.ts", platformSymbols("web", { editor: true }), "editor");
    return evaluateExtensionBundle(bundle, "Palette Converter", {}, {}) as unknown as Formats;
  })();
  return formats;
}

async function convert(fileName: string, content: string | Uint8Array): Promise<Result> {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return (await loadFormats()).convertPaletteFile(fileName, bytes, parseColorPaletteFile);
}

/** A successful conversion as `[name, [[swatch name, r, g, b, a in 0–255]…]]`, so expectations are hand-checked bytes. */
async function converted(fileName: string, content: string | Uint8Array) {
  const result = await convert(fileName, content);
  if (!result.ok) throw new Error(`Expected ${fileName} to convert: ${result.error}`);
  return {
    format: result.format,
    name: result.palette.name,
    swatches: result.palette.swatches.map((swatch) => [swatch.name, ...swatch.color.map((channel) => Math.round(channel * 255))]),
  };
}

async function failure(fileName: string, content: string | Uint8Array): Promise<string> {
  const result = await convert(fileName, content);
  if (result.ok) throw new Error(`Expected ${fileName} to fail.`);
  return result.error;
}

// ---------------------------------------------------------------------------------------------------------------
// Binary fixtures, built byte by byte as the formats define them.

class ByteWriter {
  private readonly bytes: number[] = [];
  u8(...values: number[]) { this.bytes.push(...values); return this; }
  u16(value: number, littleEndian = false) {
    return littleEndian ? this.u8(value & 0xff, (value >> 8) & 0xff) : this.u8((value >> 8) & 0xff, value & 0xff);
  }
  u32(value: number, littleEndian = false) {
    const parts = [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    return this.u8(...(littleEndian ? parts.reverse() : parts));
  }
  f32(value: number) {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, value);
    return this.u8(...new Uint8Array(view.buffer));
  }
  ascii(text: string) { return this.u8(...[...text].map((char) => char.charCodeAt(0))); }
  utf16(text: string) { for (const char of text) this.u16(char.charCodeAt(0)); return this; }
  append(other: ByteWriter) { return this.u8(...other.bytes); }
  get length() { return this.bytes.length; }
  build() { return new Uint8Array(this.bytes); }
}

/** An ASE name: its length in UTF-16 units with the terminating zero, the units, the zero. */
const aseName = (name: string) => new ByteWriter().u16(name.length + 1).utf16(name).u16(0);
const aseBlock = (type: number, body: ByteWriter) => new ByteWriter().u16(type).u32(body.length).append(body);
const aseColor = (name: string, model: string, values: number[]) => {
  const body = aseName(name).ascii(model);
  for (const value of values) body.f32(value);
  return aseBlock(0x0001, body.u16(2));
};
const aseGroupStart = (name: string) => aseBlock(0xc001, aseName(name));
const aseGroupEnd = () => aseBlock(0xc002, new ByteWriter());
function ase(blocks: ByteWriter[]): Uint8Array {
  const file = new ByteWriter().ascii("ASEF").u16(1).u16(0).u32(blocks.length);
  for (const block of blocks) file.append(block);
  return file.build();
}

type AcoColor = [space: number, w: number, x: number, y: number, z: number];
function acoSection(version: 1 | 2, colors: AcoColor[], names: string[] = []): ByteWriter {
  const section = new ByteWriter().u16(version).u16(colors.length);
  colors.forEach(([space, w, x, y, z], index) => {
    section.u16(space).u16(w).u16(x).u16(y).u16(z);
    if (version === 2) section.u32(names[index]!.length + 1).utf16(names[index]!).u16(0);
  });
  return section;
}

function riffPal(colors: [number, number, number][]): Uint8Array {
  const data = new ByteWriter().u16(0x0300, true).u16(colors.length, true);
  for (const [r, g, b] of colors) data.u8(r, g, b, 0);
  return new ByteWriter().ascii("RIFF").u32(4 + 8 + data.length, true).ascii("PAL ")
    .ascii("data").u32(data.length, true).append(data).build();
}

describe("Bundled Palette Converter extension", () => {
  it("is an Experimental, Editor Only extension off by default whose commands sit in the Settings menu", async () => {
    const { settings, files } = await bundledPaletteConverter();
    expect(settings).toMatchObject({
      extensionGuid: GUID, displayName: "Palette Converter", iconKey: "Palette", category: "Colors",
      experimental: true, enabledByDefault: false, editorOnly: true, entryPoint: "index.ts",
    });
    expect(files.map((file) => file.path)).toEqual(["code/formats.ts", "index.ts"]);
    expect(settings.contributes.menus).toEqual([
      { menu: "settings", command: "import-palette" },
      { menu: "settings", command: "convert-palette" },
    ]);
  });

  /** The extension activated on a host whose picker returns `picked`, over an in-memory project's palettes. */
  async function activated(picked: ExtensionPickedFile[]) {
    const { settings, files } = await bundledPaletteConverter();
    let palettes: ColorPalette[] = [{ id: "existing", name: "Sunset", swatches: [] }];
    const opened: (ExtensionOpenFilesOptions | undefined)[] = [];
    const saved: { name: string; data: string | Uint8Array; type?: string }[] = [];
    const writes: ColorPalette[][] = [];
    const logged: string[] = [];
    // A Palette Converter needs no assets, code or materials.
    const services: Pick<EditorExtensionServices, "files" | "palettes" | "log"> = {
      files: {
        open: async (options) => { opened.push(options); return picked; },
        save: async (name, data, type) => { saved.push({ name, data, type }); return "saved"; },
      },
      palettes: createExtensionPalettesApi(() => ({ read: () => palettes, write: (next) => { writes.push(next); palettes = next; } })),
      log: (_id, message) => { logged.push(message); },
    };
    const host = new EditorExtensionHost(services as EditorExtensionServices);
    expect(await host.activate({ id: GUID, entry: settings.entryPoint, files })).toBe(true);
    return { host, opened, saved, writes, logged, palettes: () => palettes };
  }

  const gpl = new TextEncoder().encode("GIMP Palette\nName: Sunset\n#\n255 128 0\tOrange\n0 0 0\n");

  it("imports every picked file it can read as one palette each, and names the files it could not read", async () => {
    const { host, opened, writes, logged, palettes } = await activated([
      { name: "sunset.gpl", bytes: gpl },
      { name: "broken.ase", bytes: new TextEncoder().encode("not a swatch file") },
      { name: "pico.hex", bytes: new TextEncoder().encode("ff004d\n29adff\n") },
    ]);
    const message = await host.run(GUID, "import-palette");

    expect(opened).toEqual([{ extensions: [".gpl", ".hex", ".txt", ".ase", ".aco", ".pal", ".hpalette"], multiple: true }]);
    // The file's own name was taken, so the project kept both.
    expect(message).toBe([
      'Added palette "Sunset 2" with 2 colors.',
      '"broken.ase" was not added. The file does not start with ASEF, so it is not an Adobe Swatch Exchange file.',
      'Added palette "pico" with 2 colors.',
    ].join("\n"));
    expect(logged).toEqual(message!.split("\n"));
    // One Project Settings change per added palette, and nothing for the unreadable file.
    expect(writes).toHaveLength(2);
    expect(palettes().map((palette) => [palette.name, palette.swatches.map((swatch) => swatch.name)])).toEqual([
      ["Sunset", []], ["Sunset 2", ["Orange", "Color"]], ["pico", ["Color", "Color 2"]],
    ]);
    expect(palettes()[1]!.swatches[0]!.color).toEqual([1, 128 / 255, 0, 1]);
  });

  it("fails without adding anything when no picked file is a palette, and does nothing when the picker is cancelled", async () => {
    const unreadable = await activated([{ name: "notes.md", bytes: new TextEncoder().encode("Shopping list") }]);
    await expect(unreadable.host.run(GUID, "import-palette")).rejects.toThrow(/^"notes\.md" was not added\. Palette Converter reads GIMP/);
    expect(unreadable.writes).toEqual([]);

    const cancelled = await activated([]);
    expect(await cancelled.host.run(GUID, "import-palette")).toBeUndefined();
    expect(cancelled.writes).toEqual([]);
  });

  it("converts one picked file to .hpalette text named after the palette, without changing the project", async () => {
    const { host, opened, saved, writes } = await activated([{ name: "sunset.gpl", bytes: gpl }]);
    expect(await host.run(GUID, "convert-palette")).toBe('Saved "Sunset.hpalette" with 2 colors.');
    expect(opened).toEqual([{ extensions: [".gpl", ".hex", ".txt", ".ase", ".aco", ".pal", ".hpalette"], multiple: false }]);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ name: "Sunset.hpalette", type: "application/json" });
    expect(parseColorPaletteFile(saved[0]!.data as string)).toEqual({ ok: true, palette: {
      name: "Sunset", swatches: [{ name: "Orange", color: [1, 128 / 255, 0, 1] }, { name: "", color: [0, 0, 0, 1] }],
    } });
    expect(writes).toEqual([]);
  });

  it("reports a file it cannot convert and saves nothing", async () => {
    const { host, saved } = await activated([{ name: "odd.aco", bytes: acoSection(1, [[3, 0, 0, 0, 0]]).build() }]);
    await expect(host.run(GUID, "convert-palette")).rejects.toThrow(
      '"odd.aco" was not converted. Color 1 uses the Pantone color space (3), which Palette Converter does not support.');
    expect(saved).toEqual([]);
  });
});

describe("Palette Converter formats", () => {
  it("reads GIMP palettes: name, comments, Columns, tab and space separated rows, names with spaces, and Untitled as no name", async () => {
    expect(await converted("ignored.gpl", [
      "GIMP Palette", "Name: Desert Dusk", "Columns: 4", "# a comment", "",
      "255   0   0\tRed", "  0 128 255\tSky Blue", " 10  20  30", "1 2 3 Untitled",
    ].join("\r\n"))).toEqual({
      format: "gpl",
      name: "Desert Dusk",
      swatches: [["Red", 255, 0, 0, 255], ["Sky Blue", 0, 128, 255, 255], ["", 10, 20, 30, 255], ["", 1, 2, 3, 255]],
    });
  });

  it("reads Aseprite's RGBA GIMP palettes with their alpha column, and names the palette after the file without Name", async () => {
    expect(await converted("ghosts.gpl", "GIMP Palette\nChannels: RGBA\n255 0 0 128 Half Red\n0 0 0 0\n")).toEqual({
      format: "gpl", name: "ghosts", swatches: [["Half Red", 255, 0, 0, 128], ["", 0, 0, 0, 0]],
    });
  });

  it("refuses malformed GIMP palettes with the line at fault", async () => {
    expect(await failure("a.gpl", "GIMP Palette\n255 0 Red\n")).toBe("Line 2 is not a color: it needs red, green and blue from 0 to 255.");
    expect(await failure("a.gpl", "JASC\n1 2 3\n")).toBe('The file does not start with "GIMP Palette", so it is not a GIMP palette.');
    expect(await failure("a.gpl", "GIMP Palette\nChannels: CMYK\n")).toBe('Line 2 names the channels "CMYK"; GIMP palettes use RGB or RGBA.');
    expect(await failure("a.gpl", "GIMP Palette\nName: Empty\n")).toBe("The file has no colors.");
  });

  it("reads hex lists with and without # and alpha, ignoring blank lines and ;, // and # comments", async () => {
    expect(await converted("sweetie-16.hex", "; Lospec\n// exported\n# note\n#\n\nff0000\n#00FF00\n0000ff80\n")).toEqual({
      format: "hex", name: "sweetie-16", swatches: [["", 255, 0, 0, 255], ["", 0, 255, 0, 255], ["", 0, 0, 255, 128]],
    });
    expect(await failure("short.txt", "ff0000\nff00\n")).toBe('Line 2 is not a hex color such as ff8800: "ff00".');
  });

  it("reads Paint.NET palettes as aarrggbb with the name from their comments", async () => {
    expect(await converted("pico.txt", ";paint.net Palette File\n;Palette Name: PICO-8\n;Colors: 2\nFF1D2B53\n80FF004D\n")).toEqual({
      format: "paintNet", name: "PICO-8", swatches: [["", 29, 43, 83, 255], ["", 255, 0, 77, 128]],
    });
  });

  it("reads Adobe Swatch Exchange RGB, Gray, CMYK and LAB colours, naming the palette after its only group", async () => {
    const file = ase([
      aseGroupStart("Brand"),
      aseColor("Ink", "RGB ", [0.2, 0.4, 0.6]),
      aseColor("Paper", "Gray", [1]),
      aseColor("Cyan", "CMYK", [1, 0, 0, 0]),
      // L 50 %, neutral: Y = (66 / 116)³ = 0.18419, which sRGB encodes as 0.4663.
      aseColor("Mid", "LAB ", [0.5, 0, 0]),
      aseColor("", "RGB ", [1.5, -0.2, 0.5]),
      aseGroupEnd(),
    ]);
    expect(await converted("brand.ase", file)).toEqual({
      format: "ase",
      name: "Brand",
      swatches: [
        ["Ink", 51, 102, 153, 255], ["Paper", 255, 255, 255, 255], ["Cyan", 0, 255, 255, 255],
        ["Mid", 119, 119, 119, 255], ["", 255, 0, 128, 255],
      ],
    });
  });

  it("names an ASE palette after the file when it has several groups or none, keeping each swatch's name", async () => {
    const file = ase([
      aseColor("Loose", "RGB ", [1, 0, 0]),
      aseGroupStart("Warm"), aseColor("Sun", "RGB ", [1, 1, 0]), aseGroupEnd(),
      aseGroupStart("Cool"), aseColor("Sea", "RGB ", [0, 0, 1]), aseGroupEnd(),
    ]);
    expect(await converted("Seasons.ase", file)).toMatchObject({
      name: "Seasons", swatches: [["Loose", 255, 0, 0, 255], ["Sun", 255, 255, 0, 255], ["Sea", 0, 0, 255, 255]],
    });
    expect((await converted("Plain.ase", ase([aseColor("Red", "RGB ", [1, 0, 0])]))).name).toBe("Plain");
  });

  it("refuses ASE files with an unknown colour model or that end early", async () => {
    expect(await failure("a.ase", ase([aseColor("Odd", "XYZ ", [0, 0, 0])])))
      .toBe('Color 1 uses the "XYZ" color model, which Palette Converter does not read.');
    const file = ase([aseColor("Red", "RGB ", [1, 0, 0])]);
    expect(await failure("a.ase", file.subarray(0, file.length - 6))).toBe("The Adobe Swatch Exchange file ends before its last color.");
  });

  it("reads Adobe Color files, preferring the named version 2 section over version 1", async () => {
    const colors: AcoColor[] = [
      [0, 65535, 0, 0, 0],
      // Hue 120° (65535 / 3), full saturation and brightness.
      [1, 21845, 65535, 65535, 0],
      // 0 is full ink: full cyan, no magenta, yellow or black.
      [2, 0, 65535, 65535, 65535],
      [7, 5000, 0, 0, 0],
      // 2500 of 10000 is a quarter of the way to black.
      [8, 2500, 0, 0, 0],
    ];
    const both = new ByteWriter().append(acoSection(1, colors))
      .append(acoSection(2, colors, ["Red", "Green", "Cyan", "Mid", "Light"])).build();
    expect(await converted("swatches.aco", both)).toEqual({
      format: "aco",
      name: "swatches",
      swatches: [
        ["Red", 255, 0, 0, 255], ["Green", 0, 255, 0, 255], ["Cyan", 0, 255, 255, 255],
        ["Mid", 119, 119, 119, 255], ["Light", 191, 191, 191, 255],
      ],
    });
    expect((await converted("v1.aco", acoSection(1, colors).build())).swatches.map((swatch) => swatch[0])).toEqual(["", "", "", "", ""]);
  });

  it("names an unsupported Adobe Color colour space and refuses files that end early", async () => {
    expect(await failure("a.aco", acoSection(1, [[0, 0, 0, 0, 0], [42, 0, 0, 0, 0]]).build()))
      .toBe("Color 2 uses the color space 42, which Palette Converter does not support.");
    expect(await failure("a.aco", acoSection(1, [[0, 0, 0, 0, 0]]).build().subarray(0, 8)))
      .toBe("The Adobe Color file ends before its last color.");
  });

  it("reads JASC and RIFF .pal files and refuses a JASC file with fewer colours than it declares", async () => {
    expect(await converted("dawn.pal", "JASC-PAL\r\n0100\r\n2\r\n255 0 0\r\n0 0 255\r\n")).toEqual({
      format: "jasc", name: "dawn", swatches: [["", 255, 0, 0, 255], ["", 0, 0, 255, 255]],
    });
    expect(await failure("dawn.pal", "JASC-PAL\n0100\n3\n255 0 0\n0 0 255\n")).toBe("The JASC palette says it has 3 colors but lists 2.");
    expect(await converted("windows.pal", riffPal([[255, 128, 0], [1, 2, 3]]))).toEqual({
      format: "riff", name: "windows", swatches: [["", 255, 128, 0, 255], ["", 1, 2, 3, 255]],
    });
  });

  it("passes .hpalette files through the editor's reader, naming an unnamed one after the file", async () => {
    const text = JSON.stringify({ kind: "colorPalette", formatVersion: 1, name: "", swatches: [{ name: "Sky", color: "#3366ccff" }] });
    expect(await converted("Sky Tones.hpalette", text)).toEqual({ format: "hpalette", name: "Sky Tones", swatches: [["Sky", 51, 102, 204, 255]] });
    expect(await failure("bad.hpalette", "{ nope")).toBe("The file is not a Haptic palette: it is not valid JSON.");
  });

  it("detects the format by content before the file extension", async () => {
    expect((await converted("palette.txt", "GIMP Palette\n1 2 3\n")).format).toBe("gpl");
    // Saved by an editor that writes a byte order mark.
    expect((await converted("marked.txt", `${String.fromCharCode(0xfeff)}JASC-PAL\n0100\n1\n1 2 3\n`)).format).toBe("jasc");
    expect((await converted("swatches.pal", ase([aseColor("Red", "RGB ", [1, 0, 0])]))).format).toBe("ase");
    expect((await converted("export.hex", acoSection(1, [[0, 0, 0, 0, 0]]).build())).format).toBe("aco");
    expect((await converted("list", "abcdef\n")).format).toBe("hex");
  });

  it("refuses files that are no palette, are empty, or hold more than 4096 colours", async () => {
    expect(await failure("notes.md", "Shopping list")).toMatch(/^Palette Converter reads GIMP \(\.gpl\), hex list/);
    expect(await failure("empty.hex", "")).toBe("The file has no colors.");
    const tooMany = `${Array.from({ length: 4097 }, () => "112233").join("\n")}\n`;
    expect(await failure("huge.hex", tooMany)).toBe("The file has more than 4096 colors, the most Palette Converter reads from one file.");
    expect((await converted("full.hex", Array.from({ length: 4096 }, () => "112233").join("\n"))).swatches).toHaveLength(4096);
    expect(await failure("huge.aco", acoSection(1, []).build().map((byte, index) => (index === 2 ? 0x10 : index === 3 ? 0x01 : byte))))
      .toBe("The file has more than 4096 colors, the most Palette Converter reads from one file.");
  });
});
