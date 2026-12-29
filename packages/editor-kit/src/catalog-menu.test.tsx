import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CatalogMenu, type CatalogMenuItem } from "./catalog-menu";
import { setTouchUi } from "./touch-ui";

afterEach(() => {
  cleanup();
});

const items: CatalogMenuItem[] = [
  { id: "mentions", title: "Late Entry", category: "Alpha", description: "Runs after the beta step." },
  { id: "named", title: "Beta Step", category: "Zulu" },
];

/** Title matches first, then description matches. */
const titleFirst = (all: readonly CatalogMenuItem[], query: string) => {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...all];
  const byTitle = all.filter((item) => item.title.toLowerCase().includes(needle));
  const byDescription = all.filter(
    (item) => !byTitle.includes(item) && (item.description ?? "").toLowerCase().includes(needle),
  );
  return [...byTitle, ...byDescription];
};

function renderMenu(rankedSearch: boolean, onSelect = vi.fn()) {
  const view = render(
    <CatalogMenu
      open
      onOpenChange={() => {}}
      title="Pick"
      items={items}
      onSelect={onSelect}
      filterItems={titleFirst}
      rankedSearch={rankedSearch}
      searchLabel="Search"
      searchPlaceholder="Search"
      treeLabel="Entries"
      data-testid="menu"
    />,
  );
  const search = view.getByPlaceholderText("Search");
  const categories = () =>
    [...document.querySelectorAll('[data-testid^="menu-category-"]')].map((el) =>
      el.getAttribute("data-testid"),
    );
  return { ...view, search, categories, onSelect };
}

describe("CatalogMenu default search", () => {
  it("finds an item by its words in another order, over its title and description", () => {
    render(<CatalogMenu open onOpenChange={() => {}} title="Pick" items={items} onSelect={() => {}} searchLabel="Search" searchPlaceholder="Search"
      treeLabel="Entries" data-testid="menu" />);
    fireEvent.change(screen.getByPlaceholderText("Search"), { target: { value: "beta late" } });
    expect(screen.getByTestId("menu-item-mentions")).toBeTruthy();
    expect(screen.queryByTestId("menu-item-named")).toBeNull();
  });
});

describe("CatalogMenu ranked search", () => {
  it("lists categories by best match and highlights the row Enter adds", () => {
    const { search, categories, getByTestId, onSelect } = renderMenu(true);
    expect(categories()).toEqual(["menu-category-Alpha", "menu-category-Zulu"]);
    expect(document.querySelector('[data-active="true"]')).toBeNull();

    fireEvent.change(search, { target: { value: "beta" } });
    expect(categories()).toEqual(["menu-category-Zulu", "menu-category-Alpha"]);
    const target = getByTestId("menu-item-named");
    expect(target.getAttribute("data-active")).toBe("true");
    expect(search.getAttribute("aria-activedescendant")).toBe(target.id);

    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(items[1]);
  });

  it("returns to the A-Z tree when the query is cleared", () => {
    const { search, categories } = renderMenu(true);
    fireEvent.change(search, { target: { value: "beta" } });
    fireEvent.change(search, { target: { value: "" } });
    expect(categories()).toEqual(["menu-category-Alpha", "menu-category-Zulu"]);
    expect(document.querySelector('[data-active="true"]')).toBeNull();
  });

  it("keeps A-Z categories and an unhighlighted first row unless it opts in", () => {
    const { search, categories, onSelect } = renderMenu(false);
    fireEvent.change(search, { target: { value: "beta" } });
    expect(categories()).toEqual(["menu-category-Alpha", "menu-category-Zulu"]);
    expect(document.querySelector('[data-active="true"]')).toBeNull();
    expect(search.getAttribute("aria-activedescendant")).toBeNull();

    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(items[0]);
  });
});

describe("CatalogMenu leading categories", () => {
  const spread: CatalogMenuItem[] = [
    { id: "a", title: "A", category: "Alpha" },
    { id: "m", title: "M", category: "Mike" },
    { id: "z", title: "Z", category: "Zulu" },
    { id: "t", title: "T", category: "Tango" },
  ];
  function categoriesFor(props: { leadingCategories?: string[]; trailingCategories?: string[] }) {
    render(
      <CatalogMenu
        open
        onOpenChange={() => {}}
        title="Pick"
        items={spread}
        onSelect={() => {}}
        searchLabel="Search"
        searchPlaceholder="Search"
        treeLabel="Entries"
        data-testid="menu"
        {...props}
      />,
    );
    const ids = [...document.querySelectorAll('[data-testid^="menu-category-"]')].map((el) =>
      el.getAttribute("data-testid")!.slice("menu-category-".length),
    );
    cleanup();
    return ids;
  }

  it("lists leading categories first in their order, the rest A-Z, trailing last", () => {
    expect(categoriesFor({})).toEqual(["Alpha", "Mike", "Tango", "Zulu"]);
    expect(categoriesFor({ leadingCategories: ["Zulu", "Mike"] })).toEqual(["Zulu", "Mike", "Alpha", "Tango"]);
    expect(categoriesFor({ leadingCategories: ["Tango", "Absent"], trailingCategories: ["Alpha"] })).toEqual([
      "Tango",
      "Mike",
      "Zulu",
      "Alpha",
    ]);
  });
});

