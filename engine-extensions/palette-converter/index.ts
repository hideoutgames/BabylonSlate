// Palette Converter's editor entry: imports GIMP, hex list, Adobe and .pal palettes into the project, or saves them as .hpalette.
import { convertPaletteFile, PALETTE_FILE_EXTENSIONS, type HpaletteParser, type Palette } from "./code/formats";

interface PickedFile {
  name: string;
  bytes: Uint8Array;
}

interface Api {
  files: {
    open(options: { extensions?: string[]; multiple?: boolean }): Promise<PickedFile[]>;
    save(name: string, data: string | Uint8Array, type?: string): Promise<"downloaded" | "saved" | "shared" | "cancelled">;
  };
  palettes: {
    list(): { id: string; name: string; swatches: unknown[] }[];
    add(palette: Palette): string;
    serialize(palette: Palette): string;
    parse: HpaletteParser;
  };
  registerCommand(command: {
    id: string;
    title: string;
    description?: string;
    execute(): Promise<string | void>;
  }): () => void;
  log(message: string): void;
}

const colors = (count: number) => `${count} ${count === 1 ? "color" : "colors"}`;

/** A file name from a palette name: characters file systems refuse become spaces. */
function fileNameFor(name: string): string {
  const safe = [...name].map((char) => (char.charCodeAt(0) < 0x20 || "\\/:<>\"|?*".includes(char) ? " " : char)).join("");
  return `${safe.replace(/\s+/g, " ").trim() || "Palette"}.hpalette`;
}

export function activate(api: Api) {
  api.registerCommand({
    id: "import-palette",
    title: "Import Palette File…",
    description: "Adds palettes from GIMP, hex list, Adobe, JASC, RIFF or Haptic palette files to this project's Color Palettes.",
    async execute() {
      const files = await api.files.open({ extensions: PALETTE_FILE_EXTENSIONS, multiple: true });
      if (files.length === 0) return;
      const lines: string[] = [];
      let added = 0;
      for (const file of files) {
        const result = convertPaletteFile(file.name, file.bytes, api.palettes.parse);
        if (!result.ok) {
          lines.push(`"${file.name}" was not added. ${result.error}`);
          continue;
        }
        const id = api.palettes.add(result.palette);
        // The project may have renamed it to keep palette names unique.
        const name = api.palettes.list().find((palette) => palette.id === id)?.name ?? result.palette.name;
        lines.push(`Added palette "${name}" with ${colors(result.palette.swatches.length)}.`);
        added += 1;
      }
      for (const line of lines) api.log(line);
      if (added === 0) throw new Error(lines.join("\n"));
      return lines.join("\n");
    },
  });

  api.registerCommand({
    id: "convert-palette",
    title: "Convert Palette File To .hpalette…",
    description: "Saves a GIMP, hex list, Adobe, JASC or RIFF palette file as a Haptic .hpalette file without changing this project.",
    async execute() {
      const [file] = await api.files.open({ extensions: PALETTE_FILE_EXTENSIONS });
      if (!file) return;
      const result = convertPaletteFile(file.name, file.bytes, api.palettes.parse);
      if (!result.ok) throw new Error(`"${file.name}" was not converted. ${result.error}`);
      const fileName = fileNameFor(result.palette.name);
      const saved = await api.files.save(fileName, api.palettes.serialize(result.palette), "application/json");
      if (saved === "cancelled") return;
      const message = saved === "downloaded"
        ? `"${fileName}" with ${colors(result.palette.swatches.length)} downloaded. Check your downloads.`
        : `Saved "${fileName}" with ${colors(result.palette.swatches.length)}.`;
      api.log(message);
      return message;
    },
  });
}
