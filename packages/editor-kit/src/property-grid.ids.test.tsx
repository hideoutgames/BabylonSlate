import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PropertyGrid } from "./property-grid";
import { strayReferences } from "./test-support/stray-references";

afterEach(cleanup);

describe("PropertyGrid ids", () => {
  it("names a row whose id holds spaces", () => {
    const { container } = render(<PropertyGrid rows={[
      { id: "default-Is Open", kind: "boolean", label: "Is Open", value: true, onChange: vi.fn() },
    ]} />);
    const field = screen.getByRole("checkbox", { name: "Is Open" });
    expect(field.getAttribute("aria-labelledby")).not.toMatch(/\s/);
    expect(strayReferences(container)).toEqual([]);
  });
});
