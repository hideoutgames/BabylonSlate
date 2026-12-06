import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocsIndex } from "@haptic/build-config/docs-index-format";
import {
  clearDocumentationSessions,
  createDocumentationSession,
  getDocumentationSession,
  navigateDocumentationSession,
} from "../services/documentation-sessions";
import { documentationFrameUrl, forwardsDocumentationKey } from "../lib/documentation-frame";
import { DocumentationWorkspace } from "./documentation-workspace";

const harness = vi.hoisted(() => ({
  openTransientDocument: vi.fn((ref: { kind: string; path: string }) => `${ref.kind}:${ref.path}`),
}));

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => harness),
);

const INDEX: DocsIndex = {
  nodes: { "class/Branch": { path: "/scripting/class/branch", summary: "Runs one of two outputs.", pins: {} } },
  components: {},
  assets: {},
  pages: {
    "/": { title: "Haptic", anchors: {} },
    "/editor/": { title: "Editor", anchors: {} },
  },
};

vi.mock("../lib/documentation-index", () => ({ loadDocumentationIndex: async () => INDEX }));

afterEach(() => {
  cleanup();
  clearDocumentationSessions();
  harness.openTransientDocument.mockClear();
  vi.restoreAllMocks();
});

function frame(): HTMLIFrameElement {
  return screen.getByTestId("documentation-frame") as HTMLIFrameElement;
}

/** The framed site reporting the page it shows (theme/embedded.ts). */
function report(pathname: string, title: string, hash = "") {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", {
      data: { type: "haptic-docs:page", pathname, hash, title },
      origin: location.origin,
      source: frame().contentWindow,
    }));
  });
}

describe("documentationFrameUrl", () => {
  it("loads each page's file and the site's 404 page for a page it does not have", () => {
    expect(documentationFrameUrl(INDEX, "/", "/docs/")).toBe("/docs/index.html");
    expect(documentationFrameUrl(INDEX, "/editor/", "/docs/")).toBe("/docs/editor/index.html");
    expect(documentationFrameUrl(INDEX, "/scripting/class/branch#inputs", "/docs/")).toBe("/docs/scripting/class/branch.html#inputs");
    expect(documentationFrameUrl(INDEX, "/gone", "/docs/")).toBe("/docs/404.html");
  });
});

describe("forwardsDocumentationKey", () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
  it("sends shortcuts on to the editor and keeps typing, copying and the page's own keys", () => {
    expect(forwardsDocumentationKey(key({ key: "s", ctrlKey: true }))).toBe(true);
    expect(forwardsDocumentationKey(key({ key: "F5" }))).toBe(true);
    expect(forwardsDocumentationKey(key({ key: "p", altKey: true }))).toBe(true);
    expect(forwardsDocumentationKey(key({ key: "c", metaKey: true }))).toBe(false);
    expect(forwardsDocumentationKey(key({ key: "a", ctrlKey: true }))).toBe(false);
    expect(forwardsDocumentationKey(key({ key: "j" }))).toBe(false);
    const prevented = key({ key: "k", ctrlKey: true, cancelable: true });
    prevented.preventDefault();
    expect(forwardsDocumentationKey(prevented)).toBe(false);
  });
});

describe("DocumentationWorkspace", () => {
  it("shows the session's page, follows pages the site reports and names the tab after them", async () => {
    const session = createDocumentationSession("/scripting/class/branch", "graph:a");
    render(<DocumentationWorkspace sessionId={session.id} active />);
    await waitFor(() => expect(frame().getAttribute("src")).toBe("/docs/scripting/class/branch.html"));
    expect(frame().getAttribute("sandbox")).toBe("allow-scripts allow-same-origin");
    expect((screen.getByTestId("documentation-back") as HTMLButtonElement).disabled).toBe(true);

    // The first report is the requested page, whatever URL the frame shows.
    report("/docs/scripting/class/branch", "Branch");
    expect(getDocumentationSession(session.id)).toMatchObject({ history: ["/scripting/class/branch"], title: "Branch" });
    await waitFor(() => expect(harness.openTransientDocument).toHaveBeenLastCalledWith(
      { kind: "documentation", path: session.id, label: "Documentation: Branch" },
      false,
    ));

    // A link followed inside the frame is a new page; Back returns by asking the site for it.
    report("/docs/editor/", "Editor");
    expect(getDocumentationSession(session.id)?.history).toEqual(["/scripting/class/branch", "/editor/"]);
    const post = vi.spyOn(frame().contentWindow!, "postMessage");
    fireEvent.click(screen.getByTestId("documentation-back"));
    expect(post).toHaveBeenCalledWith({ type: "haptic-docs:go", href: "/docs/scripting/class/branch" }, location.origin);
    expect(getDocumentationSession(session.id)?.index).toBe(0);

    fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
    expect(getDocumentationSession(session.id)?.index).toBe(1);
  });

  it("loads the site's 404 page for a page it does not have and keeps the requested address", async () => {
    const session = createDocumentationSession("/gone", null);
    render(<DocumentationWorkspace sessionId={session.id} active />);
    await waitFor(() => expect(frame().getAttribute("src")).toBe("/docs/404.html"));
    report("/docs/404.html", "404");
    expect(getDocumentationSession(session.id)?.history).toEqual(["/gone"]);
  });

  it("goes home and opens the published page of the shown one", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const session = createDocumentationSession("/editor/", null);
    render(<DocumentationWorkspace sessionId={session.id} active />);
    await waitFor(() => expect(frame().getAttribute("src")).toBe("/docs/editor/index.html"));
    fireEvent.click(screen.getByTestId("documentation-open-in-browser"));
    expect(open).toHaveBeenCalledWith("https://hideoutgames.github.io/BabylonSlate/docs/editor/", "_blank", "noopener,noreferrer");

    // Before the site joins the tab, a new page reloads the frame.
    fireEvent.click(screen.getByTestId("documentation-home"));
    await waitFor(() => expect(frame().getAttribute("src")).toBe("/docs/index.html"));
    act(() => navigateDocumentationSession(session.id, "/scripting/class/branch#outputs"));
    await waitFor(() => expect(frame().getAttribute("src")).toBe("/docs/scripting/class/branch.html#outputs"));
  });
});
