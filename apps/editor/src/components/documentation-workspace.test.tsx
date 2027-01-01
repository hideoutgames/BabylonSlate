import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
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

/** The frame URL that asks the site's home page for `route` (a site URL). */
const shellFor = (route: string) => `/docs/index.html?haptic-page=${encodeURIComponent(route)}`;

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
  it("always loads the home page file, asking it for any other page", () => {
    expect(documentationFrameUrl("/", "/docs/")).toBe("/docs/index.html");
    expect(documentationFrameUrl("/editor/", "/docs/")).toBe("/docs/index.html?haptic-page=%2Fdocs%2Feditor%2F");
    expect(documentationFrameUrl("/scripting/class/branch#inputs", "/app/docs/"))
      .toBe("/app/docs/index.html?haptic-page=%2Fapp%2Fdocs%2Fscripting%2Fclass%2Fbranch%23inputs");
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
    const prevented = key({ key: "j", ctrlKey: true, cancelable: true });
    prevented.preventDefault();
    expect(forwardsDocumentationKey(prevented)).toBe(false);
  });

  it("leaves the site its search key, also when the site has not handled it yet", () => {
    expect(forwardsDocumentationKey(key({ key: "k", ctrlKey: true, cancelable: true }))).toBe(false);
    expect(forwardsDocumentationKey(key({ key: "K", metaKey: true, cancelable: true }))).toBe(false);
    expect(forwardsDocumentationKey(key({ key: "k", altKey: true }))).toBe(true);
  });
});

describe("DocumentationWorkspace", () => {
  it("shows the session's page, follows pages the site reports and names the tab after them", async () => {
    const session = createDocumentationSession("/scripting/class/branch", "graph:a");
    render(<DocumentationWorkspace sessionId={session.id} active />);
    await waitFor(() => expect(frame().getAttribute("src")).toBe(shellFor("/docs/scripting/class/branch")));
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

  it("keeps the requested address of a page the site does not have", async () => {
    const session = createDocumentationSession("/gone", null);
    render(<DocumentationWorkspace sessionId={session.id} active />);
    await waitFor(() => expect(frame().getAttribute("src")).toBe(shellFor("/docs/gone")));
    report("/docs/gone", "404");
    expect(getDocumentationSession(session.id)?.history).toEqual(["/gone"]);
  });

  it("goes home and opens the published page of the shown one", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const session = createDocumentationSession("/editor/", null);
    render(<DocumentationWorkspace sessionId={session.id} active />);
    await waitFor(() => expect(frame().getAttribute("src")).toBe(shellFor("/docs/editor/")));
    fireEvent.click(screen.getByTestId("documentation-open-in-browser"));
    expect(open).toHaveBeenCalledWith("https://hideoutgames.github.io/BabylonSlate/docs/editor/", "_blank", "noopener,noreferrer");

    // Before the site joins the tab, a new page reloads the frame.
    fireEvent.click(screen.getByTestId("documentation-home"));
    await waitFor(() => expect(frame().getAttribute("src")).toBe("/docs/index.html"));
    act(() => navigateDocumentationSession(session.id, "/scripting/class/branch#outputs"));
    await waitFor(() => expect(frame().getAttribute("src")).toBe(shellFor("/docs/scripting/class/branch#outputs")));
  });
});
