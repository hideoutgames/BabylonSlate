/**
 * Engine Content: the bundled, built-in engine plugin every project mounts read-only from the app's own
 * catalog (`engine-plugins/engine-content/`). It is never copied into a project, never disabled, shadowed,
 * deleted, exported or replaced, and its assets ship in a game only when the game reaches them.
 *
 * Built-in status comes from where a plugin was found (the bundled engine storage) and this guid list, never
 * from anything an archive can carry.
 */

export const ENGINE_CONTENT_DISPLAY_NAME = "Engine Content";
export const ENGINE_CONTENT_PLUGIN_GUID = "c0ffee00-0002-4000-8000-000000000001";
/** The folder under `engine-plugins/` (and in the bundled catalog) that holds Engine Content. */
export const ENGINE_CONTENT_FOLDER = "engine-content";

/** Guids of the bundled plugins that are built in: always mounted, never copied or switched off. */
export const BUILT_IN_PLUGIN_GUIDS: ReadonlySet<string> = new Set([ENGINE_CONTENT_PLUGIN_GUID]);

export const ENGINE_FONT_ONEST_GUID = "c0ffee00-0002-4000-8000-000000000101";
export const ENGINE_FONT_ARK_PIXEL_12_PROPORTIONAL_GUID = "c0ffee00-0002-4000-8000-000000000102";
export const ENGINE_FONT_ARK_PIXEL_12_MONOSPACED_GUID = "c0ffee00-0002-4000-8000-000000000103";
export const ENGINE_FONT_ARK_PIXEL_10_PROPORTIONAL_GUID = "c0ffee00-0002-4000-8000-000000000104";
export const ENGINE_FONT_ARK_PIXEL_10_MONOSPACED_GUID = "c0ffee00-0002-4000-8000-000000000105";

export interface EngineBuiltInFont {
  guid: string;
  /** Asset name and CSS family. */
  name: string;
  /** Repository path of the font file, under `engine-content/fonts`. */
  sourcePath: string;
  /** Native size of a pixel font, else 0. */
  pixelSize: number;
  /** Repository paths of the committed MSDF atlas pair, when the Font has one. */
  msdf?: { json: string; png: string };
}

/** Onest (SIL OFL 1.1) with its committed MSDF atlas, made by Haptic's own generator at weight 400. */
export const ENGINE_FONT_ONEST: EngineBuiltInFont = {
  guid: ENGINE_FONT_ONEST_GUID,
  name: "Onest",
  sourcePath: "engine-content/fonts/Onest/Onest-Latin-Variable.woff2",
  pixelSize: 0,
  msdf: { json: "engine-content/fonts/Onest/Onest-msdf.json", png: "engine-content/fonts/Onest/Onest-msdf.png" },
};

/** Ark Pixel Font (SIL OFL 1.1), Latin flavor built from source at 10 and 12 px. */
export const ENGINE_ARK_PIXEL_FONTS: readonly EngineBuiltInFont[] = [
  { guid: ENGINE_FONT_ARK_PIXEL_12_PROPORTIONAL_GUID, name: "Ark Pixel 12px Proportional", sourcePath: "engine-content/fonts/ArkPixel/ark-pixel-12px-proportional-latin.woff2", pixelSize: 12 },
  { guid: ENGINE_FONT_ARK_PIXEL_12_MONOSPACED_GUID, name: "Ark Pixel 12px Monospaced", sourcePath: "engine-content/fonts/ArkPixel/ark-pixel-12px-monospaced-latin.woff2", pixelSize: 12 },
  { guid: ENGINE_FONT_ARK_PIXEL_10_PROPORTIONAL_GUID, name: "Ark Pixel 10px Proportional", sourcePath: "engine-content/fonts/ArkPixel/ark-pixel-10px-proportional-latin.woff2", pixelSize: 10 },
  { guid: ENGINE_FONT_ARK_PIXEL_10_MONOSPACED_GUID, name: "Ark Pixel 10px Monospaced", sourcePath: "engine-content/fonts/ArkPixel/ark-pixel-10px-monospaced-latin.woff2", pixelSize: 10 },
];

/** Every built-in Font, in generator order. */
export const ENGINE_BUILT_IN_FONTS: readonly EngineBuiltInFont[] = [ENGINE_FONT_ONEST, ...ENGINE_ARK_PIXEL_FONTS];

/** Guids of every built-in asset (Engine Content's assets). */
export const ENGINE_BUILT_IN_ASSET_GUIDS: ReadonlySet<string> = new Set(ENGINE_BUILT_IN_FONTS.map((font) => font.guid));

/** The Default Font a new built-in starter project gets. */
export function newProjectDefaultFontGuid(pixelArt: boolean): string {
  return pixelArt ? ENGINE_FONT_ARK_PIXEL_12_PROPORTIONAL_GUID : ENGINE_FONT_ONEST_GUID;
}

/** A plugin found in the bundled engine storage whose guid is built in. */
export function isBuiltInPlugin(plugin: { source: string; pluginGuid: string }): boolean {
  return plugin.source === "engine" && BUILT_IN_PLUGIN_GUIDS.has(plugin.pluginGuid);
}
