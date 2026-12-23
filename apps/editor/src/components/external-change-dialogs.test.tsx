import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ExternalChangeClassification } from "@haptic/assets";
import { ExternalChangeDialogs } from "./external-change-dialogs";

const LONG_PATH = "assets/FeatureTest/SceneLayers/FT_UIClickButtonWithAVeryLongDescriptiveNameThatKeepsGoing.class.hasset";
const MANY_PATHS = Array.from({ length: 30 }, (_, index) => `assets/Levels/Level${index + 1}.scene.hasset`);

const prompt = (kind: "reload-clean" | "dirty-disk", paths: string[]): ExternalChangeClassification => ({
  kind,
  changedPaths: paths,
  dirtyChangedPaths: kind === "dirty-disk" ? paths : [],
  cleanChangedPaths: kind === "reload-clean" ? paths : [],
});

function show(classification: ExternalChangeClassification) {
  const handlers = { onReloadProject: vi.fn(), onReloadDocs: vi.fn(), onKeepEdits: vi.fn(), onDismiss: vi.fn() };
  render(<ExternalChangeDialogs prompt={classification} {...handlers} />);
  return handlers;
}

afterEach(cleanup);

describe("ExternalChangeDialogs file lists", () => {
  it.each([
    ["reload-clean", "external-change-reload-clean", "external-change-reload-clean-confirm"],
    ["dirty-disk", "external-change-dirty-disk", "external-change-reload-from-disk"],
  ] as const)("%s keeps a long unbreakable path inside the popup, wrapping at its folders with the file name shown", (kind, testId, confirmId) => {
    const handlers = show(prompt(kind, [LONG_PATH]));
    const dialog = screen.getByTestId(testId);
    // One column that may shrink below its content: a long path cannot widen the popup past its maximum width, and
    // the footer laid out in the same column keeps both buttons inside it.
    expect(dialog.className).toContain("grid-cols-[minmax(0,1fr)]");

    const row = within(screen.getByTestId(`${testId}-files`)).getByRole("listitem");
    expect(row.textContent).toBe(LONG_PATH);
    expect(row.className).toContain("wrap-anywhere");
    // A line break may follow each folder separator, so the path wraps between folders before it splits a name.
    expect(row.innerHTML.match(/\/<wbr>/g)).toHaveLength(3);
    expect(within(row).getByText("FT_UIClickButtonWithAVeryLongDescriptiveNameThatKeepsGoing.class.hasset")).toBeTruthy();

    fireEvent.click(screen.getByTestId(confirmId));
    expect(handlers.onReloadDocs).toHaveBeenCalledWith([LONG_PATH]);
  });

  it("shows why Reload Project failed in its own dialog, where it can be tried again", () => {
    const failed = { kind: "reload-project" as const, changedPaths: [], dirtyChangedPaths: [], cleanChangedPaths: [], error: "The project could not be read: Unexpected end of JSON input" };
    const handlers = { onReloadProject: vi.fn(), onReloadDocs: vi.fn(), onKeepEdits: vi.fn(), onDismiss: vi.fn() };
    const { rerender } = render(<ExternalChangeDialogs prompt={{ ...failed, error: undefined }} {...handlers} />);
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(<ExternalChangeDialogs prompt={failed} {...handlers} />);
    expect(within(screen.getByTestId("external-change-reload-project")).getByRole("alert").textContent).toBe(failed.error);
    fireEvent.click(screen.getByTestId("external-change-reload-project-confirm"));
    expect(handlers.onReloadProject).toHaveBeenCalledOnce();
    expect(handlers.onDismiss).not.toHaveBeenCalled();
  });

  it("scrolls 30 files inside the list while the title and both buttons stay outside it", () => {
    show(prompt("reload-clean", MANY_PATHS));
    const list = screen.getByTestId("external-change-reload-clean-files");
    expect(within(list).getAllByRole("listitem").map((row) => row.textContent)).toEqual(MANY_PATHS);
    expect(list.className).toMatch(/\bmax-h-48\b/);
    expect(list.className).toMatch(/\boverflow-y-auto\b/);
    for (const id of ["external-change-reload-clean-cancel", "external-change-reload-clean-confirm"])
      expect(list.contains(screen.getByTestId(id))).toBe(false);
    expect(list.contains(screen.getByRole("heading", { name: "Reload From Disk" }))).toBe(false);
  });
});
