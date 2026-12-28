import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DispatcherActionChooser } from "./dispatcher-action-chooser";
import { MemberAccessChooser } from "./member-access-chooser";

type Point = { x: number; y: number };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("The choice after a drop on the graph", () => {
  it.each([
    ["Get or Set", "member-access-chooser", (anchor: Point | null) =>
      <MemberAccessChooser open anchor={anchor} memberName="Health" onOpenChange={() => {}} onChoose={() => {}} />],
    ["the Event Dispatcher's nodes", "dispatcher-action-chooser", (anchor: Point | null) =>
      <DispatcherActionChooser open anchor={anchor} dispatcherName="On Died" onOpenChange={() => {}} onChoose={() => {}} />],
  ])("of %s opens with its corner at the drop point, inside the window", (_what, id, chooser) => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
    const at = () => {
      const { left, top } = screen.getByTestId(id).style;
      return [left, top];
    };
    const view = render(chooser({ x: 200, y: 150 }));
    expect(at()).toEqual(["200px", "150px"]);
    // Near the window's far corner it moves only as far as it must.
    view.rerender(chooser({ x: window.innerWidth - 20, y: window.innerHeight - 20 }));
    const corner = [`${window.innerWidth - 300 - 8}px`, `${window.innerHeight - 120 - 8}px`];
    expect(at()).toEqual(corner);
    view.rerender(chooser(null));
    expect(screen.queryByTestId(id)).toBeNull();
  });

  it("is a menu named after the drop, worked from the keyboard, that closes on Escape and a press outside", () => {
    const onOpenChange = vi.fn();
    const onChoose = vi.fn();
    render(<MemberAccessChooser open anchor={{ x: 200, y: 150 }} memberName="Health" onOpenChange={onOpenChange} onChoose={onChoose} />);
    const menu = screen.getByRole("menu", { name: "Health" });
    expect(document.activeElement?.textContent).toBe("Get Health");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement?.textContent).toBe("Set Health");
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    fireEvent.pointerDown(menu);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    expect(onOpenChange.mock.calls).toEqual([[false], [false]]);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("names or counts the dropped Event Dispatchers above their nodes", () => {
    const chooser = (dispatcherCount: number) =>
      <DispatcherActionChooser open anchor={{ x: 0, y: 0 }} dispatcherName="On Died" dispatcherCount={dispatcherCount} onOpenChange={() => {}} onChoose={() => {}} />;
    const rows = () => screen.getAllByRole("menuitem").map((row) => row.textContent);
    const view = render(chooser(1));
    expect(rows()).toEqual(["On Died", "Call", "Bind", "Unbind", "Unbind All", "Event", "Assign"]);
    view.rerender(chooser(2));
    expect(rows()[0]).toBe("2 Event Dispatchers");
  });
});
