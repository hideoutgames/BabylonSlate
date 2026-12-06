import { keepsNativeEditing } from "@haptic/editor-kit";
import type { DocsIndex } from "@haptic/build-config/docs-index-format";
import { documentationFile, documentationLocation, documentationPageExists } from "./documentation-targets";

/** Kept by the frame, so the editor's own shortcuts and the clipboard stay the page's. */
const PAGE_KEYS = new Set(["a", "c", "f", "v", "x", "y", "z"]);

/** The frame URL of a kept page: its file, or the site's 404 page for a page the site does not have. */
export function documentationFrameUrl(index: DocsIndex, href: string, siteRoot: string): string {
  const { path, fragment } = documentationLocation(href);
  const file = documentationPageExists(index, path) ? documentationFile(path) : "404.html";
  return `${siteRoot}${file}${fragment ? `#${fragment}` : ""}`;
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
  if (mod && !event.altKey && PAGE_KEYS.has(event.key.toLowerCase())) return false;
  return mod || event.altKey || /^F\d{1,2}$/.test(event.key);
}

/** Alt+Left and Alt+Right: the tab's Back and Forward. */
export function documentationHistoryStep(event: KeyboardEvent): -1 | 1 | null {
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  return event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : null;
}
