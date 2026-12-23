import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { OpenDocument } from "../services/document-service";
import { WindowsMenu } from "./windows-menu";

const state = vi.hoisted(() => ({
  activeDocumentId: "scene:assets/Main.scene.hasset" as string | null,
  resetDockLayout: () => {},
  /** Closed windows by document. */
  closed: {} as Record<string, string>,
  // One function for the provider's lifetime, as the app's document actions are.
  isDockWindowOpen: (id: string): boolean => state.closed[state.activeDocumentId ?? ""] !== id,
  getOpenDockWindowCount: () => 5,
}));

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    projectName: "Game",
    activeDocumentId: state.activeDocumentId,
    sceneMode: "design",
    openDocuments: [
      { id: "scene:assets/Main.scene.hasset", ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" } } as OpenDocument,
      ...["Hero", "Rock"].map((name) => ({ id: `graph:assets/${name}.class.hasset`, ref: { kind: "graph", path: `assets/${name}.class.hasset`, label: name } }) as OpenDocument),
    ],
    isDockWindowOpen: state.isDockWindowOpen,
    getOpenDockWindowCount: state.getOpenDockWindowCount,
    resetDockLayout: state.resetDockLayout,
  })),
);

afterEach(() => {
  cleanup();
  state.activeDocumentId = "scene:assets/Main.scene.hasset";
});

describe("WindowsMenu", () => {
  it("ends with Reset Layout below a separator, resetting the active document's layout", () => {
    const reset = vi.fn();
    state.resetDockLayout = reset;
    render(<WindowsMenu />);
    fireEvent.click(screen.getByTestId("windows-menu"));
    const items = [...screen.getByTestId("windows-menu-content").querySelectorAll("[role^='menuitem']")];
    expect(items.at(-1)?.textContent).toBe("Reset Layout");
    expect(items.at(-2)?.getAttribute("role")).toBe("menuitemcheckbox");
    expect(screen.getByTestId("windows-menu-content").querySelector("[role='separator']")).not.toBeNull();
    fireEvent.click(screen.getByTestId("windows-menu-reset-layout"));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it("checks the windows of the document in front, also when both show equally many", () => {
    state.closed = { "graph:assets/Hero.class.hasset": "inspector", "graph:assets/Rock.class.hasset": "compiler-results" };
    state.activeDocumentId = "graph:assets/Hero.class.hasset";
    const view = render(<WindowsMenu />);
    fireEvent.click(screen.getByTestId("windows-menu"));
    const checked = (id: string) => screen.getByTestId(`windows-menu-${id}`).getAttribute("aria-checked");
    expect([checked("inspector"), checked("compiler-results")]).toEqual(["false", "true"]);
    state.activeDocumentId = "graph:assets/Rock.class.hasset";
    view.rerender(<WindowsMenu />);
    expect([checked("inspector"), checked("compiler-results")]).toEqual(["true", "false"]);
  });

  it("is unavailable with no document open", () => {
    state.activeDocumentId = null;
    render(<WindowsMenu />);
    expect((screen.getByTestId("windows-menu") as HTMLButtonElement).disabled).toBe(true);
  });
});
