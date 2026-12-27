import type { DocumentationGuide, DocumentationOwner, DocumentationTarget } from "@haptic/editor-kit";
import { docsNodeKey, type DocsIndex } from "@haptic/build-config/docs-index-format";

/**
 * Where each thing the editor documents has its page: the one place Open Documentation resolves a target to a page
 * of the bundled documentation. Nodes, components and asset types are found through the index (their pages'
 * `node:`, `component:` and `asset:` frontmatter); windows and settings pages through the tables below.
 */

/** A page of the documentation site and, optionally, the heading to show. */
export interface DocumentationLocation {
  /** Site path without base or extension: `/scripting/class/branch`, `/editor/`. */
  path: string;
  fragment?: string;
}

/** The site's home page. */
export const DOCUMENTATION_HOME: DocumentationLocation = { path: "/" };

/**
 * Editor windows by DockView panel id. A window of an asset editor that is not listed opens its asset type's page
 * (the panel target's `assetType`).
 */
export const PANEL_PAGES: Readonly<Record<string, DocumentationLocation>> = {
  viewport: { path: "/scenes/", fragment: "move-around-the-viewport" },
  "scene-outliner": { path: "/scenes/actors", fragment: "organise-the-outliner" },
  "scene-details": { path: "/scenes/actors", fragment: "edit-in-the-inspector" },
  "scene-assets": { path: "/scenes/actors", fragment: "place-from-the-assets-window" },
  "landscape-outliner": { path: "/scenes/landscape", fragment: "sculpt-a-landscape" },
  "landscape-settings": { path: "/scenes/landscape", fragment: "sculpt-a-landscape" },
  "foliage-groups": { path: "/scenes/landscape", fragment: "paint-foliage" },
  "foliage-settings": { path: "/scenes/landscape", fragment: "paint-foliage" },
  "foliage-outliner": { path: "/scenes/landscape", fragment: "paint-foliage" },
  "scene-timeline": { path: "/scenes/timeline" },
  "timeline-clips": { path: "/scenes/timeline" },
  graph: { path: "/scripting/classes", fragment: "the-class-editor" },
  "my-class": { path: "/scripting/classes", fragment: "the-class-editor" },
  "compiler-results": { path: "/scripting/", fragment: "compile-and-play" },
  "output-log": { path: "/debugging/", fragment: "after-play" },
  breakpoints: { path: "/debugging/", fragment: "breakpoints" },
  watches: { path: "/debugging/", fragment: "watches" },
  changes: { path: "/projects/source-control", fragment: "the-changes-window" },
  history: { path: "/projects/source-control", fragment: "history" },
  locks: { path: "/projects/source-control" },
  "diff-actors": { path: "/projects/source-control" },
  diff: { path: "/projects/source-control" },
  // Extension asset types have no page of their own; their windows open the extensions guide.
  "extension-asset-details": { path: "/projects/extensions", fragment: "asset-types" },
  "extension-graph-canvas": { path: "/projects/extensions", fragment: "edit-a-graph" },
  "extension-graph-details": { path: "/projects/extensions", fragment: "edit-a-graph" },
  "extension-graph-compiler-results": { path: "/projects/extensions", fragment: "compiler-results" },
};

const ENGINE_SETTINGS: DocumentationLocation = { path: "/editor/settings", fragment: "engine-settings-pages" };
const PROJECT_SETTINGS: DocumentationLocation = { path: "/editor/settings", fragment: "project-settings-pages" };