describe("CatalogMenu collapsed categories and row details", () => {
  const listed: CatalogMenuItem[] = [
    { id: "text", title: "Text", category: "Common" },
    { id: "audio", title: "Audio", category: "Other", detail: "Sound" },
  ];
  function renderCollapsed(open = true) {
    return render(
      <CatalogMenu
        open={open}
        onOpenChange={() => {}}
        title="Pick"
        items={listed}
        onSelect={() => {}}
        defaultCollapsedCategories={["Other"]}
        searchLabel="Search"
        searchPlaceholder="Search"
        treeLabel="Entries"
        data-testid="menu"
      />,
    );
  }

  it("starts the named categories collapsed and opens them while searching", () => {
    const view = renderCollapsed();
    expect(view.getByTestId("menu-category-Other").getAttribute("aria-expanded")).toBe("false");
    expect(view.queryByTestId("menu-item-audio")).toBeNull();
    const search = view.getByPlaceholderText("Search");
    fireEvent.change(search, { target: { value: "sound" } });
    expect(view.getByTestId("menu-item-audio").querySelector('[data-slot="catalog-menu-detail"]')?.textContent).toBe("Sound");
    fireEvent.change(search, { target: { value: "" } });
    expect(view.queryByTestId("menu-item-audio")).toBeNull();
  });

  it("collapses them again each time it opens", () => {
    const view = renderCollapsed();
    fireEvent.click(view.getByTestId("menu-category-Other"));
    expect(view.getByTestId("menu-item-audio")).toBeTruthy();
    view.rerender(
      <CatalogMenu open={false} onOpenChange={() => {}} title="Pick" items={listed} onSelect={() => {}}
        defaultCollapsedCategories={["Other"]} searchLabel="Search" searchPlaceholder="Search" treeLabel="Entries" data-testid="menu" />,
    );
    view.rerender(
      <CatalogMenu open onOpenChange={() => {}} title="Pick" items={listed} onSelect={() => {}}
        defaultCollapsedCategories={["Other"]} searchLabel="Search" searchPlaceholder="Search" treeLabel="Entries" data-testid="menu" />,
    );
    expect(view.queryByTestId("menu-item-audio")).toBeNull();
  });
});

describe("CatalogMenu anchor alignment", () => {
  function renderAnchored(anchor: { x: number; y: number }, anchorAlign?: "start" | "end") {
    const view = render(
      <CatalogMenu
        open
        onOpenChange={() => {}}
        title="Pick"
        items={items}
        onSelect={() => {}}
        anchor={anchor}
        anchorAlign={anchorAlign}
        searchLabel="Search"
        searchPlaceholder="Search"
        treeLabel="Entries"
        data-testid="menu"
      />,
    );
    const popup = view.getByTestId("menu");
    return { left: Number.parseFloat(popup.style.left), top: Number.parseFloat(popup.style.top), width: Number.parseFloat(popup.style.width) };
  }

  it("puts the top-right corner on the anchor with end alignment", () => {
    expect(renderAnchored({ x: 700, y: 90 }, "end")).toEqual({ left: 340, top: 90, width: 360 });
  });

  it("keeps the top-left corner on the anchor by default", () => {
    expect(renderAnchored({ x: 100, y: 90 })).toEqual({ left: 100, top: 90, width: 360 });
  });

  it("clamps an end-aligned popup at the left viewport edge", () => {
    expect(renderAnchored({ x: 120, y: 90 }, "end").left).toBe(8);
  });
});

describe("CatalogMenu focus on close", () => {
  /** A canvas in a dock panel, which takes the focus of a press on the canvas and starts with a button. */
  function Harness({ onSelect }: { onSelect?: () => void }) {
    const canvasRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    return (
      <div data-testid="dock-panel" tabIndex={-1}>
        <button type="button">First Button</button>
        <button type="button" data-testid="opener" onClick={() => setOpen(true)}>Open</button>
        <input data-testid="name-field" />
        <div ref={canvasRef} data-testid="canvas" tabIndex={-1} onDoubleClick={() => setOpen(true)} />
        <CatalogMenu
          open={open}
          onOpenChange={setOpen}
          title="Pick"
          items={items}
          onSelect={() => { setOpen(false); onSelect?.(); }}
          focusHost={canvasRef}
          searchLabel="Search"
          searchPlaceholder="Search"
          treeLabel="Entries"
          data-testid="menu"
        />
      </div>
    );
  }

  async function openFrom(focused: string, open: () => void) {
    act(() => screen.getByTestId(focused).focus());
    open();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("menu-search")));
  }

  it("goes to the host when a panel had it, back to a control that had it, and stays with a field that took it", async () => {
    render(<Harness />);
    await openFrom("dock-panel", () => fireEvent.doubleClick(screen.getByTestId("canvas")));
    fireEvent.keyDown(screen.getByTestId("menu-search"), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("canvas")));

    await openFrom("opener", () => fireEvent.click(screen.getByTestId("opener")));
    fireEvent.keyDown(screen.getByTestId("menu-search"), { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("opener")));
    cleanup();

    render(<Harness onSelect={() => screen.getByTestId("name-field").focus()} />);
    await openFrom("dock-panel", () => fireEvent.doubleClick(screen.getByTestId("canvas")));
    fireEvent.keyDown(screen.getByTestId("menu-search"), { key: "Enter" });
    await waitFor(() => expect(screen.queryByTestId("menu")).toBeNull());
    await act(async () => {});
    expect(document.activeElement).toBe(screen.getByTestId("name-field"));
  });
});

