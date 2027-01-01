import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { SearchEntry } from "@haptic/assets";
import { setTouchUi } from "@haptic/editor-kit";
import { GlobalSearchDialog } from "./global-search-dialog";

const hits: SearchEntry[] = Array.from({ length: 40 }, (_, index) => ({
  id: `class:Hit${index}`,
  kind: "class",
  label: `Hit ${index}`,
  keywords: ["hit"],
  target: { kind: "class", classId: `Hit${index}`, path: `assets/Hit${index}.class.hasset`, guid: `hit-${index}` },
}));

const searchState = vi.hoisted(() => ({
  status: "ready" as "idle" | "pending" | "ready",
  results: null as ((needle: string) => SearchEntry[]) | null,
  beginSearchRebuild: vi.fn(),
  cancelSearchRebuild: vi.fn(),
  openSearchResult: vi.fn<(entry: SearchEntry) => Promise<void>>(async () => {}),
}));

vi.mock("../context/project-search-context", () => ({
  useProjectSearch: () => ({
    query: (needle: string) =>
      searchState.status === "pending" || !needle.trim()
        ? []
        : (searchState.results?.(needle) ?? hits),
    searchStatus: searchState.status,
    beginSearchRebuild: searchState.beginSearchRebuild,
    cancelSearchRebuild: searchState.cancelSearchRebuild,
    pendingTarget: null,
    clearPendingTarget: () => {},
    openSearchResult: searchState.openSearchResult,
  }),
}));

afterEach(() => {
  cleanup();
  searchState.status = "ready";
  searchState.results = null;
  searchState.beginSearchRebuild.mockClear();
  searchState.cancelSearchRebuild.mockClear();
  searchState.openSearchResult.mockClear();
});

