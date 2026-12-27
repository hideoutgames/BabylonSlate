import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemberAccessChooser } from "./member-access-chooser";

const ANCHOR = { x: 40, y: 40 };

afterEach(() => {
  cleanup();
});

describe("MemberAccessChooser", () => {
  it("offers Get and Set for the dropped variable", () => {
    const onChoose = vi.fn();
    render(
      <MemberAccessChooser
        open
        anchor={ANCHOR}
        memberName="Health"
        onOpenChange={() => {}}
        onChoose={onChoose}
      />,
    );
    expect(screen.getAllByRole("menuitem").map((row) => row.textContent)).toEqual(["Get Health", "Set Health"]);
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
        anchor={ANCHOR}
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
        anchor={ANCHOR}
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
        anchor={ANCHOR}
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

  it("counts the variables above plain choices when several were dropped", () => {
    render(
      <MemberAccessChooser
        open
        anchor={ANCHOR}
        memberName="Health"
        variableCount={2}
        onOpenChange={() => {}}
        onChoose={() => {}}
      />,
    );
    expect(screen.getAllByRole("menuitem").map((row) => row.textContent)).toEqual(["2 Variables", "Get", "Set"]);
  });
});
