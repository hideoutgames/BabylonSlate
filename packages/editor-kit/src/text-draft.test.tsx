import { useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ColorField } from "./color-field";
import { CommitTextInput } from "./commit-text-input";
import { InlineRenameInput } from "./inline-rename";
import { MarginField } from "./margin-field";
import type { MarginValue } from "./margin-values";
import { NumberField } from "./number-field";
import { NumericDragField } from "./numeric-drag-field";
import { PropertyGrid } from "./property-grid";
import { flushTextDrafts } from "./text-draft";

afterEach(cleanup);

/** A host that stores what the field commits, as a document would, and reports each commit to `commit`. */
interface Case<T> {
  kind: string;
  initial: T;
  field: (value: T, commit: (next: T) => void) => ReactNode;
  input: () => HTMLElement;
  typed: string;
  committed: T;
}

const cases: Case<unknown>[] = [
  {
    kind: "Inspector text row that commits on blur (a variable's Category)",
    initial: "",
    // The Category row applies its edit only in onCommit; onChange is a no-op.
    field: (value, commit) => <PropertyGrid rows={[{ id: "category", kind: "text", label: "Category", value: value as string, onChange: () => {}, onCommit: commit }]} />,
    input: () => screen.getByTestId("property-category"),
    typed: "Combat",
    committed: "Combat",
  },
  {
    kind: "number field whose typed value is out of range",
    initial: 5,
    field: (value, commit) => <NumberField aria-label="Count" value={value as number} max={10} onChange={commit} />,
    input: () => screen.getByRole("textbox", { name: "Count" }),
    typed: "50",
    committed: 10,
  },
  {
    kind: "numeric drag field that commits a typed value at its end",
    initial: 1,
    field: (value, commit) => <NumericDragField aria-label="Duration" value={value as number} onChange={() => {}} onDragEnd={commit} />,
    input: () => screen.getByRole("textbox", { name: "Duration" }),
    typed: "42",
    committed: 42,
  },
  {
    kind: "margin field's four-side text",
    initial: [0, 0, 0, 0],
    field: (value, commit) => <MarginField aria-label="Padding" value={value as MarginValue} onChange={() => {}} onCommit={commit} data-testid="padding" />,
    input: () => screen.getByTestId("padding"),
    typed: "8",
    committed: [8, 8, 8, 8],
  },
  {
    kind: "colour field's short hex",
    initial: [1, 1, 1],
    field: (value, commit) => <ColorField aria-label="Tint" value={value as [number, number, number]} onChange={commit} />,
    input: () => screen.getByRole("textbox", { name: "Tint Hex" }),
    typed: "#f00",
    committed: [1, 0, 0],
  },
  {
    kind: "text input that commits on Enter or blur (a palette name, a Data Table cell)",
    initial: "Warm",
    field: (value, commit) => <CommitTextInput aria-label="Palette Name" value={value as string} onCommit={commit} />,
    input: () => screen.getByRole("textbox", { name: "Palette Name" }),
    typed: "Cold",
    committed: "Cold",
  },
];

describe("flushTextDrafts (Save All with focus still in a field)", () => {
  it.each(cases)("commits a $kind, and its later blur adds nothing", ({ initial, field, input, typed, committed }) => {
    const commit = vi.fn();
    function Host() {
      const [value, setValue] = useState(initial);
      return field(value, (next) => { commit(next); setValue(next); });
    }
    render(<Host />);
    const element = input();
    act(() => element.focus());
    fireEvent.change(element, { target: { value: typed } });
    commit.mockClear();
    let flushed = false;
    act(() => { flushed = flushTextDrafts(); });
    expect(commit).toHaveBeenCalledExactlyOnceWith(committed);
    expect(flushed).toBe(true);
    // Save All keeps focus in the field; clicking Play next blurs it.
    expect(document.activeElement).toBe(element);
    fireEvent.blur(element);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("commits nothing and reports nothing when no field holds a draft", () => {
    const commit = vi.fn();
    render(<PropertyGrid rows={[{ id: "category", kind: "text", label: "Category", value: "Combat", onChange: () => {}, onCommit: commit }]} />);
    act(() => screen.getByTestId("property-category").focus());
    let flushed = true;
    act(() => { flushed = flushTextDrafts(); });
    expect(flushed).toBe(false);
    expect(commit).not.toHaveBeenCalled();
  });

  it("leaves an unparseable number uncommitted and gives the field its value back, as its blur does", () => {
    const onChange = vi.fn();
    render(<NumberField aria-label="Count" value={5} onChange={onChange} />);
    const field = screen.getByRole("textbox", { name: "Count" }) as HTMLInputElement;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "five" } });
    act(() => { flushTextDrafts(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(field.value).toBe("5");
    expect(screen.getByText("Enter a number or expression. Restored the last valid value.")).toBeTruthy();
  });

  it("commits an inline rename being typed and closes it with the save reason", () => {
    const onDone = vi.fn();
    render(<InlineRenameInput value="Health" onDone={onDone} aria-label="Rename" />);
    const field = screen.getByRole("textbox", { name: "Rename" });
    fireEvent.change(field, { target: { value: "Hit Points " } });
    let flushed = false;
    act(() => { flushed = flushTextDrafts(); });
    expect(flushed).toBe(true);
    expect(onDone).toHaveBeenCalledExactlyOnceWith("Hit Points", "save");
    fireEvent.blur(field);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("keeps a refused or unchanged inline rename open with its text, so it neither blocks the save nor commits", () => {
    const onDone = vi.fn();
    render(<InlineRenameInput value="Health" onDone={onDone} aria-label="Rename" validate={(name) => name === "Speed" ? "A variable named Speed already exists." : null} />);
    const field = screen.getByRole("textbox", { name: "Rename" }) as HTMLInputElement;
    act(() => { flushTextDrafts(); });
    expect(onDone).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Speed" } });
    let flushed = true;
    act(() => { flushed = flushTextDrafts(); });
    expect(flushed).toBe(false);
    expect(onDone).not.toHaveBeenCalled();
    expect(field.value).toBe("Speed");
    expect(screen.getByText("A variable named Speed already exists.")).toBeTruthy();
  });

  it("commits a typed edit once when two flushes run before the field re-renders (Save All, then a tab close)", () => {
    const onCommit = vi.fn();
    render(<PropertyGrid rows={[{ id: "category", kind: "text", label: "Category", value: "", onChange: () => {}, onCommit }]} />);
    const field = screen.getByTestId("property-category");
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Combat" } });
    act(() => {
      flushTextDrafts();
      flushTextDrafts();
    });
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("Combat");
  });
});
