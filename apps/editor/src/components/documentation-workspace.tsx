import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeftIcon, ArrowRightIcon, ExternalLinkIcon, HomeIcon, SquarePlusIcon } from "lucide-react";
import { keepsNativeEditing } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  DOCS_GO_MESSAGE,
  DOCS_PAGE_MESSAGE,
  type DocsGoMessage,
  type DocsIndex,
  type DocsPageMessage,
} from "@haptic/build-config/docs-index-format";
import { useDocumentActions } from "../context/document-context";
import { documentationSiteRoot, publishedDocumentationUrl } from "../lib/documentation";
import { loadDocumentationIndex } from "../lib/documentation-index";
import { useOpenDocumentationPage } from "../lib/documentation-tab";
import {
  documentationFrameUrl,
  documentationHistoryStep as historyStep,
  documentationRouteUrl,
  forwardsDocumentationKey,
} from "../lib/documentation-frame";
import { documentationPathOf, DOCUMENTATION_HOME } from "../lib/documentation-targets";
import {
  documentationTabLabel,
  getDocumentationSession,
  markDocumentationSessionActive,
  navigateDocumentationSession,
  recordDocumentationPage,
  stepDocumentationSession,
  subscribeDocumentationSessions,
  type DocumentationSession,
} from "../services/documentation-sessions";

/**
 * A Documentation tab's page: the bundled documentation site in a same-origin frame, with the tab's own Back,
 * Forward and Home, Open in New Tab and Open in Browser. The site reports each page it shows and takes the pages the
 * tab asks for (apps/docs/.vitepress/theme/embedded.ts); links that leave it open outside the editor.
 */
export function DocumentationWorkspace({ sessionId, active }: { sessionId: string; active: boolean }) {
  const getSnapshot = useCallback(() => getDocumentationSession(sessionId), [sessionId]);
  const session = useSyncExternalStore(subscribeDocumentationSessions, getSnapshot);
  const [index, setIndex] = useState<DocsIndex | null>(null);
  useEffect(() => {
    let live = true;
    void loadDocumentationIndex().then((loaded) => {
      if (live) setIndex(loaded);
    });
    return () => {
      live = false;
    };
  }, []);
  // A session ends only with its tab, which unmounts this page.
  return session && index ? <DocumentationPage session={session} index={index} active={active} /> : null;
}

const HOME_HREF = DOCUMENTATION_HOME.path;