describe("GlobalSearchDialog", () => {
  it("says why a chosen result's asset could not be opened", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    searchState.openSearchResult.mockRejectedValueOnce(new Error("The file cannot be read."));
    const { getByTestId, findByTestId } = render(<GlobalSearchDialog open onOpenChange={() => {}} />);
    fireEvent.change(getByTestId("global-search-query"), { target: { value: "hit" } });
    fireEvent.keyDown(getByTestId("global-search-query"), { key: "Enter" });
    expect((await findByTestId("global-search-open-error")).textContent).toContain("The file cannot be read.");
    error.mockRestore();
  });

  it("says nothing when the asset was deleted or its project closed while it loaded", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    searchState.openSearchResult.mockRejectedValueOnce(new DOMException("The document's project was closed", "AbortError"));
    const { getByTestId, queryByTestId } = render(<GlobalSearchDialog open onOpenChange={() => {}} />);
    fireEvent.change(getByTestId("global-search-query"), { target: { value: "hit" } });
    fireEvent.keyDown(getByTestId("global-search-query"), { key: "Enter" });
    await act(async () => {});
    expect(queryByTestId("global-search-open-error")).toBeNull();
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("stays open on a built-in class, which has nothing to open", () => {
    const onOpenChange = vi.fn();
    searchState.results = () => [{ id: "class:GameInstance", kind: "class", label: "GameInstance", description: "Engine class", keywords: [], target: { kind: "class", classId: "GameInstance" } }];
    const { getByTestId } = render(<GlobalSearchDialog open onOpenChange={onOpenChange} />);
    fireEvent.change(getByTestId("global-search-query"), { target: { value: "game" } });
    fireEvent.keyDown(getByTestId("global-search-query"), { key: "Enter" });
    fireEvent.click(getByTestId("global-search-item-class:GameInstance"));
    expect(searchState.openSearchResult).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("has the id of a Class shown by another name in its row's tooltip", () => {
    searchState.results = () => [
      { id: "actor:scene:first", kind: "actor", label: "First", description: "日本 Level, assets/garden.scene.hasset", tooltip: "日本 Level (Level_c477a4)", ofClass: "Level_c477a4", keywords: [], target: { kind: "scene-actor", scenePath: "assets/garden.scene.hasset", sceneType: "Scene", actorId: "first" } },
    ];
    const { getByTestId } = render(<GlobalSearchDialog open onOpenChange={() => {}} />);
    fireEvent.change(getByTestId("global-search-query"), { target: { value: "first" } });
    expect(getByTestId("global-search-item-actor:scene:first").title).toBe("日本 Level (Level_c477a4)");
  });

  it("shows the folder of each Class whose name another result has", () => {
    const entry = (classId: string, label: string, path: string): SearchEntry => ({ id: `class:${classId}`, kind: "class", label, description: "extends Actor", keywords: [], target: { kind: "class", classId, path, guid: classId } });
    searchState.results = () => [entry("Enemy", "Enemy", "assets/Enemy.class.hasset"), entry("Enemy_2", "Enemy", "assets/Forest/Enemy_2.class.hasset"), entry("EnemyBase", "EnemyBase", "assets/EnemyBase.class.hasset")];
    const { getAllByRole, getByTestId } = render(<GlobalSearchDialog open onOpenChange={() => {}} />);
    fireEvent.change(getByTestId("global-search-query"), { target: { value: "enemy" } });
    expect(getAllByRole("option").map((row) => [row.querySelector(".truncate")?.textContent, row.title])).toEqual([
      ["Enemy (Content)", "Enemy (Enemy)"], ["Enemy (Content/Forest)", "Enemy (Enemy_2)"], ["EnemyBase", ""],
    ]);
  });

  it("gives focus back to what had it when closed", async () => {
    const page = (open: boolean) => <><button>Sort</button><GlobalSearchDialog open={open} onOpenChange={() => {}} /></>;
    const { getByRole, getByTestId, rerender } = render(page(false));
    getByRole("button", { name: "Sort" }).focus();
    rerender(page(true));
    await waitFor(() => expect(document.activeElement).toBe(getByTestId("global-search-query")));
    rerender(page(false));
    await waitFor(() => expect(document.activeElement).toBe(getByRole("button", { name: "Sort" })));
  });

  it("navigates results from the query and opens the active result with Enter", () => {
    const close = vi.fn();
    const { getByTestId, getAllByRole } = render(
      <GlobalSearchDialog open onOpenChange={close} />,
    );
    const input = getByTestId("global-search-query");
    fireEvent.change(input, { target: { value: "hit" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    const selected = getAllByRole("option").find(
      (option) => option.getAttribute("aria-selected") === "true",
    );
    expect(selected?.textContent).toContain("Hit 1");
    expect(input.getAttribute("aria-activedescendant")).toBe(selected?.id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(searchState.openSearchResult).toHaveBeenCalledWith(hits[1]);
    expect(close).toHaveBeenCalledWith(false);
  });

  it("resets keyboard selection for a new query and ignores Enter during composition or indexing", () => {
    const { getByTestId, rerender } = render(
      <GlobalSearchDialog open onOpenChange={() => {}} />,
    );
    const input = getByTestId("global-search-query");
    fireEvent.change(input, { target: { value: "hit" } });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.change(input, { target: { value: "another" } });
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(searchState.openSearchResult).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(searchState.openSearchResult).toHaveBeenCalledWith(hits[0]);
    searchState.openSearchResult.mockClear();
    searchState.status = "pending";
    rerender(<GlobalSearchDialog open onOpenChange={() => {}} />);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(searchState.openSearchResult).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
  });

  it("opens the hit for the typed text when Enter arrives before the result list catches up", async () => {
    const hit = (label: string): SearchEntry => ({
      id: `class:${label}`,
      kind: "class",
      label,
      keywords: [],
      target: { kind: "class", classId: label, path: `assets/${label}.class.hasset` },
    });
    const alpha = hit("Alpha");
    const beta = hit("Beta");
    searchState.results = (needle) => (needle.trim() === "beta" ? [beta] : [alpha]);
    const close = vi.fn();
    const { getByTestId, queryByTestId } = render(
      <GlobalSearchDialog open onOpenChange={close} />,
    );
    const input = getByTestId("global-search-query") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "alpha" } });
    expect(getByTestId("global-search-item-class:Alpha")).toBeTruthy();

    // Schedule as a browser does: the typed text commits with the input
    // event, while the result list renders later at low priority.
    const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const actEnvironment = environment.IS_REACT_ACT_ENVIRONMENT;
    environment.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!
        .set!.call(input, "beta");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      expect(input.value).toBe("beta");
      expect(queryByTestId("global-search-item-class:Alpha")).toBeTruthy();

      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      expect(searchState.openSearchResult).toHaveBeenCalledWith(beta);
      expect(searchState.openSearchResult).not.toHaveBeenCalledWith(alpha);
      expect(close).toHaveBeenCalledWith(false);
      await waitFor(() =>
        expect(getByTestId("global-search-item-class:Beta")).toBeTruthy(),
      );
    } finally {
      environment.IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    }
  });

  it("explains its keys, except in the touch layout", () => {
    const { getByTestId, getByText, queryByText, rerender } = render(<GlobalSearchDialog open onOpenChange={() => {}} />);
    expect(getByTestId("global-search-query")).toBeTruthy();
    expect(getByText("Navigate")).toBeTruthy();
    try {
      act(() => setTouchUi(true));
      rerender(<GlobalSearchDialog open onOpenChange={() => {}} />);
      expect(queryByText("Navigate")).toBeNull();
    } finally {
      act(() => setTouchUi(false));
    }
  });

  it("rebuilds when opened and cancels when closed", () => {
    const { rerender } = render(
      <GlobalSearchDialog open onOpenChange={() => {}} />,
    );
    expect(searchState.beginSearchRebuild).toHaveBeenCalled();
    rerender(<GlobalSearchDialog open={false} onOpenChange={() => {}} />);
    expect(searchState.cancelSearchRebuild).toHaveBeenCalled();
  });

  it("shows a pending empty state instead of no matches while indexing", () => {
    searchState.status = "pending";
    const { getByTestId, queryByTestId } = render(
      <GlobalSearchDialog open onOpenChange={() => {}} />,
    );
    expect(getByTestId("global-search-pending")).toBeTruthy();
    fireEvent.change(getByTestId("global-search-query"), {
      target: { value: "hit" },
    });
    expect(getByTestId("global-search-pending")).toBeTruthy();
    expect(queryByTestId("global-search-no-matches")).toBeNull();
    expect(queryByTestId("global-search-group-class")).toBeNull();
  });
});
