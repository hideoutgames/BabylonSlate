import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { OpenDocument } from "../services/document-service";
import { WindowsMenu } from "./windows-menu";

const state = vi.hoisted(() => ({
  activeDocumentId: "scene:assets/Main.scene.hasset" as string | null,
  resetDockLayout: () => {},
}));

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    projectName: "Game",
    activeDocumentId: state.activeDocumentId,
    sceneMode: "design",
    openDocuments: [
      { id: "scene:assets/Main.scene.hasset", ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" } } as OpenDocument,
    ],
    isDockWindowOpen: () => true,
    getOpenDockWindowCount: () => 5,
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

  it("is unavailable with no document open", () => {
    state.activeDocumentId = null;
    render(<WindowsMenu />);
    expect((screen.getByTestId("windows-menu") as HTMLButtonElement).disabled).toBe(true);
  });
});
