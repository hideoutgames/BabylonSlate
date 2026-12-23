import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { resetSessionTrail, sessionTrailEvents } from "@haptic/core";
import { WorkspaceErrorBoundary } from "./workspace-error-boundary";

afterEach(() => {
  cleanup();
  resetSessionTrail();
});

function Boom(): never {
  throw new Error("scene settings.grid is missing");
}

describe("WorkspaceErrorBoundary", () => {
  it("retries a failed document without removing sibling chrome", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let failed = true;
    function Document() {
      if (failed) throw new Error("Temporary load failure");
      return <div>Document Ready</div>;
    }
    try {
      render(<><div>Editor Chrome</div><WorkspaceErrorBoundary><Document /></WorkspaceErrorBoundary></>);
      failed = false;
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(screen.getByText("Document Ready")).toBeTruthy();
      expect(screen.getByText("Editor Chrome")).toBeTruthy();
      expect(screen.queryByTestId("workspace-error")).toBeNull();
    } finally { spy.mockRestore(); }
  });
  it("shows a failed background document only once its tab is in front", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const view = render(<WorkspaceErrorBoundary active={false}><Boom /></WorkspaceErrorBoundary>);
      expect(screen.queryByRole("alert")).toBeNull();
      view.rerender(<WorkspaceErrorBoundary active><Boom /></WorkspaceErrorBoundary>);
      expect(screen.getByRole("alert").textContent).toContain("scene settings.grid is missing");
    } finally { spy.mockRestore(); }
  });
  it("keeps sibling chrome mounted when a document panel throws", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <div>
        <div data-testid="editor-chrome-bar">Chrome</div>
        <WorkspaceErrorBoundary>
          <Boom />
        </WorkspaceErrorBoundary>
      </div>,
    );
    expect(screen.getByTestId("editor-chrome-bar")).toBeTruthy();
    expect(screen.getByTestId("workspace-error")).toBeTruthy();
    expect(screen.getByTestId("workspace-error").textContent).toContain(
      "scene settings.grid is missing",
    );
    // Reloading cannot repair a document's own data; only a chunk that didn't load offers it.
    expect(screen.queryByRole("button", { name: "Reload Editor" })).toBeNull();
    // The red screen is recorded for the next report, with the component that threw.
    expect(sessionTrailEvents().at(-1)).toMatchObject({ kind: "error screen" });
    expect(sessionTrailEvents().at(-1)!.detail).toMatch(/^Couldn't Open Document: Error: scene settings\.grid is missing \| in at Boom/);
    spy.mockRestore();
  });
});
