# Docs site

`docs/` is the VitePress content root and `apps/docs/` the site app. URLs mirror folders: `docs/scripting/class/branch.md` is `/scripting/class/branch`. `docs/index.md` is the home page; each category folder has an `index.md` landing page. Reference folders hold one page per item: `components/`, `assets/` and `scripting/<graph>/`.

## Sidebar

[`apps/docs/src/sidebar.ts`](../../apps/docs/src/sidebar.ts) builds it. Adding or removing a guide page means editing the list in `guideSidebar()`; its label is the page's `#` heading. A reference page appears when its folder's `index.md` links it under a `## Group` heading. Unreachable pages fail `sidebar.test.ts`, and dead links fail the build.

## Node reference pages

Every page under `scripting/<graph>/` except `index.md` starts with frontmatter naming its catalog node, such as `node: flow.branch`, and its Inputs and Outputs rows are exactly that node's pins: the editor's pin names, with Class and Animation flow pins named `exec` and `then` listed as **In** and **Out**. The build draws every node with the editor's own graph components (Behaviour Tree decorators and services excepted: the editor shows them as rows on another node), keeps the drawing out of the search index, and puts each pin's glyph before its type ([`apps/docs/scripts/node-previews.mjs`](../../apps/docs/scripts/node-previews.mjs), which the `dev` and `build` scripts run first, and which keeps its last output while its recorded inputs are unchanged). It fails on an unknown `node:` or a row that is not a pin, and `node-pages.test.ts` fails when a catalog node has no page. Each drawing must compile to one static string, kept out of the page's hydration chunk: the build fails when a `.lean.js` chunk still holds one, which means a graph component gained an attribute `stringifiableMarkup` (`apps/docs/src/node-previews/render.tsx`) must drop or lowercase.

The editor reads its node and pin descriptions from these pages: the node's description is the page's first paragraph (160 characters at most) and each pin's is its row's Description cell. `node-pages.test.ts` fails when a summary is missing or too long, or when engine code gives a node or pin a `description` of its own ([documentation architecture](../reference/architecture/documentation.md)).

## Editor links

The editor bundles this site and opens its pages from **Open Documentation** ([architecture](../reference/architecture/documentation.md)). Keep its anchors in step:

- A component page starts with `component:` frontmatter naming the classes it documents (`component: WaterOceanComponent`), and an asset page `asset:` with its asset header types (`asset: FloatCurve, VectorCurve, ColorCurve`). `apps/editor/src/lib/documentation-targets.test.ts` fails when an engine component or built-in asset type has no page.
- Windows and settings pages open the pages and headings listed in `PANEL_PAGES` and `SETTINGS_PAGES` (`apps/editor/src/lib/documentation-targets.ts`); the same test fails when one no longer exists, so rename a heading there too.
- A settings table's first column, and each `##` or `###` heading, is where an Inspector row or settings section of the same name opens: name rows and headings as the editor does.

## Checks

- Prose-only edits: review the diff and links.
- New, moved or deleted pages, or `apps/docs/` changes: run `apps/docs/src/sidebar.test.ts`, `apps/docs/src/heading-fragments.test.ts` and, for node pages or graph node components, `apps/docs/src/node-pages.test.ts`; then `pnpm --filter docs-site build`.
- Component, asset, settings or editor pages, or their headings: also run `apps/editor/src/lib/documentation-targets.test.ts`.
