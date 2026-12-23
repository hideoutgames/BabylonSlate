import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NodeRenameField } from "./node-title";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("NodeRenameField", () => {
  it("takes the focus once the canvas shows its new node, which nothing else announces", async () => {
    // A browser focuses nothing inside a hidden element; jsdom does.
    const focus = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options) {
      if (!this.closest('[style*="hidden"]')) focus.call(this, options);
    });
    const field = (visibility: "hidden" | "visible") => (
      <>
        <button type="button">Add Node</button>
        <div style={{ visibility }}><NodeRenameField title="NewEvent" onDone={() => {}} /></div>
      </>
    );
    const frames = (count: number) => act(async () => {
      for (let frame = 0; frame < count; frame++) await new Promise((resolve) => requestAnimationFrame(resolve));
    });
    const view = render(field("hidden"));
    const input = screen.getByTestId("graph-node-rename") as HTMLInputElement;
    // The Add Node menu closes and hands the focus back while the node is still hidden.
    screen.getByRole("button", { name: "Add Node" }).focus();
    await frames(3);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add Node" }));

    view.rerender(field("visible"));
    await frames(2);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "NewEvent".length]);
  });
});
