/**
 * The shape of the documentation index (`virtual:haptic-docs-index`) the editor reads. Free of Node imports, so the
 * editor's own code can use it.
 */

/** The longest node summary Add Node and node tooltips show; a page's first paragraph stays within it. */
export const DOCS_SUMMARY_MAX_LENGTH = 160;

/** A node page: its site path, its first paragraph as plain text, each pin row's Description cell and its sections. */
export interface DocsNodeEntry {
  /** Site path without base or extension, such as `/scripting/class/branch`. */
  path: string;
  summary: string;
  /** Pin descriptions keyed by {@link docsPinKey}: `in:Condition`, `out:Out`. Rows without one are left out. */
  pins: Record<string, string>;
  /** The fragments of the page's headings, such as `inputs` and `settings`. */
  sections: string[];
}

/** A page other than a node page: its title and where each of its labels is. */
export interface DocsPageEntry {
  title: string;
  /**
   * Heading fragments by lower-case label: each heading's own text, and each first-column label of a table under a
   * heading (a component's **Settings** rows), pointing at that heading. A heading wins over a table row.
   */
  anchors: Record<string, string>;
}

export interface DocsIndex {
  /** Keyed `<graph folder>/<node id>`, for example `class/flow.branch` or `material/math.acos`. */
  nodes: Record<string, DocsNodeEntry>;
  /** Component page paths by the `component:` frontmatter (an engine component's class id). */
  components: Record<string, string>;
  /** Asset type page paths by the `asset:` frontmatter (an asset header type). */
  assets: Record<string, string>;
  /** Every page that is not a node page, by site path. */
  pages: Record<string, DocsPageEntry>;
}

/** A node page's pin row key: its direction and its name in the table. */
export function docsPinKey(direction: "in" | "out", label: string): string {
  return `${direction}:${label}`;
}

// GitHub keeps letters, marks, digits, connector punctuation, spaces and
// hyphens in a heading id, then turns each space into a hyphen.
const NON_HEADING_ID_CHARACTER = /[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc} -]/gu;

/**
 * Heading id as GitHub renders it. The site uses the same ids so one
 * `page.md#fragment` link works on GitHub and on the site.
 */
export function githubHeadingSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(NON_HEADING_ID_CHARACTER, "")
    .replace(/ /g, "-");
}

/** Node reference families: `script` covers Class, Scene and Animation Graph nodes. */
export type DocsNodeGraph = "script" | "material" | "particle" | "behaviour-tree";

/** The node reference folder of a script graph node: Animation Graph event, rule and pose nodes have their own. */
export function scriptGraphFolder(id: string): "animation" | "class" {
  return /^anim\.(event|rule|state|pose|frame|control)\./.test(id) ? "animation" : "class";
}

/** A node's {@link DocsIndex.nodes} key: its reference folder and its id. */
export function docsNodeKey(graph: DocsNodeGraph, nodeId: string): string {
  return `${graph === "script" ? scriptGraphFolder(nodeId) : graph}/${nodeId}`;
}

/**
 * Messages between a documentation page and the editor's Documentation tab that frames it (same origin). The page
 * reports each page it shows (`pathname`, `hash`, `title`); the tab asks it to show another (`href`, a site URL).
 */
export const DOCS_PAGE_MESSAGE = "haptic-docs:page";
export const DOCS_GO_MESSAGE = "haptic-docs:go";
/**
 * The tab always loads the site's home page (`index.html`, which every copy of the site has, the apps' slim copy
 * included) with the page it wants in this query parameter, a site URL; the page goes there before it shows.
 */
export const DOCS_PAGE_PARAM = "haptic-page";

export interface DocsPageMessage {
  type: typeof DOCS_PAGE_MESSAGE;
  pathname: string;
  hash: string;
  title: string;
}

export interface DocsGoMessage {
  type: typeof DOCS_GO_MESSAGE;
  href: string;
}
