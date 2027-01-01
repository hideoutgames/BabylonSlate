import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentRef } from "@haptic/core";
import type { OpenDocument } from "../services/document-service";
import {
  clearDocumentationSessions,
  getDocumentationSession,
  recordDocumentationPage,
} from "../services/documentation-sessions";
import { documentationDocumentId, openDocumentationPage } from "./documentation-tab";
import { publishedDocumentationUrl, documentationSiteRoot } from "./documentation";

afterEach(() => clearDocumentationSessions());

function tabs() {
  const open: string[] = [];
  return {
    open,
    getOpenDocuments: () => open.map((id) => ({ id }) as OpenDocument),
    openTransientDocument: vi.fn((ref: DocumentRef) => {
      const id = `${ref.kind}:${ref.path}`;
      if (!open.includes(id)) open.push(id);
      return id;
    }),
  };
}

describe("openDocumentationPage", () => {
  it("opens a tab that returns to the active document, then navigates it", () => {
    const actions = tabs();
    const id = openDocumentationPage(actions, "graph:a", "/scripting/class/branch");
    const session = id.slice("documentation:".length);
    expect(id).toBe(documentationDocumentId(session));
    expect(getDocumentationSession(session)).toMatchObject({ history: ["/scripting/class/branch"], returnTo: "graph:a" });

    recordDocumentationPage(session, "/scripting/class/branch", "Branch");
    expect(openDocumentationPage(actions, id, "/components/light#intensity")).toBe(id);
    expect(actions.openTransientDocument).toHaveBeenLastCalledWith({ kind: "documentation", path: session, label: "Documentation: Branch" });
    expect(getDocumentationSession(session)).toMatchObject({
      history: ["/scripting/class/branch", "/components/light#intensity"],
      index: 1,
      returnTo: "graph:a",
    });
    // Used again from another tab, it returns to that one.
    openDocumentationPage(actions, "scene:b", "/scenes/");
    expect(getDocumentationSession(session)?.returnTo).toBe("scene:b");
  });

  it("opens another tab on request, and a new one once the tab is closed", () => {
    const actions = tabs();
    const first = openDocumentationPage(actions, null, "/");
    const second = openDocumentationPage(actions, first, "/editor/", { newTab: true });
    expect(second).not.toBe(first);
    expect(getDocumentationSession(second.slice("documentation:".length))?.returnTo).toBe(first);
    actions.open.length = 0;
    expect(openDocumentationPage(actions, null, "/")).not.toBe(second);
  });
});

describe("documentation URLs", () => {
  it("serves the bundled site under the editor's base and opens pages on the published site", () => {
    expect(documentationSiteRoot("/")).toBe("/docs/");
    expect(documentationSiteRoot("/BabylonSlate/")).toBe("/BabylonSlate/docs/");
    expect(publishedDocumentationUrl("/")).toBe("https://hideoutgames.github.io/BabylonSlate/docs/");
    expect(publishedDocumentationUrl("/components/light#intensity")).toBe(
      "https://hideoutgames.github.io/BabylonSlate/docs/components/light#intensity",
    );
  });
});
