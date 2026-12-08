import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDocumentationSessions,
  createDocumentationSession,
  documentationReturnDocumentId,
  documentationTabLabel,
  getDocumentationSession,
  latestDocumentationSession,
  markDocumentationSessionActive,
  navigateDocumentationSession,
  recordDocumentationPage,
  removeDocumentationSession,
  stepDocumentationSession,
  subscribeDocumentationSessions,
} from "./documentation-sessions";

afterEach(() => clearDocumentationSessions());

describe("documentation sessions", () => {
  it("keeps the tab's own history: Back and Forward request loads, a new page drops the pages ahead", () => {
    const session = createDocumentationSession("/", "graph:a");
    expect(documentationReturnDocumentId(session.id)).toBe("graph:a");
    navigateDocumentationSession(session.id, "/editor/");
    navigateDocumentationSession(session.id, "/components/light");
    stepDocumentationSession(session.id, -1);
    stepDocumentationSession(session.id, -1);
    stepDocumentationSession(session.id, -1);
    expect(getDocumentationSession(session.id)).toMatchObject({ index: 0, request: 5 });
    stepDocumentationSession(session.id, 1);
    navigateDocumentationSession(session.id, "/assets/material#parameters");
    expect(getDocumentationSession(session.id)).toMatchObject({
      history: ["/", "/editor/", "/assets/material#parameters"],
      index: 2,
      request: 7,
    });
  });

  it("records pages followed inside the frame without a load request and titles the shown page", () => {
    const session = createDocumentationSession("/editor/", null);
    const listener = vi.fn();
    const unsubscribe = subscribeDocumentationSessions(listener);
    recordDocumentationPage(session.id, "/editor/", "Editor");
    expect(getDocumentationSession(session.id)).toMatchObject({ history: ["/editor/"], title: "Editor", request: 1 });
    recordDocumentationPage(session.id, "/editor/", "Editor");
    expect(listener).toHaveBeenCalledTimes(1);
    recordDocumentationPage(session.id, "/scripting/class/branch", "Branch");
    expect(getDocumentationSession(session.id)).toMatchObject({
      history: ["/editor/", "/scripting/class/branch"],
      index: 1,
      title: "Branch",
      request: 1,
    });
    unsubscribe();
  });

  it("reuses the open tab that was in front most recently", () => {
    const first = createDocumentationSession("/", null);
    const second = createDocumentationSession("/", null);
    markDocumentationSessionActive(first.id);
    expect(latestDocumentationSession(() => true)?.id).toBe(first.id);
    expect(latestDocumentationSession((id) => id === second.id)?.id).toBe(second.id);
    removeDocumentationSession(first.id);
    expect(latestDocumentationSession(() => true)?.id).toBe(second.id);
    expect(latestDocumentationSession(() => false)).toBeUndefined();
  });

  it("names the tab after the page", () => {
    expect(documentationTabLabel("")).toBe("Documentation");
    expect(documentationTabLabel("Branch")).toBe("Documentation: Branch");
  });
});
