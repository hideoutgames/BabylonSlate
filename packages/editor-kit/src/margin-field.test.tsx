import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MarginField, type MarginFieldProps } from "./margin-field";
import type { MarginValue } from "./margin-values";
import { dispatchPointerEvent } from "./test-support/pointer-events";

afterEach(cleanup);

function Stateful({ initial, onChange, onCommit, ...props }: Partial<MarginFieldProps> & { initial: MarginValue }) {
  const [value, setValue] = useState(initial);
  return (
    <MarginField
      aria-label="Margin"
      value={value}
      onChange={(next) => { setValue(next); onChange?.(next); }}
      onCommit={onCommit}
      data-testid="margin"
      {...props}
    />
  );
}

const combined = () => screen.getByTestId("margin") as HTMLInputElement;

function typeCombined(text: string, finish: "Enter" | "blur" = "blur") {
  const input = combined();
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  if (finish === "Enter") fireEvent.keyDown(input, { key: "Enter" });
  else fireEvent.blur(input);
}

describe("MarginField", () => {
  it("shows the four sides in one field and sets all four from it, once per commit", () => {
    const onChange = vi.fn(), onCommit = vi.fn();
    render(<Stateful initial={[0.15, 0, 0, 0.13]} onChange={onChange} onCommit={onCommit} />);
    expect(combined().value).toBe("0.15, 0, 0, 0.13");
    typeCombined("1, 2", "Enter");
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith([1, 2, 1, 2]);
    expect(combined().value).toBe("1, 2, 1, 2");
    typeCombined("0.5");
    expect(onCommit).toHaveBeenLastCalledWith([0.5, 0.5, 0.5, 0.5]);
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it("keeps the exact value of a side left as the field shows it, rounded", () => {
    const onCommit = vi.fn();
    render(<Stateful initial={[0.3333, 1.25, 0, 0.6667]} onCommit={onCommit} />);
    expect(combined().value).toBe("0.33, 1.25, 0, 0.67");
    typeCombined("0.33, 2, 0, 0.67", "Enter");
    expect(onCommit).toHaveBeenLastCalledWith([0.3333, 2, 0, 0.6667]);
    // One value for every side is that value, also where a side showed it.
    typeCombined("0.33");
    expect(onCommit).toHaveBeenLastCalledWith([0.33, 0.33, 0.33, 0.33]);
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it("shows a unit after each side's value but leaves the combined field all four values' width, and takes entries typed with it", () => {
    const onCommit = vi.fn();
    render(<Stateful initial={[12, 0, 0, 4]} unit="px" onCommit={onCommit} defaultExpanded />);
    expect(combined().value).toBe("12, 0, 0, 4");
    // No suffix overlays the combined field (its row names the unit after its label), so nothing narrows its text.
    expect(combined().parentElement!.textContent).not.toContain("px");
    expect(combined().className).not.toContain("pr-7");
    expect((screen.getByRole("textbox", { name: "Margin Left" }) as HTMLInputElement).value).toBe("12 px");
    typeCombined("8, 2 px", "Enter");
    expect(onCommit).toHaveBeenLastCalledWith([8, 2, 8, 2]);
    expect(combined().value).toBe("8, 2, 8, 2");
  });

  it("rejects a count FMargin does not take: marked invalid while typed, the value kept", () => {
    const onChange = vi.fn();
    render(<Stateful initial={[1, 2, 3, 4]} onChange={onChange} />);
    const input = combined();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1, 2, 3" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    // Enter keeps the rejected entry so it can be corrected; leaving restores the value.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("1, 2, 3");
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(input.value).toBe("1, 2, 3, 4");
    expect(input.getAttribute("aria-invalid")).toBeNull();
  });

  it("clamps a typed side to the row's range and restores the value on Escape", () => {
    const onCommit = vi.fn();
    render(<Stateful initial={[0, 0, 0, 0]} min={0} max={1} onCommit={onCommit} />);
    typeCombined("-1 0.5 2 1");
    expect(onCommit).toHaveBeenLastCalledWith([0, 0.5, 1, 1]);
    const input = combined();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "0.25" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("0, 0.5, 1, 1");
  });

  it("expands to a field per side that edits that side alone, with the combined field kept in sync", () => {
    const onCommit = vi.fn();
    render(<Stateful initial={[0.15, 0, 0, 0.13]} onCommit={onCommit} />);
    const toggle = screen.getByRole("button", { name: "Margin Sides" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox", { name: "Margin Top" })).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const sides = ["Left", "Top", "Right", "Bottom"].map((side) => screen.getByRole("textbox", { name: `Margin ${side}` }) as HTMLInputElement);
    expect(sides.map((input) => input.value)).toEqual(["0.15", "0", "0", "0.13"]);
    fireEvent.focus(sides[1]!);
    fireEvent.change(sides[1]!, { target: { value: "0.4" } });
    fireEvent.blur(sides[1]!);
    expect(onCommit).toHaveBeenLastCalledWith([0.15, 0.4, 0, 0.13]);
    expect(combined().value).toBe("0.15, 0.4, 0, 0.13");
    // A scrub is one commit, however far it goes.
    const scrub = screen.getByTestId("margin-right-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 20 });
    dispatchPointerEvent(scrub, "pointermove", { clientX: 40 });
    dispatchPointerEvent(scrub, "pointerup", { clientX: 40 });
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onCommit.mock.lastCall![0][2]).toBeGreaterThan(0);
    expect(onCommit.mock.lastCall![0].filter((_: number, side: number) => side !== 2)).toEqual([0.15, 0.4, 0.13]);
  });

  it("remembers an open row for the session under its key", () => {
    const { unmount } = render(<Stateful initial={[0, 0, 0, 0]} expansionKey="row-remembered" />);
    fireEvent.click(screen.getByRole("button", { name: "Margin Sides" }));
    unmount();
    render(<Stateful initial={[0, 0, 0, 0]} expansionKey="row-remembered" />);
    expect(screen.getByRole("button", { name: "Margin Sides" }).getAttribute("aria-expanded")).toBe("true");
    cleanup();
    render(<Stateful initial={[0, 0, 0, 0]} expansionKey="row-other" />);
    expect(screen.getByRole("button", { name: "Margin Sides" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("shows a mixed selection's shared sides and marks the others; a combined edit sets all four, a side edit keeps each item's others", () => {
    const onChange = vi.fn(), onItemValuesChange = vi.fn();
    const items: MarginValue[] = [[0, 1, 0, 0], [0, 2, 0, 0]];
    render(
      <MarginField
        aria-label="Margin"
        value={items[0]!}
        mixedSides={[false, true, false, false]}
        itemValues={items}
        onChange={onChange}
        onItemValuesChange={onItemValuesChange}
        data-testid="margin"
        defaultExpanded
      />,
    );
    expect(combined().value).toBe("0, \u2014, 0, 0");
    expect((screen.getByRole("textbox", { name: "Margin Top" }) as HTMLInputElement).value).toBe("\u2014");
    const left = screen.getByRole("textbox", { name: "Margin Left" });
    fireEvent.focus(left);
    fireEvent.change(left, { target: { value: "5" } });
    expect(onItemValuesChange).toHaveBeenLastCalledWith([[5, 1, 0, 0], [5, 2, 0, 0]]);
    fireEvent.blur(left);
    const top = screen.getByRole("textbox", { name: "Margin Top" });
    fireEvent.focus(top);
    fireEvent.change(top, { target: { value: "\u2014+1" } });
    expect(onItemValuesChange).toHaveBeenLastCalledWith([[0, 2, 0, 0], [0, 3, 0, 0]]);
    fireEvent.blur(top);
    typeCombined("3");
    expect(onChange).toHaveBeenLastCalledWith([3, 3, 3, 3]);
  });

  it("keeps each item's own value on a side a four-value entry leaves as the mixed mark, and writes only the sides given", () => {
    const onChange = vi.fn(), onItemValuesChange = vi.fn(), onItemValuesCommit = vi.fn();
    const items: MarginValue[] = [[0.15, 1, 0, 0.5], [0.15, 2, 0, 0.75]];
    render(
      <MarginField
        aria-label="Margin"
        value={items[0]!}
        mixedSides={[false, true, false, true]}
        itemValues={items}
        min={0}
        onChange={onChange}
        onItemValuesChange={onItemValuesChange}
        onItemValuesCommit={onItemValuesCommit}
        data-testid="margin"
      />,
    );
    expect(combined().value).toBe("0.15, \u2014, 0, \u2014");
    // Leaving the field as shown is no edit.
    typeCombined("0.15, \u2014, 0, \u2014");
    expect(onItemValuesChange).not.toHaveBeenCalled();
    // Left and Right change on both, clamped; Top and Bottom stay each item's own. A hyphen keeps a side too.
    typeCombined("0.25, \u2014, -1, -", "Enter");
    expect(onItemValuesChange).toHaveBeenCalledTimes(1);
    expect(onItemValuesCommit).toHaveBeenLastCalledWith([[0.25, 1, 0, 0.5], [0.25, 2, 0, 0.75]]);
    expect(onChange).not.toHaveBeenCalled();
    // A mark in a one- or two-value entry names no side: rejected.
    const input = combined();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "1, \u2014" } });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    fireEvent.blur(input);
    // A full entry sets every side on every item.
    typeCombined("1, 2, 3, 4");
    expect(onChange).toHaveBeenLastCalledWith([1, 2, 3, 4]);
  });

  it("disables every field", () => {
    render(<Stateful initial={[0, 0, 0, 0]} disabled defaultExpanded />);
    expect(combined().disabled).toBe(true);
    expect((screen.getByRole("textbox", { name: "Margin Bottom" }) as HTMLInputElement).disabled).toBe(true);
  });
});
