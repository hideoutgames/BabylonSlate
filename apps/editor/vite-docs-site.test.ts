import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { builtSiteBase, DOCS_BUILD_COMMAND, docsSiteVitePlugin, missingSitePage, siteFile } from "./vite-docs-site";

type Middleware = (
  req: { url?: string },
  res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body: string | Buffer) => void },
  next: () => void,
) => void;

let site = "";
const sites: string[] = [];
afterEach(() => {
  for (const dir of sites.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function builtSite(base: string | null) {
  site = mkdtempSync(join(tmpdir(), "docs-site-"));
  sites.push(site);
  mkdirSync(join(site, "guide"), { recursive: true });
  writeFileSync(join(site, "index.html"), "home");
  writeFileSync(join(site, "404.html"), "not found");
  writeFileSync(join(site, "guide/index.html"), "guide");
  writeFileSync(join(site, "guide/intro.html"), "intro");
  if (base) writeFileSync(join(site, ".haptic-site.json"), JSON.stringify({ base, fingerprint: "x" }));
  return site;
}

/** Drives the dev middleware with a resolved Vite base. */
function request(base: string, url: string) {
  const plugin = docsSiteVitePlugin({ siteDist: site, buildScript: "unused", editorDist: join(site, "editor") });
  (plugin.configResolved as (config: { base: string }) => void)({ base });
  let middleware: Middleware | null = null;
  (plugin.configureServer as (server: unknown) => void)({ middlewares: { use: (handler: Middleware) => (middleware = handler) } });
  const response = { statusCode: 200, headers: {} as Record<string, string>, body: "", next: false };
  middleware!(
    { url },
    {
      get statusCode() { return response.statusCode; },
      set statusCode(code: number) { response.statusCode = code; },
      setHeader: (name: string, value: string) => { response.headers[name] = value; },
      end: (body: string | Buffer) => { response.body = String(body); },
    } as never,
    () => { response.next = true; },
  );
  return response;
}

describe("docs site plugin", () => {
  it("resolves the site's clean URLs to its files and stays inside the site", () => {
    builtSite("/docs/");
    expect(siteFile(site, "")).toBe(join(site, "index.html"));
    expect(siteFile(site, "guide/")).toBe(join(site, "guide/index.html"));
    expect(siteFile(site, "guide")).toBe(join(site, "guide/index.html"));
    expect(siteFile(site, "guide/intro")).toBe(join(site, "guide/intro.html"));
    expect(siteFile(site, "guide/intro.html")).toBe(join(site, "guide/intro.html"));
    expect(siteFile(site, "guide/missing")).toBeNull();
    expect(siteFile(site, "../outside")).toBeNull();
  });

  it("reads the base the site was built for", () => {
    builtSite("/BabylonSlate/docs/");
    expect(builtSiteBase(site)).toBe("/BabylonSlate/docs/");
    builtSite(null);
    expect(builtSiteBase(site)).toBeNull();
  });

  it("serves the built site under the editor's base and leaves other paths to Vite", () => {
    builtSite("/sub/docs/");
    expect(request("/sub/", "/sub/docs/guide/intro").statusCode).toBe(200);
    expect(request("/sub/", "/sub/index.html").next).toBe(true);
    expect(request("/sub/", "/sub/player/").next).toBe(true);
  });

  it("answers a missing page with the site's 404 page", () => {
    builtSite("/docs/");
    expect(request("/", "/docs/nowhere").statusCode).toBe(404);
  });

  it("shows the build command when the site is not built for the dev server's base", () => {
    builtSite(null);
    const missing = request("/", "/docs/");
    expect(missing.statusCode).toBe(503);
    expect(missing.body).toContain(DOCS_BUILD_COMMAND);
    builtSite("/docs/");
    const other = request("/sub/", "/sub/docs/");
    expect(other.body).toContain(`VITEPRESS_BASE=/sub/docs/ ${DOCS_BUILD_COMMAND}`);
    expect(missingSitePage("/docs/", "/x/")).toContain("built for <code>/x/</code>");
  });
});
