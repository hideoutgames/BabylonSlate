import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackKeyboardFocus } from "./keyboard-focus";
import { PropertyGrid, type PropertyRow } from "./property-grid";

let untrack: () => void;
beforeEach(() => { untrack = trackKeyboardFocus(document); });
afterEach(() => { cleanup(); untrack(); });

const onChange = vi.fn();
const ROWS: PropertyRow[] = [
  { id: "name", kind: "text", label: "Name", value: "Crate", onChange },
  { id: "speed", kind: "number", label: "Speed", value: 1, onChange },
];
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name });
const tabTo = (element: HTMLElement) => { fireEvent.keyDown(document.body, { key: "Tab" }); act(() => element.focus()); };
const clickInto = (element: HTMLElement) => { fireEvent.pointerDown(element); act(() => element.focus()); };

describe.each(["Name", "Speed"])("the %s field", (name) => {
  it.each(["Enter", "Escape"])("keeps the keyboard's focus on %s, and lets go of a pointer's as before", (key) => {
    render(<PropertyGrid rows={ROWS} />);
    tabTo(field(name));
    fireEvent.change(field(name), { target: { value: "5" } });
    fireEvent.keyDown(field(name), { key });
    expect(document.activeElement).toBe(field(name));

    clickInto(field(name));
    fireEvent.keyDown(field(name), { key });
    expect(document.activeElement).toBe(document.body);
  });

  it("reverts on Escape, and leaves an Escape with nothing typed to the dialog around it", () => {
    const onEscape = vi.fn();
    render(<div role="dialog" onKeyDown={(event) => { if (event.key === "Escape") onEscape(); }}><PropertyGrid rows={ROWS} /></div>);
    const before = field(name).value;
    tabTo(field(name));
    fireEvent.change(field(name), { target: { value: "5" } });
    fireEvent.keyDown(field(name), { key: "Escape" });
    expect(field(name).value).toBe(before);
    expect(onEscape).not.toHaveBeenCalled();
    fireEvent.keyDown(field(name), { key: "Escape" });
    expect(onEscape).toHaveBeenCalledOnce();
  });
});
