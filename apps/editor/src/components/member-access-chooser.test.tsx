import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemberAccessChooser } from "./member-access-chooser";

afterEach(() => {
  cleanup();
});

describe("MemberAccessChooser", () => {
  it("offers Get and Set for the dropped variable", () => {
    const onChoose = vi.fn();
    render(
      <MemberAccessChooser
        open
        anchor={null}
        memberName="Health"
        onOpenChange={() => {}}
        onChoose={onChoose}
      />,
    );
    const dialog = screen.getByTestId("member-access-chooser");
    expect(dialog.textContent).toContain("Health");
    screen.getByTestId("member-access-get").click();
    expect(onChoose).toHaveBeenCalledWith("get");
    screen.getByTestId("member-access-set").click();
    expect(onChoose).toHaveBeenCalledWith("set");
  });

  it("offers Validated Get for instance variables", () => {
    const onChoose = vi.fn();
    render(
      <MemberAccessChooser
        open
        anchor={null}
        memberName="Target"
        showValidatedGet
        onOpenChange={() => {}}
        onChoose={onChoose}
      />,
    );
    screen.getByTestId("member-access-validated-get").click();
    expect(onChoose).toHaveBeenCalledWith("validatedGet");
  });

  it("hides Validated Get for non-instance variables", () => {
    render(
      <MemberAccessChooser
        open
        anchor={null}
        memberName="Health"
        onOpenChange={() => {}}
        onChoose={() => {}}
      />,
    );
    expect(screen.queryByTestId("member-access-validated-get")).toBeNull();
  });

  it("hides Set for Get-only component refs", () => {
    render(
      <MemberAccessChooser
        open
        anchor={null}
        memberName="3D Text"
        showValidatedGet
        showSet={false}
        onOpenChange={() => {}}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByTestId("member-access-get")).toBeTruthy();
    expect(screen.getByTestId("member-access-validated-get")).toBeTruthy();
    expect(screen.queryByTestId("member-access-set")).toBeNull();
  });

  it("says the choice applies to each variable when several were dropped", () => {
    render(
      <MemberAccessChooser
        open
        anchor={null}
        memberName="3 Members"
        variableCount={2}
        onOpenChange={() => {}}
        onChoose={() => {}}
      />,
    );
    expect(screen.getByTestId("member-access-chooser").textContent).toContain(
      "Add a Get or Set node to the graph for each variable.",
    );
  });

  it("opens with its corner where the variable was dropped, inside the window", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(120);
    try {
      const chooser = (anchor: { x: number; y: number } | null, open = true) =>
        <MemberAccessChooser open={open} anchor={anchor} memberName="Health" onOpenChange={() => {}} onChoose={() => {}} />;
      const at = () => {
        const { left, top } = screen.getByTestId("member-access-chooser").style;
        return [left, top];
      };
      const view = render(chooser({ x: 200, y: 150 }));
      expect(at()).toEqual(["200px", "150px"]);
      // Near the window's far corner it moves only as far as it must.
      view.rerender(chooser({ x: window.innerWidth - 20, y: window.innerHeight - 20 }));
      const corner = [`${window.innerWidth - 300 - 8}px`, `${window.innerHeight - 120 - 8}px`];
      expect(at()).toEqual(corner);
      // It neither slides there from the centre nor leaves its place while it fades out, the drop forgotten.
      const { className } = screen.getByTestId("member-access-chooser");
      expect(className.split(" ")).toEqual(expect.arrayContaining(["transition-none", "translate-x-0", "translate-y-0"]));
      view.rerender(chooser(null));
      expect([at(), screen.getByTestId("member-access-chooser").className]).toEqual([corner, className]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
