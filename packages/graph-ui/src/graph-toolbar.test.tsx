import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GraphEditor } from "./graph-editor";
import { DEFAULT_GRAPH_KEYBINDS, GraphKeybindsContext } from "./graph-keybinds";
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

/** The keycaps an element shows, in order. */
const keycaps = (element: Element) => Array.from(element.querySelectorAll("[data-slot='kbd']"), (cap) => cap.textContent);

describe("graph toolbar shortcuts", () => {
  it("names the bound keys on the buttons, and none on a button without a command", async () => {
    render(
      <GraphKeybindsContext.Provider value={{ ...DEFAULT_GRAPH_KEYBINDS, duplicate: ["Alt+D"], breakLinks: [] }}>
        <GraphEditor initialGraph={{ nodes: [], edges: [] }} />
      </GraphKeybindsContext.Provider>,
    );
    const keys = (testId: string) => screen.getByTestId(testId).getAttribute("aria-keyshortcuts");
    expect(["graph-copy", "graph-paste", "graph-duplicate", "graph-delete", "graph-break-links", "graph-cut-links", "graph-tool-pan"].map(keys)).toEqual(
      ["Control+C", "Control+V", "Alt+D", "Delete", null, "Alt+X", null],
    );
    fireEvent.focus(screen.getByTestId("graph-cut-links"));
    await waitFor(() => expect(keycaps(document.querySelector("[data-slot='tooltip-content']")!)).toEqual(["Alt", "X"]));
  });
});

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

  it("shows each entry's keys", async () => {
    const format = formatAction();
    const copy: GraphToolbarActionButton = { id: "copy", label: "Copy", shortcut: "Mod+C", icon: null, disabled: false, onClick: vi.fn(), testId: "graph-copy" };
    render(<GraphActionsIsland actions={[copy, { ...format, menu: [{ ...format.menu![0]!, shortcut: "Alt+Shift+F" }] }]} overflow={["copy", "format"]} />);
    await openMore();
    expect(["copy", "format", "format-whole"].map((id) => screen.getByTestId(`graph-toolbar-more-${id}`).getAttribute("aria-keyshortcuts"))).toEqual(
      ["Control+C", null, "Alt+Shift+F"],
    );
    expect(keycaps(screen.getByTestId("graph-toolbar-more-copy"))).toEqual(["Ctrl", "C"]);
  });
});
