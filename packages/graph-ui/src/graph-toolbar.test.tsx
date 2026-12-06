import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphActionsIsland, type GraphToolbarActionButton } from "./graph-toolbar";

afterEach(cleanup);

function formatAction(overrides: Partial<GraphToolbarActionButton> = {}): GraphToolbarActionButton {
  return {
    id: "format",
    label: "Format",
    icon: null,
    disabled: false,
    onClick: vi.fn(),
    testId: "graph-format",
    menu: [{ id: "format-whole", label: "Format Whole Graph", onSelect: vi.fn(), testId: "graph-format-whole" }],
    ...overrides,
  };
}

async function openMore() {
  await act(async () => {
    fireEvent.click(screen.getByTestId("graph-toolbar-more"));
  });
}

describe("GraphActionsIsland More menu", () => {
  it("lists an overflowed action's hold menu right after it, since a dropdown has no hold", async () => {
    const format = formatAction();
    const copy: GraphToolbarActionButton = { id: "copy", label: "Copy", icon: null, disabled: false, onClick: vi.fn(), testId: "graph-copy" };
    render(<GraphActionsIsland actions={[copy, format]} overflow={["copy", "format"]} />);
    await openMore();
    const items = Array.from(document.querySelectorAll("[data-testid^='graph-toolbar-more-']"), (item) => item.getAttribute("data-testid"));
    expect(items).toEqual(["graph-toolbar-more-copy", "graph-toolbar-more-format", "graph-toolbar-more-format-whole"]);
    expect(screen.getByTestId("graph-toolbar-more-format-whole").textContent).toBe("Format Whole Graph");
    await act(async () => {
      fireEvent.click(screen.getByTestId("graph-toolbar-more-format-whole"));
    });
    expect(format.menu![0]!.onSelect).toHaveBeenCalledTimes(1);
    expect(format.onClick).not.toHaveBeenCalled();
  });

  it("disables the hold menu's entries with their action", async () => {
    render(<GraphActionsIsland actions={[formatAction({ disabled: true })]} overflow={["format"]} />);
    await openMore();
    expect(screen.getByTestId("graph-toolbar-more-format-whole").getAttribute("aria-disabled")).toBe("true");
  });
});
