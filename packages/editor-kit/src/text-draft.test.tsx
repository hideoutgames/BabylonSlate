import { useState, type ReactNode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ColorField } from "./color-field";
import { CommitTextInput } from "./commit-text-input";
import { holdDelayMs } from "./gesture-timing";
import { InlineRenameInput } from "./inline-rename";
import { MarginField } from "./margin-field";
import type { MarginValue } from "./margin-values";
import { MultilineTextField } from "./multiline-text-field";
import { NumberField } from "./number-field";
import { NumericDragField } from "./numeric-drag-field";
import { PropertyGrid } from "./property-grid";
import { dispatchPointerEvent, type PointerInit } from "./test-support/pointer-events";
import { flushTextDrafts } from "./text-draft";
import { usePopupOutsideDismiss } from "./use-popup-outside-dismiss";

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

describe("a press elsewhere, which on a canvas moves no focus by touch", () => {
  const press = (target: Element, type: "pointerdown" | "pointerup" | "pointercancel" = "pointerdown", init: PointerInit = {}) =>
    act(() => dispatchPointerEvent(target, type, init));
  const type = (field: HTMLElement, value: string) => {
    act(() => field.focus());
    fireEvent.change(field, { target: { value } });
  };

  it.each(cases)("commits a $kind before the pressed canvas hears of it, and the later blur adds nothing", ({ initial, field, input, typed, committed }) => {
    const commit = vi.fn();
    function Host() {
      const [value, setValue] = useState(initial);
      return <>{field(value, (next) => { commit(next); setValue(next); })}<output data-testid="stored">{JSON.stringify(value)}</output><canvas data-testid="canvas" /></>;
    }
    render(<Host />);
    const canvas = screen.getByTestId("canvas");
    const stored: unknown[] = [];
    canvas.addEventListener("pointerdown", () => stored.push(JSON.parse(screen.getByTestId("stored").textContent!)));
    type(input(), typed);
    commit.mockClear();
    press(canvas);
    expect(stored).toEqual([committed]);
    press(canvas, "pointerup");
    expect(document.activeElement).toBe(input());
    fireEvent.blur(input());
    expect(commit).toHaveBeenCalledExactlyOnceWith(committed);
  });

  it("ends an inline rename as a click away does, so focus stays with what was pressed", () => {
    const onDone = vi.fn();
    render(<><InlineRenameInput value="Health" onDone={onDone} aria-label="Rename" /><canvas data-testid="canvas" /></>);
    fireEvent.change(screen.getByRole("textbox", { name: "Rename" }), { target: { value: "Hit Points" } });
    press(screen.getByTestId("canvas"));
    expect(onDone).toHaveBeenCalledExactlyOnceWith("Hit Points", "blur");
  });

  it("ends an inline rename whose name was not changed too, but not with the press that opened it or one on a dialog over it", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    try {
      const onDone = vi.fn();
      const field = (dialog: boolean) => <>
        <InlineRenameInput value="New Event" onDone={onDone} aria-label="Rename" />
        <canvas data-testid="canvas" />
        {dialog ? <div role="dialog" aria-modal="true" data-testid="dialog" /> : null}
      </>;
      const view = render(field(true));
      // The second press of the double-click on the row that added the node.
      now.mockReturnValue(1200);
      press(screen.getByTestId("canvas"));
      now.mockReturnValue(9000);
      press(screen.getByTestId("dialog"));
      expect(onDone).not.toHaveBeenCalled();
      view.rerender(field(false));
      press(screen.getByTestId("canvas"));
      expect(onDone).toHaveBeenCalledExactlyOnceWith(null, "blur");
    } finally {
      now.mockRestore();
    }
  });

  it("commits once when a second finger lands while the first still rests", () => {
    const onCommit = vi.fn();
    render(<><CommitTextInput aria-label="Name" value="Warm" onCommit={onCommit} /><canvas data-testid="canvas" /></>);
    const field = screen.getByRole("textbox", { name: "Name" });
    const canvas = screen.getByTestId("canvas");
    press(canvas, "pointerdown", { pointerId: 1 });
    type(field, "Cold");
    press(canvas, "pointerdown", { pointerId: 2, isPrimary: false });
    expect(onCommit).toHaveBeenCalledExactlyOnceWith("Cold");
    press(canvas, "pointerup", { pointerId: 2, isPrimary: false });
    press(canvas, "pointerup", { pointerId: 1 });
    fireEvent.blur(field);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("keeps a text open through presses on its own field, label and completion list", () => {
    const onChange = vi.fn();
    render(<>
      <MultilineTextField label="Body" value="Old" onChange={onChange}
        renderEditor={(value, set) => <textarea aria-label="Editor" aria-controls="words" value={value} onChange={(event) => set(event.target.value)} />} />
      <ul id="words"><li>Word</li></ul>
      <canvas data-testid="canvas" />
    </>);
    type(screen.getByRole("textbox", { name: "Editor" }), "New");
    for (const own of [screen.getByRole("textbox", { name: "Editor" }), screen.getByText("Body"), screen.getByText("Word")]) press(own);
    expect(onChange).not.toHaveBeenCalled();
    press(screen.getByTestId("canvas"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("New");
  });

  it("commits a field in a popup before the press outside closes the popup", () => {
    const onChange = vi.fn();
    function Host() {
      const [open, setOpen] = useState(true);
      usePopupOutsideDismiss(open, () => setOpen(false));
      return <>
        {open ? <div data-popup-picker=""><NumericDragField aria-label="Width" value={1} commitOnEnd onChange={onChange} /></div> : null}
        <canvas data-testid="canvas" />
      </>;
    }
    render(<Host />);
    type(screen.getByRole("textbox", { name: "Width" }), "42");
    press(screen.getByTestId("canvas"));
    expect(screen.queryByRole("textbox", { name: "Width" })).toBeNull();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(42);
  });

  it("presses nothing when the commit removes what was pressed", () => {
    const pressed = vi.fn();
    function Host() {
      const [rows, setRows] = useState(3);
      return <>
        <NumericDragField aria-label="Rows" value={rows} commitOnEnd onChange={setRows} />
        {Array.from({ length: rows }, (_, index) => <button key={index} type="button" onPointerDown={() => pressed(index)}>Row {index}</button>)}
      </>;
    }
    render(<Host />);
    type(screen.getByRole("textbox", { name: "Rows" }), "1");
    press(screen.getByRole("button", { name: "Row 2" }));
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Row 0"]);
    expect(pressed).not.toHaveBeenCalled();
  });

  it("starts a scrub of the same field from the number just typed", () => {
    const onChange = vi.fn();
    function Host() {
      const [value, setValue] = useState(10);
      return <NumericDragField aria-label="Width" value={value} sensitivity={1} commitOnEnd onChange={(next) => { onChange(next); setValue(next); }} data-testid="width" />;
    }
    render(<Host />);
    type(screen.getByTestId("width"), "100");
    const handle = screen.getByTestId("width-scrub");
    press(handle, "pointerdown", { clientX: 0 });
    act(() => dispatchPointerEvent(handle, "pointermove", { clientX: 7 }));
    press(handle, "pointerup", { clientX: 7 });
    expect(onChange.mock.calls).toEqual([[100], [107]]);
  });

  describe("in a panel that scrolls", () => {
    function renderPanel() {
      const order: string[] = [];
      render(<div style={{ overflowY: "auto" }} data-testid="panel">
        <NumericDragField aria-label="Map Width" value={64} commitOnEnd onChange={(value) => order.push(`commit ${value}`)} />
        <div data-testid="row" /><div data-testid="handle" style={{ touchAction: "none" }} />
      </div>);
      return { order, width: screen.getByRole("textbox", { name: "Map Width" }), row: screen.getByTestId("row") };
    }

    it("leaves a half-typed number alone while a finger scrolls", () => {
      const { order, width, row } = renderPanel();
      type(width, "1");
      press(row, "pointerdown", { clientY: 100 });
      press(row, "pointercancel", { clientY: 130 });
      type(width, "128");
      fireEvent.blur(width);
      expect(order).toEqual(["commit 128"]);
    });

    it("leaves a finger's tap to the focus it moves, so it commits once", () => {
      const { order, width, row } = renderPanel();
      type(width, "128");
      press(row);
      press(row, "pointerup");
      expect(order).toEqual([]);
      fireEvent.blur(width);
      expect(order).toEqual(["commit 128"]);
    });

    it("commits before a finger's drag drops", () => {
      const { order, width, row } = renderPanel();
      type(width, "128");
      const drop = () => order.push("drop");
      window.addEventListener("pointerup", drop, { once: true });
      press(row, "pointerdown", { clientX: 10 });
      press(row, "pointerup", { clientX: 300 });
      expect(order).toEqual(["commit 128", "drop"]);
    });

    it("commits before a finger's hold opens a menu", () => {
      vi.useFakeTimers();
      try {
        const { order, width, row } = renderPanel();
        type(width, "128");
        row.addEventListener("pointerdown", () => setTimeout(() => order.push("menu"), holdDelayMs()));
        press(row);
        act(() => vi.advanceTimersByTime(holdDelayMs()));
        expect(order).toEqual(["commit 128", "menu"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("commits at once where the page handles fingers itself, and for a mouse anywhere but the scrollbar", () => {
      const { order, width, row } = renderPanel();
      type(width, "80");
      press(screen.getByTestId("handle"));
      expect(order).toEqual(["commit 80"]);
      type(width, "1");
      // A scrollbar's presses land on the panel itself.
      press(screen.getByTestId("panel"), "pointerdown", { pointerType: "mouse" });
      expect(order).toEqual(["commit 80"]);
      type(width, "128");
      press(row, "pointerdown", { pointerType: "mouse" });
      expect(order).toEqual(["commit 80", "commit 128"]);
    });
  });
});
