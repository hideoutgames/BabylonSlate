import { ENGINE_VERSION, type ProjectStorage } from "@haptic/core";
import { collectAssetDependencyMetadata } from "../asset-dependencies";
import {
  ENGINE_BUILT_IN_FONTS,
  ENGINE_CONTENT_DISPLAY_NAME,
  ENGINE_CONTENT_FOLDER,
  ENGINE_CONTENT_PLUGIN_GUID,
  type EngineBuiltInFont,
} from "../engine-content";
import { createFontPayload } from "../font-payload";
import { encodeHasset, type EncodableChunk } from "../hasset";
import type { ProjectTreeFile } from "../hproject";
import { FONT_MSDF_CHUNK_ID, FONT_MSDF_PNG_CHUNK_ID } from "../importers/font";
import { createDefaultPluginSettings, encodePluginSettingsDocument } from "../plugin-settings";

const ENGINE_CONTENT_SETTINGS_FILE = "engine-content.plugin.hasset";
const FONTS_FOLDER = "assets/Fonts";
const BLOBS_FOLDER = "assets/.blobs";

/** Reads a repository file (`engine-content/...`) as bytes. */
export type RepoFileReader = (repoPath: string) => Promise<Uint8Array>;

/**
 * One built-in Font as an import writes it: the payload on the header (no `document` chunk) and its source and MSDF
 * chunks in the content root's blob store, so each blob holds the same bytes as its `engine-content/fonts` file.
 */
async function encodeBuiltInFont(font: EngineBuiltInFont, read: RepoFileReader, blobs: Map<string, Uint8Array>): Promise<Uint8Array> {
  const payload = createFontPayload(font.name, {
    pixelSize: font.pixelSize,
    representations: { source: true, msdfJson: Boolean(font.msdf), msdfPng: Boolean(font.msdf) },
  }) as unknown as Record<string, unknown>;
  const chunks: EncodableChunk[] = [{ id: "source", kind: "font", mime: "font/woff2", data: await read(font.sourcePath) }];
  if (font.msdf) {
    chunks.push({ id: FONT_MSDF_CHUNK_ID, kind: "font-msdf", mime: "application/json", data: await read(font.msdf.json) });
    chunks.push({ id: FONT_MSDF_PNG_CHUNK_ID, kind: "font-msdf-png", mime: "image/png", data: await read(font.msdf.png) });
  }
  return encodeHasset({
    header: {
      ...collectAssetDependencyMetadata("Font", payload, { dependencies: [] }),
      engineVersion: ENGINE_VERSION,
      guid: font.guid,
      mode: "thin",
      name: font.name,
      parentClass: null,
      payload,
      type: "Font",
      version: 1,
    },
    chunks,
    blobThreshold: 0,
    writeBlob: async (sha256, data) => { blobs.set(sha256, data); },
  });
}

/** Directory-form Engine Content files (no plugin.json; discovery uses PluginSettings), sorted by path. */
export async function buildEngineContentFiles(read: RepoFileReader): Promise<ProjectTreeFile[]> {
  const settings = createDefaultPluginSettings({
    pluginGuid: ENGINE_CONTENT_PLUGIN_GUID,
    displayName: ENGINE_CONTENT_DISPLAY_NAME,
  });
  settings.enabledByDefault = true;
  settings.iconKey = "Package";
  settings.description = "Built-in engine assets every project can use: the Onest and Ark Pixel Fonts. A game ships only the ones it uses.";
  settings.author = "Haptic";
  settings.category = "Engine";
  settings.engineVersion = ENGINE_VERSION;

  const blobs = new Map<string, Uint8Array>();
  const files: ProjectTreeFile[] = [
    { path: ENGINE_CONTENT_SETTINGS_FILE, data: await encodePluginSettingsDocument(settings) },
  ];
  for (const font of ENGINE_BUILT_IN_FONTS) {
    files.push({ path: `${FONTS_FOLDER}/${font.name}.hasset`, data: await encodeBuiltInFont(font, read, blobs) });
  }
  for (const [sha256, data] of blobs) files.push({ path: `${BLOBS_FOLDER}/${sha256}`, data });
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/** Writes Engine Content into engine storage at `engine-content/`, as the bundled catalog serves it. */
export async function writeEngineContent(storage: ProjectStorage, files: readonly ProjectTreeFile[]): Promise<void> {
  for (const file of files) {
    const path = `${ENGINE_CONTENT_FOLDER}/${file.path}`;
    await storage.mkdir(path.slice(0, path.lastIndexOf("/")), true);
    await storage.writeBinary(path, file.data);
  }
}