function DocumentationPage({ session, index, active }: { session: DocumentationSession; index: DocsIndex; active: boolean }) {
  const { openTransientDocument } = useDocumentActions();
  const openPage = useOpenDocumentationPage();
  const siteRoot = documentationSiteRoot();
  const frame = useRef<HTMLIFrameElement>(null);
  const href = session.history[session.index] ?? HOME_HREF;
  const [src, setSrc] = useState(() => documentationFrameUrl(index, href, siteRoot));
  /** The frame's window once the loaded site has joined the tab (its first report): it then takes pages by message. */
  const joined = useRef<Window | null>(null);
  /** A requested page the frame has not reported yet: its report is that page, whatever URL the frame shows. */
  const requested = useRef(true);
  const handledRequest = useRef(session.request);
  const latest = useRef({ session, openPage });
  latest.current = { session, openPage };

  const step = useCallback((delta: -1 | 1) => stepDocumentationSession(session.id, delta), [session.id]);

  // Back, Forward, Home and new targets load the session's current page.
  useEffect(() => {
    if (handledRequest.current === session.request) return;
    handledRequest.current = session.request;
    requested.current = true;
    const target = frame.current?.contentWindow;
    if (target && joined.current === target) {
      const message: DocsGoMessage = { type: DOCS_GO_MESSAGE, href: documentationRouteUrl(href, siteRoot) };
      target.postMessage(message, location.origin);
    } else {
      joined.current = null;
      setSrc(documentationFrameUrl(index, href, siteRoot));
    }
  }, [href, index, session.request, siteRoot]);

  // The page the frame shows, as the site reports it.
  useEffect(() => {
    const onMessage = (event: MessageEvent<Partial<DocsPageMessage>>) => {
      const target = frame.current?.contentWindow;
      if (!target || event.source !== target || event.origin !== location.origin) return;
      const data = event.data;
      if (data?.type !== DOCS_PAGE_MESSAGE || typeof data.pathname !== "string") return;
      joined.current = target;
      const current = latest.current.session;
      const path = documentationPathOf(data.pathname, siteRoot);
      const shown = requested.current || path === null
        ? current.history[current.index] ?? HOME_HREF
        : `${path}${data.hash ?? ""}`;
      requested.current = false;
      recordDocumentationPage(current.id, shown, typeof data.title === "string" ? data.title : "");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [siteRoot]);

  // The tab names the page it shows.
  useEffect(() => {
    openTransientDocument({ kind: "documentation", path: session.id, label: documentationTabLabel(session.title) }, false);
  }, [openTransientDocument, session.id, session.title]);

  useEffect(() => {
    if (active) markDocumentationSessionActive(session.id);
  }, [active, session.id]);

  // Alt+Left and Alt+Right outside the frame while the tab is in front.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || keepsNativeEditing(event.target)) return;
      const delta = historyStep(event);
      if (delta === null) return;
      event.preventDefault();
      step(delta);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, step]);

  // Each page load: links that leave the site open outside the editor; keys reach the tab and the editor.
  const onLoad = useCallback(() => {
    const element = frame.current;
    const view = element?.contentWindow;
    const doc = element?.contentDocument;
    if (!element || !view || !doc) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || (event.button !== 0 && event.button !== 1)) return;
      // The frame's nodes belong to its own realm: no `instanceof Element` here.
      const target = event.target as Partial<Element> | null;
      const link = typeof target?.closest === "function" ? target.closest("a[href]")?.getAttribute("href") : null;
      if (!link) return;
      const url = new URL(link, view.location.href);
      const inSite = url.origin === location.origin && url.pathname.startsWith(siteRoot);
      const elsewhere = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey;
      if (inSite && !elsewhere) return;
      event.preventDefault();
      if (!inSite) {
        window.open(url.href, "_blank", "noopener,noreferrer");
        return;
      }
      const path = documentationPathOf(url.pathname, siteRoot);
      if (path !== null) latest.current.openPage(`${path}${url.hash}`, { newTab: true });
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const delta = historyStep(event);
      if (delta !== null && !keepsNativeEditing(event.target)) {
        event.preventDefault();
        step(delta);
        return;
      }
      if (!forwardsDocumentationKey(event)) return;
      const forwarded = new KeyboardEvent("keydown", {
        key: event.key,
        code: event.code,
        location: event.location,
        repeat: event.repeat,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        bubbles: true,
        cancelable: true,
      });
      if (!element.dispatchEvent(forwarded)) event.preventDefault();
    };
    doc.addEventListener("click", onClick, true);
    doc.addEventListener("auxclick", onClick, true);
    view.addEventListener("keydown", onKeyDown);
  }, [siteRoot, step]);

  const atHome = href === HOME_HREF;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="documentation-workspace">
      <div className="flex min-h-[var(--chrome-row,28px)] items-center gap-1 border-b border-border bg-panel-header px-2">
        <Button
          type="button" variant="ghost" size="touch-icon" aria-label="Back" title="Back (Alt+Left)"
          disabled={session.index === 0} onClick={() => step(-1)} data-testid="documentation-back"
        >
          <ArrowLeftIcon />
        </Button>
        <Button
          type="button" variant="ghost" size="touch-icon" aria-label="Forward" title="Forward (Alt+Right)"
          disabled={session.index >= session.history.length - 1} onClick={() => step(1)} data-testid="documentation-forward"
        >
          <ArrowRightIcon />
        </Button>
        <Button
          type="button" variant="ghost" size="touch-icon" aria-label="Home" title="Home"
          disabled={atHome} onClick={() => navigateDocumentationSession(session.id, HOME_HREF)} data-testid="documentation-home"
        >
          <HomeIcon />
        </Button>
        <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground" data-testid="documentation-title">
          {session.title}
        </span>
        <Button
          type="button" variant="ghost" size="touch-icon" aria-label="Open in New Tab" title="Open in New Tab"
          onClick={() => openPage(href, { newTab: true })} data-testid="documentation-new-tab"
        >
          <SquarePlusIcon />
        </Button>
        <Button
          type="button" variant="ghost" size="touch-icon" aria-label="Open in Browser" title="Open in Browser"
          onClick={() => window.open(publishedDocumentationUrl(href), "_blank", "noopener,noreferrer")}
          data-testid="documentation-open-in-browser"
        >
          <ExternalLinkIcon />
        </Button>
      </div>
      <iframe
        ref={frame}
        title="Documentation"
        src={src}
        onLoad={onLoad}
        sandbox="allow-scripts allow-same-origin"
        className="min-h-0 w-full flex-1 border-0 bg-background"
        data-testid="documentation-frame"
      />
    </div>
  );
}