/** Project and Engine Settings pages by settings page id (apps/editor/src/lib/settings-catalog.ts). */
export const SETTINGS_PAGES: Readonly<Record<"project" | "engine", Readonly<Record<string, DocumentationLocation>>>> = {
  project: {
    general: PROJECT_SETTINGS,
    sourceControl: { path: "/projects/source-control" },
    export: { path: "/publishing/" },
    game: PROJECT_SETTINGS,
    colorPalettes: { path: "/editor/color-palettes", fragment: "edit-palettes-in-project-settings" },
    saveGames: { path: "/scripting/save-games" },
    physics: { path: "/physics/" },
    focusNavigation: PROJECT_SETTINGS,
    rendering: { path: "/graphics/" },
    textures: { path: "/editor/importing", fragment: "textures" },
    fonts: PROJECT_SETTINGS,
    audio: { path: "/audio/" },
    plugins: { path: "/projects/plugins" },
    extensions: { path: "/projects/extensions" },
  },
  engine: {
    about: ENGINE_SETTINGS,
    interface: { path: "/editor/settings", fragment: "compact-mode" },
    accessibility: { path: "/editor/settings", fragment: "accessibility" },
    undo: { path: "/editor/undo-and-saving" },
    debugger: { path: "/debugging/" },
    viewport: ENGINE_SETTINGS,
    scalability: { path: "/editor/settings", fragment: "scalability" },
    assets: ENGINE_SETTINGS,
    graph: ENGINE_SETTINGS,
    thumbnails: ENGINE_SETTINGS,
    templates: ENGINE_SETTINGS,
    plugins: { path: "/projects/plugins" },
    extensions: { path: "/projects/extensions" },
    focus: { path: "/editor/", fragment: "focus" },
    keybinds: { path: "/start/shortcuts" },
    sourceControl: { path: "/projects/source-control" },
    packaging: { path: "/publishing/" },
  },
};

const ACTOR_INSPECTOR: DocumentationLocation = { path: "/scenes/actors", fragment: "edit-in-the-inspector" };
const ACTOR_TAGS: DocumentationLocation = { path: "/scripting/tags", fragment: "actor-tags" };
const LAYER_SIZE: DocumentationLocation = { path: "/scenes/scene-layers", fragment: "size-size-limits-and-size-to-content" };

/**
 * The guide section that documents each group of Inspector rows, and the rows documented elsewhere (by lower-case
 * label). A guide row opens its section, never a heading its label happens to match: a Size group's **Size** row is
 * not the Slot table's **Size** row.
 */
export const GUIDE_PAGES: Readonly<Record<DocumentationGuide, {
  location: DocumentationLocation;
  rows?: Readonly<Record<string, DocumentationLocation>>;
}>> = {
  actor: { location: ACTOR_INSPECTOR, rows: { tags: ACTOR_TAGS } },
  sceneLayerActor: {
    location: ACTOR_INSPECTOR,
    // A free element shows its Size here, in place of Scale.
    rows: { tags: ACTOR_TAGS, size: LAYER_SIZE, "z-order": { path: "/scenes/scene-layers", fragment: "z-order" } },
  },
  sceneLayerSlot: { location: { path: "/scenes/scene-layers", fragment: "slot" } },
  sceneLayerCanvas: { location: { path: "/scenes/scene-layers", fragment: "canvas-and-anchors" } },
  sceneLayerSize: { location: LAYER_SIZE },
  sceneLayerOrder: { location: { path: "/scenes/scene-layers", fragment: "z-order" } },
  sceneLayerContainer: { location: LAYER_SIZE, rows: { clipping: { path: "/scenes/scene-layers", fragment: "clipping" } } },
  sceneLayerRenderTransform: { location: { path: "/scenes/scene-layers", fragment: "render-transform" } },
  sceneLayerSwitcher: { location: { path: "/scenes/scene-layers", fragment: "scene-layer-actor-switcher" } },
  sceneSettings: { location: { path: "/scenes/", fragment: "scene-settings" } },
  sceneLayerSettings: { location: { path: "/scenes/scene-layers", fragment: "layer-settings" } },
  classSettings: { location: { path: "/assets/class", fragment: "settings" } },
  timeline: { location: { path: "/scenes/timeline", fragment: "inspector" } },
  playInspector: { location: { path: "/debugging/", fragment: "inspector" } },
  simulationInspector: { location: { path: "/debugging/", fragment: "simulation-inspector" } },
  variable: { location: { path: "/scripting/variables", fragment: "settings" } },
  componentVariable: { location: { path: "/scripting/variables", fragment: "component-variables" } },
  function: { location: { path: "/scripting/functions", fragment: "settings" } },
  eventDispatcher: { location: { path: "/scripting/event-dispatchers", fragment: "add-an-event-dispatcher" } },
  scriptInterface: { location: { path: "/scripting/interfaces", fragment: "implement-it-in-a-class" } },
};

/** One owner per guide, for `DocumentationOwnerContext` (stable, so rows do not re-render). */
export const GUIDE_OWNERS = Object.fromEntries(
  Object.keys(GUIDE_PAGES).map((guide) => [guide, { kind: "guide", guide }]),
) as Readonly<Record<DocumentationGuide, DocumentationOwner>>;

