import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

/** Written into the site's output by `apps/docs/scripts/build-site.mjs`: the base it was built for. */
const SITE_RECORD = ".haptic-site.json";
/** The command that builds the site for the dev server's default base. */
export const DOCS_BUILD_COMMAND = "pnpm --filter docs-site build";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
};

function contentType(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

/** The base the site in `siteDist` was built for, or null when it is missing or was never recorded. */
export function builtSiteBase(siteDist: string): string | null {
  try {
    const record = JSON.parse(readFileSync(path.join(siteDist, SITE_RECORD), "utf8")) as { base?: unknown };
    return typeof record.base === "string" ? record.base : null;
  } catch {
    return null;
  }
}

/**
 * The site file a request path names, resolved as the static host resolves the site's clean URLs: `guide/` is
 * `guide/index.html` and `guide/intro` is `guide/intro.html`. Null outside `siteDist` or when nothing matches.
 */
export function siteFile(siteDist: string, relativePath: string): string | null {
  const root = path.resolve(siteDist);
  const requested = path.resolve(root, relativePath === "" ? "index.html" : relativePath);
  // A separator-terminated prefix, so a sibling such as `dist-backup` is outside.
  if (requested !== root && !requested.startsWith(`${root}${path.sep}`)) return null;
  for (const candidate of [requested, path.join(requested, "index.html"), `${requested}.html`]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** The page the dev server shows in place of a site that is not built for its base. */
export function missingSitePage(base: string, built: string | null): string {
  const command = base === "/docs/" ? DOCS_BUILD_COMMAND : `VITEPRESS_BASE=${base} ${DOCS_BUILD_COMMAND}`;
  const reason = built ? `It was built for <code>${built}</code>, not <code>${base}</code>.` : "It has not been built yet.";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Documentation not built</title>
<style>body{font:13px/1.5 system-ui,sans-serif;margin:24px;color:#ccc;background:#1e1e1e}code{background:#333;padding:1px 4px;border-radius:3px}@media (prefers-color-scheme:light){body{color:#222;background:#fff}code{background:#eee}}</style>
</head><body><h1 style="font-size:15px">Documentation not built</h1><p>The development server serves the documentation from <code>apps/docs/.vitepress/dist</code>. ${reason}</p>
<p>Build it, then reload this tab:</p><p><code>${command}</code></p></body></html>`;
}

/** Runs the site build for `base`; resolves when it finishes, rejects when it fails. */
function buildSite(buildScript: string, base: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [buildScript], {
      stdio: "inherit",
      env: { ...process.env, VITEPRESS_BASE: base },
    });
    child.once("error", reject);
    child.once("exit", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`The documentation site build failed (${code ?? signal}).`)));
  });
}

export interface DocsSiteOptions {
  /** The site's build output, `apps/docs/.vitepress/dist`. */
  siteDist: string;
  /** `apps/docs/scripts/build-site.mjs`, which builds the site for a base unless it is already built. */
  buildScript: string;
  /** The editor's build output. */
  editorDist: string;
}

/**
 * Bundles the documentation site with the editor at `<base>docs/`, for the Documentation tab.
 * Build: builds the site for that base while the editor builds (kept when already built for the same inputs), then
 * copies it into the editor's output. Dev: serves the built site there, resolving clean URLs, or a page with the
 * command that builds it.
 */
export function docsSiteVitePlugin({ siteDist, buildScript, editorDist }: DocsSiteOptions): Plugin {
  let mount = "/docs/";
  let siteBuild: Promise<void> | null = null;
  return {
    name: "haptic-docs-site",
    configResolved(config) {
      const base = config.base && config.base !== "" ? config.base : "/";
      mount = `${base.endsWith("/") ? base : `${base}/`}docs/`;
    },
    buildStart() {
      // Only the editor's own build: Vite runs this hook again for each worker bundle.
      if (this.meta.watchMode || siteBuild) return;
      siteBuild = buildSite(buildScript, mount);
      // Awaited in closeBundle; a failure must not go unhandled in between.
      siteBuild.catch(() => {});
    },
    async closeBundle() {
      if (!siteBuild) return;
      await siteBuild;
      const dest = path.join(editorDist, "docs");
      rmSync(dest, { recursive: true, force: true });
      mkdirSync(dest, { recursive: true });
      cpSync(siteDist, dest, { recursive: true, filter: (source) => path.basename(source) !== SITE_RECORD });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split(/[?#]/)[0] ?? "";
        const bare = mount.slice(0, -1);
        if (!url.startsWith(mount) && url !== bare) return next();
        const built = builtSiteBase(siteDist);
        if (built !== mount) {
          res.statusCode = 503;
          res.setHeader("Content-Type", MIME[".html"]!);
          res.end(missingSitePage(mount, built));
          return;
        }
        const relative = url === bare ? "" : decodeURIComponent(url.slice(mount.length));
        const file = siteFile(siteDist, relative);
        const page = file ?? siteFile(siteDist, "404.html");
        if (!page) return next();
        if (!file) res.statusCode = 404;
        res.setHeader("Content-Type", contentType(page));
        res.end(readFileSync(page));
      });
    },
  };
}
