import { keepsNativeEditing } from "@haptic/editor-kit";
import { DOCS_PAGE_PARAM } from "@haptic/build-config/docs-index-format";
import { documentationLocation, DOCUMENTATION_HOME } from "./documentation-targets";

/** Kept by the frame, so the editor's own shortcuts and the clipboard stay the page's. */
const PAGE_KEYS = new Set(["a", "c", "f", "v", "x", "y", "z"]);

/**
 * The frame URL of a kept page: always the site's home page file, which every host serves as is and every copy of
 * the site has (the desktop and native apps drop the other pages' HTML), asking for the page in `DOCS_PAGE_PARAM`.
 * The site's router shows its not-found page for a page it does not have.
 */
export function documentationFrameUrl(href: string, siteRoot: string): string {
  const shell = `${siteRoot}index.html`;
  return href === DOCUMENTATION_HOME.path
    ? shell
    : `${shell}?${DOCS_PAGE_PARAM}=${encodeURIComponent(documentationRouteUrl(href, siteRoot))}`;
}

/** The address the framed site's router takes for a kept page (its clean URL). */
export function documentationRouteUrl(href: string, siteRoot: string): string {
  const { path, fragment } = documentationLocation(href);
  return `${siteRoot}${path.replace(/^\//, "")}${fragment ? `#${fragment}` : ""}`;
}

/**
 * Whether a key pressed in the frame goes on to the editor: shortcuts with a modifier and function keys, unless the
 * page took the key, it is typed into the page's search, or it is one the page keeps (copy, select all, find).
 */
export function forwardsDocumentationKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || keepsNativeEditing(event.target)) return false;
  const mod = event.ctrlKey || event.metaKey;
  // The site opens its search with this key, but its listener can come after the tab's, so the event does not tell yet.
  if (mod && event.key.toLowerCase() === "k") return false;
  if (mod && !event.altKey && PAGE_KEYS.has(event.key.toLowerCase())) return false;
  return mod || event.altKey || /^F\d{1,2}$/.test(event.key);
}

/** Alt+Left and Alt+Right: the tab's Back and Forward. */
export function documentationHistoryStep(event: KeyboardEvent): -1 | 1 | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  return event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
}
