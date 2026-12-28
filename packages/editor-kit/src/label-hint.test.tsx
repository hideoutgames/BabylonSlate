import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { Field, FieldLabel } from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
import { LabelHint } from "./label-hint";
import { PropertyGrid, type PropertyRow } from "./property-grid";

afterEach(() => cleanup());

const HINT = "Seconds a particle lives.";

function grid(onChange = vi.fn()) {
  const rows: PropertyRow[] = [
    { id: "lifetime", kind: "number", label: "Lifetime", value: 1, description: HINT, onChange },
    { id: "loop", kind: "boolean", label: "Loop", value: false, description: "Starts again when it ends.", onChange },
  ];
  render(
    <TooltipProvider>
      <PropertyGrid rows={rows} />
    </TooltipProvider>,
  );
  return onChange;
}

/** Text the sighted user can see: everything outside visually hidden descriptions. */
function visibleText(): string {
  const root = screen.getByTestId("property-row-lifetime").cloneNode(true) as HTMLElement;
  for (const hidden of root.querySelectorAll(".sr-only")) hidden.remove();
  return root.textContent ?? "";
}

/** What a browser reads as the element's description; jsdom's helper skips the `aria-label` of a referenced element. */
function description(element: HTMLElement): string {
  return (element.getAttribute("aria-describedby") ?? "").split(" ").map((id) => {
    const source = document.getElementById(id);
    return source?.getAttribute("aria-label") ?? source?.textContent ?? "";
  }).join(" ");
}

describe("PropertyGrid row descriptions", () => {
  it("are not visible text under the row; screen readers keep them", () => {
    grid();
    expect(visibleText()).not.toContain(HINT);
    expect(screen.getByText(HINT).className).toContain("sr-only");
    expect(screen.getByText("Lifetime").closest("[data-label-hint]")).toBeTruthy();
  });

  it("keep the label's own slot, which row styles select", () => {
    grid();
    const label = screen.getByText("Lifetime").closest("[data-label-hint]")!;
    expect(label.getAttribute("data-slot")).toBe("field-label");
    expect(label.tagName).toBe("LABEL");
  });

  it("open as the label's tooltip on a touch tap, which neither focuses nor toggles the control", () => {
    const onChange = grid();
    const label = screen.getByText("Loop").closest("[data-label-hint]")!;
    const open = () => document.querySelector('[data-slot="tooltip-content"][data-open]');
    fireEvent.pointerDown(label, { pointerType: "touch" });
    fireEvent.click(label);
    expect(open()?.textContent).toBe("Starts again when it ends.");
    expect(onChange).not.toHaveBeenCalled();
    // A second tap closes it.
    fireEvent.pointerDown(label, { pointerType: "touch" });
    fireEvent.click(label);
    expect(open()).toBeNull();
  });

  it("describe the control they are for, whatever its row kind and what else describes it", () => {
    grid();
    expect(description(screen.getByRole("checkbox", { name: "Loop" }))).toBe("Starts again when it ends.");
    cleanup();
    render(<PropertyGrid rows={[
      { id: "skin", kind: "asset", label: "Skin", value: "g", displayLabel: "Red Brick", description: HINT, onPick: vi.fn(), onChange: vi.fn() },
      { id: "scale", kind: "vector3", label: "Scale", value: [1, 1, 1], description: "Local.", onChange: vi.fn() },
    ]} />);
    expect(description(screen.getByRole("button", { name: "Skin" }))).toBe(`Red Brick ${HINT}`);
    expect(description(screen.getByLabelText("Scale X").closest<HTMLElement>('[data-slot="field"]')!)).toBe("Local.");
  });

  it("describe the switch itself, not the hidden input its label is for, and once", () => {
    render(<TooltipProvider>
      <Field><LabelHint hint={HINT}><FieldLabel htmlFor="a">Loop Detection</FieldLabel></LabelHint><Switch id="a" /></Field>
      <Field><LabelHint hint="Said."><FieldLabel htmlFor="b">Name</FieldLabel></LabelHint><input id="b" aria-describedby="b-text" /><span id="b-text">Said.</span></Field>
    </TooltipProvider>);
    expect(description(screen.getByRole("switch", { name: "Loop Detection" }))).toBe(HINT);
    expect(screen.getByRole("textbox", { name: "Name" }).getAttribute("aria-describedby")).toBe("b-text");
  });

  it("open when Tab reaches the control, and close when it leaves; a click into it opens nothing", async () => {
    grid();
    const loop = screen.getByRole("checkbox", { name: "Loop" });
    const tooltip = () => document.querySelector('[data-slot="tooltip-content"]');
    fireEvent.click(loop);
    act(() => loop.focus());
    expect(tooltip()).toBeNull();
    fireEvent.keyUp(loop, { key: "Tab" });
    await waitFor(() => expect(tooltip()?.textContent).toContain("Starts again when it ends."));
    act(() => loop.blur());
    await waitFor(() => expect(tooltip()).toBeNull());
  });

  it("listen once per row however often the grid renders, and follow a control that is replaced or described anew", () => {
    // Few rows and renders: the count is per row whatever their number, and a hundred rows take seconds on a slow runner.
    const rows = (kind: "number" | "boolean", value: number): PropertyRow[] => Array.from({ length: 12 }, (_, index) => ({
      id: `r${index}`, label: `Row ${index}`, description: `Hint ${index}.`, onChange: vi.fn(),
      ...(kind === "number" ? { kind, value } : { kind, value: value > 0 }),
    }) as PropertyRow);
    const page = (kind: "number" | "boolean", value: number) => <TooltipProvider><PropertyGrid rows={rows(kind, value)} /></TooltipProvider>;
    const added = vi.spyOn(Element.prototype, "addEventListener");
    const listeners = () => added.mock.calls.filter(([type], call) => type === "keyup" && (added.mock.contexts[call] as Element).closest('[data-slot="field"]')).length;
    const { rerender } = render(page("number", 0));
    for (let value = 1; value <= 4; value++) rerender(page("number", value));
    expect(listeners()).toBe(12);
    added.mockClear();
    rerender(page("boolean", 1));
    expect(listeners()).toBe(12);
    expect(description(screen.getByRole("checkbox", { name: "Row 7" }))).toBe("Hint 7.");
    added.mockRestore();
    screen.getByRole("checkbox", { name: "Row 7" }).setAttribute("aria-describedby", "error");
    rerender(page("boolean", 0));
    expect(screen.getByRole("checkbox", { name: "Row 7" }).getAttribute("aria-describedby")).toMatch(/^error /);
  });
});
