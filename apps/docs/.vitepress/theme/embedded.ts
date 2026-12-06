import type { Router } from "vitepress";
import type { Ref } from "vue";
import {
  DOCS_GO_MESSAGE,
  DOCS_PAGE_MESSAGE,
  DOCS_PAGE_PARAM,
  type DocsGoMessage,
  type DocsPageMessage,
} from "@haptic/build-config/docs-index-format";

/**
 * The site inside the editor's Documentation tab, which frames it from the same origin. Only there: the published
 * site never runs any of this. The page follows the editor's light or dark theme, reports every page it shows to the
 * tab, takes the pages the tab asks for, and leaves the history to the tab (its Back and Forward), so following a
 * link replaces the frame's history entry instead of adding one.
 */

/** The editor window framing this page, or null on the published site or in a frame of another origin. */
export function embeddingEditor(): Window | null {
  if (typeof window === "undefined" || window.parent === window) return null;
  try {
    return window.parent.location.origin === window.location.origin ? window.parent : null;
  } catch {
    return null;
  }
}

/** Whether the editor shows a light theme: its theme stylesheet sets `color-scheme: light` on light themes. */
export function editorIsLight(editor: Window): boolean {
  return editor.getComputedStyle(editor.document.documentElement).colorScheme.trim() === "light";
}

/** Hides the home page the tab loads while the page it asked for (`DOCS_PAGE_PARAM`) is on its way. */
const GOING_CLASS = "haptic-going";

/**
 * Run in the page's head, before it paints, so the first frame already has the editor's theme, and shows nothing of
 * the home page when the tab asked for another page.
 */
export const EMBEDDED_HEAD_SCRIPT =
  "(()=>{try{var p=window.parent;if(p===window||p.location.origin!==location.origin)return;" +
  "var r=document.documentElement;r.classList.add('haptic-embedded');" +
  `if(new URLSearchParams(location.search).has('${DOCS_PAGE_PARAM}'))r.classList.add('${GOING_CLASS}');` +
  "r.classList.toggle('dark',p.getComputedStyle(p.document.documentElement).colorScheme.trim()!=='light')}catch(e){}})()";

export function installEmbedding(router: Router, isDark: Ref<boolean>): void {
  const editor = embeddingEditor();
  if (!editor) return;
  document.documentElement.classList.add("haptic-embedded");
  history.pushState = history.replaceState.bind(history);

  // The editor changes theme by rewriting its theme stylesheet (or the root's classes and style).
  const followTheme = () => {
    const dark = !editorIsLight(editor);
    if (isDark.value !== dark) isDark.value = dark;
  };
  followTheme();
  const observer = new MutationObserver(followTheme);
  observer.observe(editor.document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  observer.observe(editor.document.head, { childList: true, subtree: true, characterData: true });

  const report = () => {
    const message: DocsPageMessage = {
      type: DOCS_PAGE_MESSAGE,
      pathname: location.pathname,
      hash: location.hash,
      title: router.route.data.title || document.title,
    };
    editor.postMessage(message, location.origin);
  };
  const previous = router.onAfterRouteChange;
  router.onAfterRouteChange = async (to) => {
    await previous?.(to);
    report();
  };
  window.addEventListener("hashchange", report);
  // The tab loads the home page and names the page it wants; that page's report is the first.
  const asked = new URLSearchParams(location.search).get(DOCS_PAGE_PARAM);
  if (asked) {
    void router.go(asked).finally(() => document.documentElement.classList.remove(GOING_CLASS));
  } else {
    report();
  }

  window.addEventListener("message", (event: MessageEvent<Partial<DocsGoMessage>>) => {
    if (event.source !== editor || event.origin !== location.origin) return;
    if (event.data?.type === DOCS_GO_MESSAGE && typeof event.data.href === "string") void router.go(event.data.href);
  });
}
