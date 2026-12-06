import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  AlignmentControl, AnchorGridControl, type AlignmentControlProps, type AlignmentOption, type AnchorGridControlProps, type AnchorGridOption,
} from "./alignment-control";

afterEach(cleanup);

const OPTIONS: AlignmentOption[] = [
  { value: "left", label: "Left", glyph: "start" },
  { value: "center", label: "Center", glyph: "center" },
  { value: "right", label: "Right", glyph: "end" },
  { value: "fill", label: "Fill", glyph: "fill" },
];

function renderControl(props: Partial<AlignmentControlProps> = {}) {
  const onChange = vi.fn();
  render(<AlignmentControl axis="horizontal" options={OPTIONS} value="left" onChange={onChange} aria-label="Horizontal Alignment" data-testid="align" {...props} />);
  const button = (name: string) => screen.getByRole("button", { name });
  return { onChange, button };
}

const pressed = (element: HTMLElement) => element.getAttribute("aria-pressed");

describe("AlignmentControl", () => {
  it("names each option by its label, presses exactly the chosen one and reports a new pick", () => {
    const { onChange, button } = renderControl();
    expect(screen.getByRole("group", { name: "Horizontal Alignment" })).toBeTruthy();
    expect(OPTIONS.map((option) => pressed(button(option.label)))).toEqual(["true", "false", "false", "false"]);
    fireEvent.click(button("Fill"));
    expect(onChange).toHaveBeenCalledWith("fill");
    // Pressing the chosen option again keeps it.
    onChange.mockClear();
    fireEvent.click(button("Left"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows an unset value's inherited option dimmed, unpressed, and picks it like any other", () => {
    const { onChange, button } = renderControl({ value: null, inheritedValue: "right" });
    const right = button("Right");
    expect(pressed(right)).toBe("false");
    expect(right.getAttribute("data-inherited")).not.toBeNull();
    expect(document.getElementById(right.getAttribute("aria-describedby")!)?.textContent).toBe("Inherited");
    expect(button("Center").getAttribute("data-inherited")).toBeNull();
    fireEvent.click(right);
    expect(onChange).toHaveBeenCalledWith("right");
  });

  it("presses nothing and marks nothing inherited for a mixed selection, and a pick sets them all", () => {
    const { onChange, button } = renderControl({ value: "left", inheritedValue: "center", mixed: true });
    expect(OPTIONS.map((option) => pressed(button(option.label)))).toEqual(["false", "false", "false", "false"]);
    expect(screen.getByTestId("align").getAttribute("data-mixed")).not.toBeNull();
    fireEvent.click(button("Left"));
    expect(onChange).toHaveBeenCalledWith("left");
  });

  it("moves between options with the arrow keys", async () => {
    const { button } = renderControl({ value: "center" });
    button("Center").focus();
    // Focus highlights the option on the next render, as it does before a real key press.
    await act(async () => {});
    fireEvent.keyDown(button("Center"), { key: "ArrowRight" });
    await waitFor(() => expect(document.activeElement).toBe(button("Right")));
    fireEvent.keyDown(button("Right"), { key: "ArrowLeft" });
    await waitFor(() => expect(document.activeElement).toBe(button("Center")));
    fireEvent.keyDown(button("Center"), { key: "ArrowLeft" });
    await waitFor(() => expect(document.activeElement).toBe(button("Left")));
  });

  it("takes no pick while disabled", () => {
    const { onChange, button } = renderControl({ disabled: true });
    fireEvent.click(button("Right"));
    expect(onChange).not.toHaveBeenCalled();
    expect(button("Right").hasAttribute("disabled") || button("Right").getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("serves option sets of other sizes, and text alignment glyphs", () => {
    const three = OPTIONS.slice(0, 3);
    const glyph = (name: string) => screen.getByRole("button", { name }).querySelector("svg")?.getAttribute("class") ?? "";
    renderControl();
    expect(glyph("Left")).toContain("lucide-align-start-vertical");
    cleanup();
    renderControl({ axis: "vertical", options: [{ value: "top", label: "Top", glyph: "start" }, { value: "fill", label: "Fill", glyph: "fill" }], value: "top" });
    expect([glyph("Top"), glyph("Fill")]).toEqual([expect.stringContaining("lucide-align-start-horizontal"), expect.stringContaining("phosphor-icon-arrows-out-line-vertical")]);
    cleanup();
    renderControl({ options: three, variant: "text" });
    expect(screen.getAllByRole("button").map((element) => element.getAttribute("aria-label"))).toEqual(["Left", "Center", "Right"]);
    expect(glyph("Left")).toContain("phosphor-icon-text-align-left");
    cleanup();
    renderControl({ options: [...three, { value: "justify", label: "Justify", glyph: "justify" }], variant: "text" });
    expect(screen.getByRole("button", { name: "Justify" })).toBeTruthy();
  });
});

const POINTS: AnchorGridOption[] = [
  ["topLeft", "Top Left"], ["topCenter", "Top Center"], ["topRight", "Top Right"],
  ["centerLeft", "Center Left"], ["center", "Center"], ["centerRight", "Center Right"],
  ["bottomLeft", "Bottom Left"], ["bottomCenter", "Bottom Center"], ["bottomRight", "Bottom Right"],
].map(([value, label]) => ({ value: value!, label: label! }));

describe("AnchorGridControl", () => {
  function renderGrid(props: Partial<AnchorGridControlProps> = {}) {
    const onChange = vi.fn();
    render(<AnchorGridControl options={POINTS} value="topLeft" onChange={onChange} aria-label="Anchor" data-testid="grid" {...props} />);
    return { onChange, cell: (name: string) => screen.getByRole("button", { name }) };
  }

  it("names every cell by its point, presses exactly the chosen one and reports a new pick", () => {
    const { onChange, cell } = renderGrid();
    expect(screen.getByRole("group", { name: "Anchor" })).toBeTruthy();
    expect(POINTS.map((point) => pressed(cell(point.label)))).toEqual(["true", "false", "false", "false", "false", "false", "false", "false", "false"]);
    fireEvent.click(cell("Bottom Right"));
    expect(onChange).toHaveBeenCalledWith("bottomRight");
    onChange.mockClear();
    // Pressing the chosen cell again keeps it.
    fireEvent.click(cell("Top Left"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("has one tab stop, on the chosen cell, and moves focus in two dimensions with the arrows, stopping at the edges", () => {
    const { onChange, cell } = renderGrid({ value: "center" });
    expect(POINTS.filter((point) => cell(point.label).tabIndex === 0).map((point) => point.label)).toEqual(["Center"]);
    act(() => cell("Center").focus());
    const press = (from: string, key: string, to: string) => {
      act(() => { fireEvent.keyDown(cell(from), { key }); });
      expect(document.activeElement).toBe(cell(to));
    };
    press("Center", "ArrowUp", "Top Center");
    press("Top Center", "ArrowUp", "Top Center");
    press("Top Center", "ArrowRight", "Top Right");
    press("Top Right", "ArrowRight", "Top Right");
    press("Top Right", "ArrowDown", "Center Right");
    press("Center Right", "ArrowDown", "Bottom Right");
    press("Bottom Right", "Home", "Bottom Left");
    press("Bottom Left", "ArrowLeft", "Bottom Left");
    press("Bottom Left", "End", "Bottom Right");
    // Moving focus picks nothing; the focused cell is the tab stop.
    expect(onChange).not.toHaveBeenCalled();
    expect(cell("Bottom Right").tabIndex).toBe(0);
    expect(cell("Center").tabIndex).toBe(-1);
  });

  it("presses nothing for a mixed selection, starts its tab stop at the centre, and a pick sets them all", () => {
    const { onChange, cell } = renderGrid({ mixed: true });
    expect(POINTS.every((point) => pressed(cell(point.label)) === "false")).toBe(true);
    expect(screen.getByTestId("grid").getAttribute("data-mixed")).not.toBeNull();
    expect(cell("Center").tabIndex).toBe(0);
    fireEvent.click(cell("Top Left"));
    expect(onChange).toHaveBeenCalledWith("topLeft");
  });

  it("takes no pick while disabled", () => {
    const { onChange, cell } = renderGrid({ disabled: true });
    fireEvent.click(cell("Center"));
    expect(onChange).not.toHaveBeenCalled();
    expect(cell("Center").hasAttribute("disabled") || cell("Center").getAttribute("aria-disabled") === "true").toBe(true);
  });
});
