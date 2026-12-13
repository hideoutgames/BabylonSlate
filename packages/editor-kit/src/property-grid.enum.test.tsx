import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PropertyGrid } from "./property-grid";

afterEach(() => {
  cleanup();
});

describe("PropertyGrid enum rows", () => {
  it("shows the option label rather than the stored value", () => {
    render(
      <PropertyGrid
        rows={[
          {
            id: "domain",
            kind: "enum",
            label: "Domain",
            value: "postProcess",
            options: [
              { value: "surface", label: "Surface" },
              { value: "postProcess", label: "Post Process" },
            ],
            onChange: () => {},
          },
        ]}
      />,
    );
    expect(screen.getByTestId("property-domain").textContent).toContain(
      "Post Process",
    );
  });

  it("falls back to the raw value when no option matches", () => {
    render(
      <PropertyGrid
        rows={[
          {
            id: "kind",
            kind: "enum",
            label: "Kind",
            value: "legacy",
            options: [{ value: "box", label: "Box" }],
            onChange: () => {},
          },
        ]}
      />,
    );
    expect(screen.getByTestId("property-kind").textContent).toContain("Legacy");
  });

  it("shows its placeholder only while the value is empty and unlisted", () => {
    const row = (value: string) => ({
      id: "input", kind: "enum" as const, label: "Input", value, placeholder: "None",
      options: [{ value: "jump", label: "Jump" }], onChange: () => {},
    });
    const { rerender } = render(<PropertyGrid rows={[row("")]} />);
    expect(screen.getByTestId("property-input").textContent).toMatch(/^None/);
    rerender(<PropertyGrid rows={[row("jump")]} />);
    expect(screen.getByTestId("property-input").textContent).toMatch(/^Jump/);
  });

  it("does not open options when the enum row is disabled", () => {
    render(
      <PropertyGrid
        rows={[
          {
            id: "mode",
            kind: "enum",
            label: "Mode",
            value: "a",
            disabled: true,
            options: [
              { value: "a", label: "Alpha" },
              { value: "b", label: "Beta" },
            ],
            onChange: () => {},
          },
        ]}
      />,
    );
    const trigger = screen.getByTestId("property-mode") as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    expect(document.querySelector("[data-slot='select-content']")).toBeNull();
  });
});
