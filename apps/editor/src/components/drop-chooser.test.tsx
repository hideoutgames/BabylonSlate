import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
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
    // It neither slides there from the centre nor leaves its place while it fades out, the drop forgotten.
    const { className } = screen.getByTestId(id);
    expect(className.split(" ")).toEqual(expect.arrayContaining(["transition-none", "translate-x-0", "translate-y-0"]));
    view.rerender(chooser(null));
    expect([at(), screen.getByTestId(id).className]).toEqual([corner, className]);
  });
});
