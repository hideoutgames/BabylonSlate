import { documentationLocation } from "./documentation-targets";

/**
 * The published documentation site, for the Documentation tab's Open in Browser. The desktop app's main process allows
 * it in `externalOpenUrl` (apps/desktop/src/packaged-security.ts), so the editor can hand it to the system browser.
 */
export const HAPTIC_DOCS_URL = "https://hideoutgames.github.io/BabylonSlate/docs/";

/** Where the editor serves its bundled copy of the site: `<base>docs/` (apps/editor/vite-docs-site.ts). */
export function documentationSiteRoot(base: string = import.meta.env.BASE_URL ?? "/"): string {
  return `${base.endsWith("/") ? base : `${base}/`}docs/`;
}

/** The published site's URL of a page the Documentation tab keeps (`/scripting/class/branch#inputs`). */
export function publishedDocumentationUrl(href: string): string {
  const { path, fragment } = documentationLocation(href);
  return `${HAPTIC_DOCS_URL}${path.replace(/^\//, "")}${fragment ? `#${fragment}` : ""}`;
}
