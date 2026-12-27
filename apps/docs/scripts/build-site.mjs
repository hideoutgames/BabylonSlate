// Builds the documentation site into .vitepress/dist for the base in VITEPRESS_BASE (default `/docs/`, where the
// editor serves it), after the node previews (scripts/node-previews.mjs).
//
// The site is kept when nothing it is built from changed: dist/.haptic-site.json records the base and a fingerprint
// of every input (this script, Node, the lockfile, the Markdown pages, the site app's own files, the node previews and
// the repository files its config reads). The editor's build runs this before copying the site into its own output,
// so a site built once for the editor's base is reused.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(appRoot, "../..");
const distDir = path.join(appRoot, ".vitepress/dist");
export const SITE_RECORD = ".haptic-site.json";

/** The base the site is built for, always ending in `/`. */
export function siteBase(environment = process.env) {
  const raw = environment.VITEPRESS_BASE || "/docs/";
  return raw.endsWith("/") ? raw : `${raw}/`;
}

/** Files under `dir` (relative to the repository), skipping build output, caches and dependencies. */
function filesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
    if (["node_modules", "dist", "cache", ".temp"].includes(entry.name)) continue;
    const relative = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(relative));
    else if (entry.isFile()) out.push(relative);
  }
  return out;
}

/** Fingerprint of everything the site is built from, for `base`. */
export function siteFingerprint(base) {
  const hash = createHash("sha256");
  const add = (label, value) => hash.update(`${label}\0${value.length}\0`).update(value);
  add("base", base);
  add("node", process.version);
  const files = [
    "pnpm-lock.yaml",
    // Read by the site's config: the Engine Functions page and the heading ids.
    "packages/scripting-nodes/src/node-api-manifest.json",
    "apps/editor/src/lib/code-object-manifest.json",
    "packages/build-config/src/docs-index-format.ts",
    ".vitepress/cache/node-previews/previews.json",
    ".vitepress/cache/node-previews/node-previews.css",
  ].map((file) => (file.startsWith(".vitepress") ? path.posix.join("apps/docs", file) : file));
  for (const file of [...files, ...filesUnder("docs"), ...filesUnder("apps/docs")].sort()) {
    add("path", file);
    add("content", readFileSync(path.join(repoRoot, file)));
  }
  return hash.digest("hex");
}

function recorded() {
  try {
    return JSON.parse(readFileSync(path.join(distDir, SITE_RECORD), "utf8"));
  } catch {
    return null;
  }
}

function run(args, env) {
  const result = spawnSync(process.execPath, args, { cwd: appRoot, stdio: "inherit", env });
  if (result.status !== 0) throw new Error(`${path.basename(args[0])} failed (${result.status ?? result.signal})`);
}

/**
 * A node drawing must compile to one static string, which VitePress leaves out of the page's hydration chunk
 * (`.lean.js`); built node by node it would ship twice more per page. `stringifiableMarkup` in
 * `src/node-previews/render.tsx` drops the attributes that stop it, so a drawing found here names a new one.
 */
function checkLeanChunks() {
  const assets = path.join(distDir, "assets");
  const offenders = readdirSync(assets).filter(
    (file) => file.endsWith(".lean.js") && readFileSync(path.join(assets, file), "utf8").includes("haptic-node-preview"),
  );
  if (offenders.length > 0) {
    throw new Error(
      `Node drawings were not compiled to static strings in ${offenders.length} pages (first: ${offenders[0]}). ` +
        "Drop or lowercase the attribute Vue cannot stringify in stringifiableMarkup (src/node-previews/render.tsx).",
    );
  }
}

/** Builds the site for the base in `environment`, unless the last build was for the same inputs. */
export function buildSite(environment = process.env) {
  const base = siteBase(environment);
  const env = { ...environment, VITEPRESS_BASE: base };
  run([path.join(appRoot, "scripts/node-previews.mjs")], env);
  const fingerprint = siteFingerprint(base);
  const record = recorded();
  if (record?.base === base && record.fingerprint === fingerprint && existsSync(path.join(distDir, "index.html"))) {
    console.log(`docs site: inputs unchanged, kept the build for ${base}`);
    return;
  }
  const startedAt = Date.now() - 2000;
  const vitepress = path.join(path.dirname(createRequire(path.join(appRoot, "package.json")).resolve("vitepress/package.json")), "bin/vitepress.js");
  run([vitepress, "build", "."], env);
  checkLeanChunks();
  // A page saved while the site built may be missing from it, so such a build records nothing.
  const changedDuringBuild = filesUnder("docs").some((file) => statSync(path.join(repoRoot, file)).mtimeMs >= startedAt);
  if (!changedDuringBuild) writeFileSync(path.join(distDir, SITE_RECORD), `${JSON.stringify({ base, fingerprint })}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) buildSite();
