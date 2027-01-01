import { importAudio } from "./audio";
import { importHasset } from "./hasset";
import { importFont, isMsdfAtlasPng } from "./font";
import { importImage } from "./image";
import { importEnvironmentTexture, importRadianceEnvironmentTexture } from "./environment";
import { importModel } from "./model";
import type { ImportOptions, ImportResult, Importer } from "./types";
import { extensionOf } from "./util";

const IMPORTERS_BY_EXTENSION: Record<string, Importer> = {
  png: importImage,
  jpg: importImage,
  jpeg: importImage,
  webp: importImage,
  gif: importImage,
  env: importEnvironmentTexture,
  dds: importEnvironmentTexture,
  hdr: importRadianceEnvironmentTexture,
  glb: importModel,
  gltf: importModel,
  mp3: importAudio,
  wav: importAudio,
  ogg: importAudio,
  woff2: importFont,
  woff: importFont,
  ttf: importFont,
  otf: importFont,
  json: importFont,
  hasset: importHasset,
};

export function importerForExtension(extension: string): Importer | undefined {
  const key = extension.toLowerCase();
  return Object.hasOwn(IMPORTERS_BY_EXTENSION, key) ? IMPORTERS_BY_EXTENSION[key] : undefined;
}

/**
 * Converted to GLB before import (FBX, OBJ, STL), read with a model (MTL, BIN), or read with a Code
 * asset (TS: the `<Name>.ts` source beside its `<Name>.code.hasset`, `pairCodeSourceImports`).
 */
const CONVERTED_IMPORT_EXTENSIONS = ["obj", "mtl", "bin", "fbx", "stl", "ts"];

/** Comma-separated `accept` for the Content Browser file picker (no OBJ — converted first). */
export function registeredImportAccept(): string {
  return Object.keys(IMPORTERS_BY_EXTENSION)
    .map((extension) => `.${extension}`)
    .join(",");
}

/** Whether Content Browser Import reads a file of this name, directly, converted or as a model's sidecar. */
export function isImportableFileName(fileName: string): boolean {
  const extension = extensionOf(fileName);
  return importerForExtension(extension) !== undefined || CONVERTED_IMPORT_EXTENSIONS.includes(extension);
}

/** Picker accept list: registered importers, converted FBX/OBJ/STL and their sidecars, and ZIPs of them. */
export function pickerImportAccept(): string {
  return [registeredImportAccept(), ...[...CONVERTED_IMPORT_EXTENSIONS, "zip"].map((extension) => `.${extension}`)].join(",");
}

/** Why a file of this extension does not import by itself, in the words of Import's errors. */
function importRefusal(extension: string): string {
  if (extension === "ts") return "It is the source of a Code asset, and imports with its .code.hasset.";
  if (extension === "bin" || extension === "mtl") return "It belongs to a model, and imports with it.";
  return extension ? `Haptic can't import .${extension} files.` : "Haptic can't import a file without an extension.";
}

export async function importByExtension(
  fileName: string,
  bytes: Uint8Array,
  options: ImportOptions,
): Promise<ImportResult[]> {
  const extension = extensionOf(fileName);
  if (extension === "png" && isMsdfAtlasPng(fileName)) {
    return importFont(bytes, { ...options, fileName });
  }
  const importer = importerForExtension(extension);
  if (!importer) {
    throw new Error(importRefusal(extension));
  }
  return importer(bytes, options);
}

export * from "./audio";
export * from "./hasset";
export * from "./font";
export * from "./glb-parse";
export * from "./guid-remap";
export * from "./image";
export * from "./environment";
export * from "./model";
export * from "./gltf-import-batch";
export * from "./msdf-import-batch";
export * from "./obj-import-batch";
export * from "./types";
export * from "./util";
export * from "./zip-import";
