// The documentation site as the desktop and native apps ship it: only what the editor's Documentation tab loads.
//
// The tab always opens the site's home page (`index.html`) and asks its router for the page it wants
// (apps/editor/src/lib/documentation-frame.ts), so it never loads another page's prerendered HTML, nor that page's
// hydration chunk (`<page>.md.<hash>.lean.js`, used only when a page's own HTML loads). The published website and
// the web editor (whose bundled copy is the published website) keep the full build, which direct links and
// crawlers need. Slimming an already slim site changes nothing.
import { readdir, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";

/** Files the slim site keeps although they match what it drops: the shell page, the not-found page and their chunks. */
const KEPT_HTML = new Set(["index.html", "404.html"]);
const KEPT_LEAN = /^index\.md\.[\w-]+\.lean\.js$/;

/** Whether the slim site drops `path` (relative to the site's root, `/`-separated). */
export function slimDrops(path) {
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (path === name && KEPT_HTML.has(name)) return false;
  if (name.endsWith(".html")) return true;
  if (name.endsWith(".lean.js")) return !(path === `assets/${name}` && KEPT_LEAN.test(name));
  // Only crawlers read the sitemap.
  return path === "sitemap.xml";
}

/** Drops from the built site at `siteDir` what the Documentation tab never loads; returns what it removed. */
export async function slimDocsSite(siteDir) {
  await stat(join(siteDir, "index.html"));
  let files = 0;
  let bytes = 0;
  for (const entry of await readdir(siteDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    if (!slimDrops(relative(siteDir, path).replaceAll("\\", "/"))) continue;
    bytes += (await stat(path)).size;
    await rm(path);
    files += 1;
  }
  return { files, bytes };
}
