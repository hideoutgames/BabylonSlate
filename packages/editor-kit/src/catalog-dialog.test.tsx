import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { CatalogDialog, useCatalogFilter } from "./catalog-dialog";
import { CatalogMenu } from "./catalog-menu";
import { announceDocumentationOpened } from "./documentation";

afterEach(() => {
  cleanup();
});

describe("useCatalogFilter", () => {
  it("finds a row by its words in another order", () => {
    const rows = ["Move to Actor", "Move to Point"];
    const { result, rerender } = renderHook(({ query }) => useCatalogFilter(rows, query, String), { initialProps: { query: "actor move" } });
    expect(result.current).toEqual(["Move to Actor"]);
    rerender({ query: " " });
    expect(result.current).toEqual(rows);
  });
});

describe("CatalogDialog", () => {
  it("closes when a documentation page opens, from inside it or anywhere else", () => {
    const onOpenChange = vi.fn();
    const props = {
      onOpenChange,
      title: "Settings",
      categories: [{ id: "general", label: "General" }],
      activeCategoryId: "general",
      onCategoryChange: () => {},
      search: "",
      onSearchChange: () => {},
      children: <p>General</p>,
    };
    const { rerender } = render(<CatalogDialog open {...props} />);
    act(() => announceDocumentationOpened());
    expect(onOpenChange).toHaveBeenCalledWith(false);
    onOpenChange.mockClear();
    // A closed dialog does not listen.
    rerender(<CatalogDialog open={false} {...props} />);
    act(() => announceDocumentationOpened());
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  const dialog = (props: { open: boolean; onOpenChange: (open: boolean) => void }) => (
    <CatalogDialog {...props} title="Pick" categories={[{ id: "all", label: "All" }]} activeCategoryId="all" onCategoryChange={() => {}}
      search="" onSearchChange={() => {}} data-testid="list">
      <p>Rows</p>
    </CatalogDialog>
  );
  const menu = (props: { open: boolean; onOpenChange: (open: boolean) => void }) => (
    <CatalogMenu {...props} title="Pick" items={[]} onSelect={() => {}} searchLabel="Search" searchPlaceholder="Search" treeLabel="Rows" data-testid="list" />
  );

  it.each([[true, "INPUT"], [false, "DIV"]])("focuses its search when a click opens a list to add from (%s)", async (focusSearch, tag) => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Add</button>
          <CatalogDialog open={open} onOpenChange={setOpen} focusSearch={focusSearch} title="Pick" categories={[{ id: "all", label: "All" }]}
            activeCategoryId="all" onCategoryChange={() => {}} search="" onSearchChange={() => {}} data-testid="list">
            <p>Rows</p>
          </CatalogDialog>
        </>
      );
    }
    render(<Host />);
    const button = screen.getByRole("button", { name: "Add" });
    fireEvent.pointerDown(button, { pointerType: "mouse" });
    fireEvent.click(button, { detail: 1 });
    await waitFor(() => expect(screen.getByTestId("list").contains(document.activeElement)).toBe(true));
    expect(document.activeElement!.tagName).toBe(tag);
  });

  it.each([
    ["dialog", "nothing else", dialog], ["dialog", "a field", dialog], ["dialog", "documentation", dialog],
    ["menu", "nothing else", menu], ["menu", "a field", menu], ["menu", "documentation", menu],
  ] as const)("a closing catalog %s gives the focus back to its opener unless it went elsewhere (%s took it)", async (_kind, taker, list) => {
    // A pending animation keeps the closing popup in the page until the test ends it.
    let finish = () => {};
    const finished = new Promise<void>((resolve) => { finish = resolve; });
    Object.defineProperty(Element.prototype, "getAnimations", { configurable: true, value: () => [{ finished }] });
    onTestFinished(() => { Reflect.deleteProperty(Element.prototype, "getAnimations"); });
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>Open</button>
          <input aria-label="Field" />
          {list({ open, onOpenChange: setOpen })}
        </>
      );
    }
    render(<Host />);
    const opener = screen.getByText("Open"), field = screen.getByLabelText("Field");
    opener.focus();
    fireEvent.click(opener);
    const popup = await screen.findByTestId("list");
    await waitFor(() => expect(popup.contains(document.activeElement)).toBe(true));
    if (taker === "documentation") act(() => announceDocumentationOpened());
    else fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(popup.hasAttribute("data-closed")).toBe(true));
    if (taker === "a field") field.focus();
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.queryByTestId("list")).toBeNull());
    await act(async () => {});
    expect(document.activeElement === opener).toBe(taker === "nothing else");
    if (taker === "a field") expect(document.activeElement).toBe(field);
  });

  it("changes the active category through the compact category picker", () => {
    function Catalog() {
      const [active, setActive] = useState("general");
      return (
        <CatalogDialog
          open
          onOpenChange={() => {}}
          title="Settings"
          categories={[
            { id: "general", label: "General", count: 2 },
            { id: "input", label: "Input", count: 3 },
          ]}
          groups={[{ label: "Project", ids: ["general", "input"] }]}
          activeCategoryId={active}
          onCategoryChange={setActive}
          search=""
          onSearchChange={() => {}}
          data-testid="catalog"
        >
          <p>
            {active === "general" ? "General Preferences" : "Input Preferences"}
          </p>
        </CatalogDialog>
      );
    }
    const { getByRole, getByTestId, getByText } = render(<Catalog />);
    const picker = getByRole("combobox", { name: "Category" });
    expect(picker.textContent).toContain("General");
    fireEvent.click(picker);
    const inputCategory = getByRole("option", { name: /Input/ });
    fireEvent.pointerDown(inputCategory);
    fireEvent.click(inputCategory);
    expect(picker.textContent).toContain("Input");
    expect(getByText("Input Preferences")).toBeTruthy();
    expect(
      getByTestId("catalog-category-input").getAttribute("aria-current"),
    ).toBe("true");
    expect(
      getByTestId("catalog-category-general").getAttribute("aria-current"),
    ).toBeNull();
  });

  it("scrolls the body to the top when a category is picked", () => {
    function Catalog() {
      const [active, setActive] = useState("general");
      return (
        <CatalogDialog
          open
          onOpenChange={() => {}}
          title="Settings"
          categories={[
            { id: "general", label: "General" },
            { id: "input", label: "Input" },
          ]}
          activeCategoryId={active}
          onCategoryChange={setActive}
          search=""
          onSearchChange={() => {}}
          data-testid="catalog"
        >
          <p>{active}</p>
        </CatalogDialog>
      );
    }
    const { getByTestId } = render(<Catalog />);
    const body = getByTestId("catalog-body");
    body.scrollTop = 120;
    fireEvent.click(getByTestId("catalog-category-input"));
    expect(body.scrollTop).toBe(0);
  });

  it("renders categories and search", () => {
    const onSearchChange = vi.fn();
    const onCategoryChange = vi.fn();
    const { getByTestId, getByPlaceholderText } = render(
      <CatalogDialog
        open
        onOpenChange={() => {}}
        title="Settings"
        categories={[
          { id: "general", label: "General" },
          { id: "input", label: "Input" },
        ]}
        activeCategoryId="general"
        onCategoryChange={onCategoryChange}
        search=""
        onSearchChange={onSearchChange}
        data-testid="catalog"
      >
        <div>Body</div>
      </CatalogDialog>,
    );

    expect(getByTestId("catalog")).toBeTruthy();
    expect(getByTestId("catalog-category-general")).toBeTruthy();
    fireEvent.change(getByPlaceholderText("Search"), {
      target: { value: "input" },
    });
    expect(onSearchChange).toHaveBeenCalledWith("input");
    fireEvent.click(getByTestId("catalog-category-input"));
    expect(onCategoryChange).toHaveBeenCalledWith("input");
    expect(getByTestId("catalog-body")).toBeTruthy();
    expect(document.activeElement).not.toBe(getByPlaceholderText("Search"));
  });

  it("clears search from the trailing button", () => {
    const onSearchChange = vi.fn();
    const { getByTestId } = render(
      <CatalogDialog
        open
        onOpenChange={() => {}}
        title="Settings"
        categories={[{ id: "general", label: "General" }]}
        activeCategoryId="general"
        onCategoryChange={() => {}}
        search="mesh"
        onSearchChange={onSearchChange}
        data-testid="catalog"
      >
        <div>Body</div>
      </CatalogDialog>,
    );
    getByTestId("catalog-search-clear").click();
    expect(onSearchChange).toHaveBeenCalledWith("");
  });

  it("renders grouped category headings", () => {
    const { getByText, getByTestId } = render(
      <CatalogDialog
        open
        onOpenChange={() => {}}
        title="Settings"
        categories={[
          { id: "general", label: "General" },
          { id: "input", label: "Input" },
          { id: "close", label: "Close" },
        ]}
        groups={[
          { label: "Project", ids: ["general", "input"] },
          { label: "Session", ids: ["close"] },
        ]}
        activeCategoryId="general"
        onCategoryChange={() => {}}
        search=""
        onSearchChange={() => {}}
        data-testid="catalog"
      >
        <div>Body</div>
      </CatalogDialog>,
    );

    expect(getByText("Project")).toBeTruthy();
    expect(getByText("Session")).toBeTruthy();
    expect(getByTestId("catalog-category-general")).toBeTruthy();
    expect(getByTestId("catalog-category-close")).toBeTruthy();
    expect(
      getByTestId("catalog-category-general").getAttribute("aria-current"),
    ).toBe("true");
    expect(
      getByTestId("catalog-category-input").hasAttribute("aria-current"),
    ).toBe(false);
  });
});
