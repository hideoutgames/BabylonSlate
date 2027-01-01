import type { CatalogCategory, CatalogCategoryGroup } from "@haptic/editor-kit";
import type { EngineSettingsCategoryId } from "../components/engine-settings-form";

// Settings modal categories and groups. The `categoryId`s in
// `settings-search.ts` must match these ids.

export const PROJECT_CATEGORIES: Array<CatalogCategory & { keywords: string }> = [
  {
    id: "general",
    label: "General",
    keywords:
      "project version build compile editor utility objects infinite loop detection loop count garbage collection interval",
  },
  {
    id: "sourceControl",
    label: "Source Control",
    keywords: "git lfs lock locking mode off manual repository branch account sign in auto lock",
  },
  {
    id: "export",
    label: "Export",
    keywords:
      "export project backup zip download packaging scalability quality resolution scale debugger file count always package folders folder include unreferenced app identity app id bundle identifier package name display name build number",
  },
  {
    id: "game",
    label: "Game",
    keywords:
      "startup scene game instance class 2d pixels per unit pixel perfect nearest texture filtering sorting layers",
  },
  { id: "colorPalettes", label: "Color Palettes", keywords: "color colour palette palettes swatch swatches hex hpalette export load import picker" },
  { id: "saveGames", label: "Save Games", keywords: "save game data definition default slot profile wipe reset import export persistence" },
  {
    id: "physics",
    label: "Physics",
    keywords: "collision layers presets collide mask havok",
  },
  { id: "focusNavigation", label: "Focus Navigation", keywords: "focus keyboard gamepad navigation repeat wrap input activate" },
  {
    id: "rendering",
    label: "Rendering",
    keywords:
      "frame cap fps play preview aspect ratio letterbox follow system custom resolution width height black bars upscaling pixelated PBR CEL shader shadow bands specular light mixing strongest additive blend outlines outline color width anti-aliasing antialiasing method msaa fxaa occlusion culling shadows shadow filter pcf pcss contact hardening bias distance fade",
  },
  {
    id: "textures",
    label: "Textures",
    keywords: "max dimension encoding retry compression",
  },
  {
    id: "fonts",
    label: "Fonts",
    keywords: "default font fallback family stack",
  },
  {
    id: "audio",
    label: "Audio",
    keywords: "mixer channel volume attenuation",
  },
  {
    id: "plugins",
    label: "Plugins",
    keywords: "plugins enable engine project starter content hplugin",
  },
  {
    id: "extensions",
    label: "Project Extensions",
    keywords: "extensions editor code typescript javascript gameplay game library editor only content GLSL material converter hextension",
  },
];

/** Project Settings group that holds every extension's settings category; hidden while it has none. */
export const PROJECT_MISCELLANEOUS_GROUP = "Miscellaneous";

export const PROJECT_GROUPS: CatalogCategoryGroup[] = [
  { label: "Project", ids: ["general", "sourceControl", "export"] },
  { label: "Gameplay", ids: ["game", "colorPalettes", "saveGames", "physics", "focusNavigation"] },
  { label: "Graphics & Audio", ids: ["rendering", "textures", "fonts", "audio"] },
  { label: PROJECT_MISCELLANEOUS_GROUP, ids: [] },
  { label: "Plugins & Extensions", ids: ["plugins", "extensions"] },
];

export const ENGINE_CATEGORIES: Array<
  CatalogCategory & { keywords: string; id: EngineSettingsCategoryId }
> = [
  {
    id: "about",
    label: "About",
    keywords: "version channel build commit source release test automatic updates GitHub",
  },
  {
    id: "interface",
    label: "Interface",
    keywords: "interface compact mode density touch targets rows size",
  },
  {
    id: "accessibility",
    label: "Accessibility",
    keywords: "accessibility text size font scale zoom reduce motion animation touch target size hold time long press double tap number snap strength scrub tap to connect pins large pins wire thickness pin type letters colour color blind snapped nodes snap grid size align node connection assistant distance shake disconnect motor vision viewport zoom buttons zoom in zoom out pinch preview",
  },
  {
    id: "undo",
    label: "Undo and Saving",
    keywords: "undo history length stack memory limit budget saving autosave auto-save auto save interval minutes",
  },
  {
    id: "debugger",
    label: "Debugger",
    keywords: "trace htrace snapshot performance profiler recording duration gpu timing frames memory budget pause play simulation debug mode diagnostics feature test copy error",
  },
  {
    id: "viewport",
    label: "Viewport",
    keywords: "frame cap camera preview frame rate fps rendering overrides resolution scale texture budget post processing occlusion culling camera speed fly",
  },
  {
    id: "scalability",
    label: "Scalability",
    keywords:
      "quality preset overall low medium high ultra device resolution scale textures anisotropy lod bias budget materials quality switch geometry auto lod distance mirror reflections water shading refraction fft post processing anti-aliasing quality msaa fxaa ambient occlusion volumetric lighting local light budget shadows shadow distance cascades map size filter quality screen-space",
  },
  {
    id: "assets",
    label: "Assets",
    keywords:
      "model import default scale glb gltf texture lod quality audio memory budget pcm voices",
  },
  {
    id: "graph",
    label: "Graph",
    keywords: "graph default zoom node canvas fit view add node history read-only read only lock pin defaults inline input values cut links tool one use stays on",
  },
  {
    id: "thumbnails",
    label: "Thumbnails",
    keywords: "generate thumbnails",
  },
  {
    id: "templates",
    label: "Templates",
    keywords: "templates library add template homepage",
  },
  {
    id: "plugins",
    label: "Engine Plugins",
    keywords: "plugins default enabled disabled export bundled library",
  },
  {
    id: "extensions",
    label: "Engine Extensions",
    keywords: "extensions default enabled editor code GLSL material converter library",
  },
  {
    id: "focus",
    label: "Focus",
    keywords: "focus keep tabs panels layout",
  },
  {
    id: "keybinds",
    label: "Keybinds",
    keywords: "keyboard shortcut shortcuts hotkey hotkeys keybinds key keys binding bindings",
  },
  {
    id: "sourceControl",
    label: "Source Control",
    keywords: "git lfs lock github gitlab account sign in sign out token host self-managed gitea",
  },
  {
    id: "packaging",
    label: "Packaging",
    keywords: "macos mac signing developer id codesign certificate keychain notarization notarytool profile gatekeeper",
  },
];

export const ENGINE_GROUPS: CatalogCategoryGroup[] = [
  {
    label: "Editor",
    ids: [
      "undo",
      "debugger",
      "viewport",
      "scalability",
      "graph",
      "assets",
      "thumbnails",
      "focus",
      "keybinds",
      "interface",
      "accessibility",
      "about",
    ],
  },
  { label: "Projects", ids: ["templates", "plugins", "extensions", "sourceControl", "packaging"] },
];

/**
 * Whether a category matches one lower-case search word. Its visible label matches
 * any part of the word, like row labels; its hidden keywords match only as whole
 * words, so a word that is merely part of a keyword ("snap" in "snapshot") never
 * lists a page with nothing on it that the user typed.
 */
export function matchesSearch(
  label: string,
  keywords: string,
  needle: string,
): boolean {
  if (!needle || label.toLowerCase().includes(needle)) return true;
  return keywords.toLowerCase().split(/\s+/).includes(needle);
}