describe("CatalogMenu search focus", () => {
  const originalMatchMedia = window.matchMedia;
  function setPointer(coarse: boolean) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: coarse && query === "(pointer: coarse)",
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    setTouchUi(false);
  });

  function openMenu(presentation: "popup" | "panel") {
    const view = render(
      <CatalogMenu
        open
        onOpenChange={() => {}}
        title="Pick"
        items={items}
        onSelect={() => {}}
        presentation={presentation}
        searchLabel="Search"
        searchPlaceholder="Search"
        treeLabel="Entries"
        data-testid="menu"
      />,
    );
    return view.getByPlaceholderText("Search");
  }

  it.each([
    ["a fine pointer", false, false],
    ["a touch screen in Compact Mode", true, false],
  ])("focuses the search on %s, in both presentations", async (_name, coarse, touchUi) => {
    setPointer(coarse);
    setTouchUi(touchUi);
    for (const presentation of ["popup", "panel"] as const) {
      const search = openMenu(presentation);
      await waitFor(() => expect(document.activeElement).toBe(search));
      cleanup();
    }
  });

  it("leaves the search unfocused on a touch screen in the touch layout, so no keyboard covers the menu", async () => {
    setPointer(true);
    setTouchUi(true);
    for (const presentation of ["popup", "panel"] as const) {
      const search = openMenu(presentation);
      await waitFor(() => expect(screen.getByTestId("menu").contains(document.activeElement)).toBe(true));
      expect(document.activeElement).not.toBe(search);
      cleanup();
    }
  });
});

describe("CatalogMenu steps of one command", () => {
  const pins: CatalogMenuItem[] = [
    { id: "then", title: "Then", category: "Execution", keepOpen: true },
    { id: "text", title: "In String", category: "Inputs", keepOpen: true },
  ];
  const targets: CatalogMenuItem[] = [
    { id: "delay", title: "Exec", category: "Delay" },
    { id: "print", title: "Exec", category: "Print String" },
  ];

  /** A pin, then the pin to connect it to: Escape at the second step shows the first again. */
  function Command({ onDone }: { onDone: (pin: string, target: string) => void }) {
    const [open, setOpen] = useState(true);
    const [pin, setPin] = useState<string | null>(null);
    return (
      <CatalogMenu
        open={open}
        onOpenChange={setOpen}
        title={pin ? "Connect to" : "Pin to Connect"}
        items={pin ? targets : pins}
        step={pin ?? ""}
        onBack={pin ? () => setPin(null) : undefined}
        onSelect={(item) => (pin ? onDone(pin, item.id) : setPin(item.id))}
        highlightFirst
        searchLabel="Search"
        searchPlaceholder="Search"
        treeLabel="Entries"
        data-testid="menu"
      />
    );
  }

  const active = () => document.querySelector('[data-active="true"]')?.getAttribute("data-testid") ?? null;

  it("stays open through a step that keeps it open, starts each step with an empty search and closes on the last pick", async () => {
    const onDone = vi.fn();
    render(<Command onDone={onDone} />);
    const search = screen.getByTestId("menu-search") as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(search));
    // The row Enter takes is highlighted before any key, and is what the search field points a screen reader at.
    expect(active()).toBe("menu-item-then");
    expect(search.getAttribute("aria-activedescendant")).toBe(screen.getByTestId("menu-item-then").id);

    fireEvent.change(search, { target: { value: "string" } });
    expect(active()).toBe("menu-item-text");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Connect to" })).toBeTruthy();
    expect(search.value).toBe("");
    expect(document.activeElement).toBe(search);
    expect(active()).toBe("menu-item-delay");

    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onDone.mock.calls).toEqual([["text", "print"]]);
    await waitFor(() => expect(screen.queryByTestId("menu")).toBeNull());
  });

  it("goes back a step on Escape with the search emptied, and closes on Escape at the first step", async () => {
    render(<Command onDone={() => {}} />);
    const search = screen.getByTestId("menu-search") as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(search));
    fireEvent.keyDown(search, { key: "Enter" });
    expect(screen.getByRole("dialog", { name: "Connect to" })).toBeTruthy();

    fireEvent.change(search, { target: { value: "print" } });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Pin to Connect" })).toBeTruthy();
    expect(search.value).toBe("");
    expect(document.activeElement).toBe(search);
    expect(active()).toBe("menu-item-then");

    fireEvent.keyDown(search, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("menu")).toBeNull());
  });
});
