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
              { value: "postProcess", label: "Post-Process" },
            ],
            onChange: () => {},
          },
        ]}
      />,
    );
    expect(screen.getByTestId("property-domain").textContent).toContain(
      "Post-Process",
    );
  });

  // Layout itself needs a browser; this guards the structure that ellipsizes a label wider than its trigger.
  it("puts the shown label in a truncating span that may shrink below its text", () => {
    render(
      <PropertyGrid
        rows={[
          {
            id: "direction",
            kind: "enum",
            label: "Direction",
            value: "x",
            options: [{ value: "x", label: "X (Horizontal)" }],
            onChange: () => {},
          },
        ]}
      />,
    );
    const label = screen.getByText("X (Horizontal)");
    expect(label.classList.contains("truncate")).toBe(true);
    expect(label.closest("[data-slot=select-value]")!.classList.contains("min-w-0")).toBe(true);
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
