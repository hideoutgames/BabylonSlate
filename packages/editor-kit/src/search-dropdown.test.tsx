import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SearchDropdown } from "./search-dropdown";
import { setTouchUi } from "./touch-ui";

const items = [
  { id: "a", label: "Alpha", description: "first" },
  { id: "b", label: "Beta", description: "second" },
];

describe("SearchDropdown", () => {
  afterEach(() => {
    cleanup();
  });

  it("filters rows as the query changes and reports the selection", () => {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <SearchDropdown
        open
        onOpenChange={onOpenChange}
        title="Tile Palette"
        items={items}
        onSelect={onSelect}
        data-testid="palette"
      >
        <button type="button">Palette</button>
      </SearchDropdown>,
    );

    fireEvent.change(screen.getByTestId("palette-query"), {
      target: { value: "beta" },
    });
    expect(screen.queryByTestId("search-item-a")).toBeNull();

    screen.getByTestId("search-item-b").click();
    expect(onSelect).toHaveBeenCalledWith("b");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("lets Escape close the menu even when the search field is focused", () => {
    const onOpenChange = vi.fn();
    render(
      <SearchDropdown
        open
        onOpenChange={onOpenChange}
        title="Keys"
        items={items}
        onSelect={() => {}}
        data-testid="palette"
      >
        <button type="button">Palette</button>
      </SearchDropdown>,
    );
    fireEvent.keyDown(screen.getByTestId("palette-query"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("takes the best match with Enter while searching, and shows which row that is", async () => {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <SearchDropdown
        open
        onOpenChange={onOpenChange}
        title="New Asset"
        items={[{ id: "structure", label: "Structure", description: "Fields, enums and more" }, { id: "enum", label: "Enum" }, { id: "sound", label: "Sound" }]}
        onSelect={onSelect}
        data-testid="palette"
      >
        <button type="button">New Asset</button>
      </SearchDropdown>,
    );
    const query = screen.getByTestId("palette-query");
    await waitFor(() => expect(document.activeElement).toBe(query));
    const entered = () => document.querySelector("[data-enter]")?.getAttribute("data-testid") ?? null;
    // Nothing typed, nothing chosen.
    expect(entered()).toBeNull();
    fireEvent.keyDown(query, { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();

    // Structure is listed first, for its description.
    fireEvent.change(query, { target: { value: "enum" } });
    expect(entered()).toBe("search-item-enum");
    expect(query.getAttribute("aria-activedescendant")).toBe(screen.getByTestId("search-item-enum").id);
    fireEvent.keyDown(query, { key: "Enter", isComposing: true });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(query, { key: "Enter" });
    expect(onSelect.mock.calls).toEqual([["enum"]]);
    expect(onOpenChange).toHaveBeenCalledWith(false);

    onSelect.mockClear();
    fireEvent.change(query, { target: { value: "missing" } });
    fireEvent.keyDown(query, { key: "Enter" });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("focuses its search however it opens, but not from a tap in the touch layout, where a keyboard would cover the list", async () => {
    onTestFinished(() => { vi.unstubAllGlobals(); setTouchUi(false); });
    const openMenu = (touch: boolean) => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: touch, media: query, addEventListener() {}, removeEventListener() {} }));
      setTouchUi(touch);
      return render(
        <SearchDropdown open title="Keys" items={items} onSelect={() => {}} data-testid="palette">
          <button type="button">Palette</button>
        </SearchDropdown>,
      );
    };
    const view = openMenu(false);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("palette-query")));
    view.unmount();
    openMenu(true);
    await waitFor(() => expect(screen.getByTestId("palette").contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(screen.getByTestId("palette-query"));
  });

  it("goes on from the highlighted match with the arrow keys", async () => {
    render(
      <SearchDropdown
        open
        title="New Asset"
        items={["Enumerator", "Structure of Enum", "Enum", "Enum Set"].map((label) => ({ id: label, label }))}
        onSelect={() => {}}
        data-testid="palette"
      >
        <button type="button">New Asset</button>
      </SearchDropdown>,
    );
    const query = screen.getByTestId("palette-query");
    const press = async (from: Element, key: string, to: string) => {
      fireEvent.keyDown(from, { key });
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(`search-item-${to}`)));
    };
    for (const [key, first, second] of [["ArrowDown", "Enum Set", "Enumerator"], ["ArrowUp", "Structure of Enum", "Enumerator"]] as const) {
      await waitFor(() => { query.focus(); expect(document.activeElement).toBe(query); });
      fireEvent.change(query, { target: { value: "enum" } });
      await press(query, key, first);
      await press(document.activeElement!, key, second);
    }
  });

  it("moves from the search field into the results with the arrow keys", async () => {
    const onSelect = vi.fn();
    render(
      <SearchDropdown
        open
        onOpenChange={() => {}}
        title="Keys"
        items={items}
        onSelect={onSelect}
        data-testid="palette"
      >
        <button type="button">Palette</button>
      </SearchDropdown>,
    );
    const query = screen.getByTestId("palette-query");
    // The menu focuses the search field itself a moment after it opens; a key
    // sent before that would have its focus move undone by it.
    await waitFor(() => {
      expect(document.activeElement).toBe(query);
    });
    fireEvent.keyDown(query, { key: "ArrowDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("search-item-a"));
    });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("search-item-b"));
    });
    fireEvent.click(document.activeElement!);
    expect(onSelect).toHaveBeenCalledWith("b");
  });

  it("renders group headers for consecutive items that share a group", () => {
    render(
      <SearchDropdown
        open
        onOpenChange={() => {}}
        title="Keys"
        items={[
          { id: "a", label: "A", group: "Letters" },
          { id: "w", label: "W", group: "Letters" },
          { id: "1", label: "1", group: "Digits" },
        ]}
        onSelect={() => {}}
        data-testid="keys"
      >
        <button type="button">Keys</button>
      </SearchDropdown>,
    );
    const labels = screen
      .getAllByRole("group")
      .flatMap((group) =>
        [...group.querySelectorAll("[data-slot='dropdown-menu-label']")].map(
          (node) => node.textContent,
        ),
      );
    expect(labels).toContain("Letters");
    expect(labels).toContain("Digits");
    expect(screen.getByTestId("search-item-a")).toBeTruthy();
    expect(screen.getByTestId("search-item-1")).toBeTruthy();
  });

  it("hides empty groups when filtering", () => {
    render(
      <SearchDropdown
        open
        onOpenChange={() => {}}
        title="Keys"
        items={[
          { id: "a", label: "A", group: "Letters" },
          { id: "1", label: "1", group: "Digits" },
        ]}
        onSelect={() => {}}
        data-testid="keys"
      >
        <button type="button">Keys</button>
      </SearchDropdown>,
    );
    fireEvent.change(screen.getByTestId("keys-query"), {
      target: { value: "digit" },
    });
    const labels = [...document.querySelectorAll("[data-slot='dropdown-menu-label']")].map(
      (node) => node.textContent,
    );
    expect(labels).toContain("Digits");
    expect(labels).not.toContain("Letters");
    expect(screen.queryByTestId("search-item-a")).toBeNull();
    expect(screen.getByTestId("search-item-1")).toBeTruthy();
  });

  it("shows the empty label when nothing matches", () => {
    render(
      <SearchDropdown
        open
        onOpenChange={() => {}}
        title="Tile Palette"
        items={items}
        emptyLabel="No matches"
        onSelect={() => {}}
        data-testid="palette"
      >
        <button type="button">Palette</button>
      </SearchDropdown>,
    );
    fireEvent.change(screen.getByTestId("palette-query"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText("No matches")).toBeTruthy();
  });

  it("caps the popup at the room the menu positioner reports, not at a fixed height alone", () => {
    render(
      <SearchDropdown open title="Types" items={items} onSelect={() => {}} data-testid="palette">
        <button type="button">Types</button>
      </SearchDropdown>,
    );
    // jsdom lays nothing out, so the class is the contract: a plain `max-h-*` replaces the
    // menu's `max-h-(--available-height)` and lets a popup near the window edge run off
    // screen with its last rows out of reach.
    const popup = screen.getByTestId("palette");
    const heights = popup.className.split(/\s+/).filter((name) => name.startsWith("max-h-"));
    expect(heights).toHaveLength(1);
    expect(heights[0]).toMatch(/^max-h-\[min\(.*var\(--available-height\)\)\]$/);
  });

  it("fades the results edges while rows continue past them, and stops at each end", () => {
    render(
      <SearchDropdown open title="Types" items={items} onSelect={() => {}} data-testid="palette">
        <button type="button">Types</button>
      </SearchDropdown>,
    );
    // The fade masks the scroller itself, so it begins at the same edge that clips the rows.
    const results = screen.getByTestId("palette-results");
    expect(results.hasAttribute("data-fade-below")).toBe(false);
    expect(results.hasAttribute("data-fade-above")).toBe(false);
    Object.defineProperties(results, {
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 300 },
    });
    fireEvent.scroll(results);
    expect(results.hasAttribute("data-fade-below")).toBe(true);
    expect(results.hasAttribute("data-fade-above")).toBe(false);
    results.scrollTop = 100;
    fireEvent.scroll(results);
    expect(results.hasAttribute("data-fade-above")).toBe(true);
    expect(results.hasAttribute("data-fade-below")).toBe(true);
    results.scrollTop = 200;
    fireEvent.scroll(results);
    expect(results.hasAttribute("data-fade-below")).toBe(false);
    expect(results.hasAttribute("data-fade-above")).toBe(true);
  });
});