const nodePaths = new WeakMap<DocsIndex, ReadonlySet<string>>();

/** Whether the index knows the page at `path`. */
export function documentationPageExists(index: DocsIndex, path: string): boolean {
  if (path in index.pages) return true;
  let paths = nodePaths.get(index);
  if (!paths) {
    paths = new Set(Object.values(index.nodes).map((node) => node.path));
    nodePaths.set(index, paths);
  }
  return paths.has(path);
}

/** A location whose page the index knows; a fragment the page does not have is dropped. */
function known(index: DocsIndex, location: DocumentationLocation | undefined): DocumentationLocation | null {
  if (!location || !documentationPageExists(index, location.path)) return null;
  const page = index.pages[location.path];
  if (!location.fragment) return { path: location.path };
  return page && Object.values(page.anchors).includes(location.fragment) ? location : { path: location.path };
}

function ownerLocation(index: DocsIndex, owner: DocumentationOwner): DocumentationLocation | null {
  switch (owner.kind) {
    case "node": {
      const node = index.nodes[docsNodeKey(owner.graph, owner.nodeId)];
      if (!node) return null;
      return owner.section && node.sections.includes(owner.section) ? { path: node.path, fragment: owner.section } : { path: node.path };
    }
    case "component": {
      const path = index.components[owner.classId];
      return path ? { path } : null;
    }
    case "assetType": {
      const path = index.assets[owner.type];
      return path ? { path } : null;
    }
    case "settings":
      return known(index, SETTINGS_PAGES[owner.scope][owner.page]);
    case "guide":
      return known(index, GUIDE_PAGES[owner.guide].location);
  }
}

/** `location` at the heading or settings row its page names `label`, else the page itself. */
function atLabel(index: DocsIndex, location: DocumentationLocation, label: string): DocumentationLocation {
  const fragment = index.pages[location.path]?.anchors[label.trim().toLowerCase()];
  return fragment ? { path: location.path, fragment } : location;
}

/**
 * The page that documents `target`, or null when it has none (a user's own class, an extension's node). A node's row
 * opens its page's **Settings** (or the section its owner names), a guide's row its guide section; other rows open
 * their owner's page at the heading or settings row named like them.
 */
export function resolveDocumentationTarget(index: DocsIndex, target: DocumentationTarget): DocumentationLocation | null {
  switch (target.kind) {
    case "node":
    case "component":
    case "assetType":
    case "settings":
    case "guide":
      return ownerLocation(index, target);
    case "panel": {
      const page = known(index, PANEL_PAGES[target.id]);
      if (page || !target.assetType) return page;
      const path = index.assets[target.assetType];
      return path ? { path } : null;
    }
    case "settingsSection": {
      const page = known(index, SETTINGS_PAGES[target.scope][target.page]);
      return page ? atLabel(index, { path: page.path }, target.section) : null;
    }
    case "property": {
      // A node's rows are its settings, unless the owner names another section (a Defaults grid is its Inputs).
      if (target.owner.kind === "node") return ownerLocation(index, { ...target.owner, section: target.owner.section ?? "settings" });
      if (target.owner.kind === "guide") {
        const guide = GUIDE_PAGES[target.owner.guide];
        return known(index, guide.rows?.[target.label.trim().toLowerCase()] ?? guide.location);
      }
      const owner = ownerLocation(index, target.owner);
      return owner ? atLabel(index, { path: owner.path }, target.label) : null;
    }
  }
}

/** `location` as a string the Documentation tab keeps: its path and fragment. */
export function documentationHref(location: DocumentationLocation): string {
  return location.fragment ? `${location.path}#${location.fragment}` : location.path;
}

/** A kept href split back into its path and fragment. */
export function documentationLocation(href: string): DocumentationLocation {
  const hash = href.indexOf("#");
  return hash < 0 ? { path: href } : { path: href.slice(0, hash), fragment: href.slice(hash + 1) };
}

/** A site path from a page URL's pathname under `siteRoot` (`/docs/`): `.html` and `index` dropped. */
export function documentationPathOf(pathname: string, siteRoot: string): string | null {
  if (!pathname.startsWith(siteRoot)) return null;
  const relative = pathname.slice(siteRoot.length).replace(/\.html$/, "").replace(/(^|\/)index$/, "$1");
  return `/${relative}`;
}
