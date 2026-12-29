import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AssetOpenProvider } from "./asset-picker-control";
import { BindingCodePicker } from "./binding-code-picker";
import { PinTypePicker } from "./pin-type-picker";
import { PropertyGrid } from "./property-grid";
import { SearchInput } from "./search-input";

afterEach(cleanup);

describe("names and values of the shared controls", () => {
  it("names an asset row by its label, describes it by the picked asset, and tells Open Asset buttons apart", () => {
    render(
      <AssetOpenProvider value={{ canOpen: () => true, openAsset: vi.fn() }}>
        <PropertyGrid rows={[
          { id: "material", kind: "asset", label: "Material", value: "guid-1", displayLabel: "Red Brick", onPick: vi.fn(), onChange: vi.fn() },
          { id: "mesh", kind: "asset", label: "Mesh", value: "guid-2", displayLabel: "Crate", onPick: vi.fn(), onChange: vi.fn() },
        ]} />
      </AssetOpenProvider>,
    );
    expect(screen.getByRole("button", { name: "Material", description: "Red Brick" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mesh", description: "Crate" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Asset", description: "Red Brick" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open Asset", description: "Crate" })).toBeTruthy();
  });

  it("names a type picker by what it sets and describes it by the type it has", () => {
    render(<>
      <PinTypePicker value="float" onChange={vi.fn()} />
      <PinTypePicker compact aria-label="Health Type" value="bool" onChange={vi.fn()} />
    </>);
    expect(screen.getByRole("button", { name: "Type", description: "Float" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Health Type", description: "Bool" })).toBeTruthy();
  });

  it("describes an input binding by the control it is bound to", () => {
    render(<BindingCodePicker device="key" code="KeyP" onChange={vi.fn()} />);
    expect(screen.getByRole("button", { description: "P" })).toBeTruthy();
  });

  it("names a search by its placeholder unless a label does", () => {
    render(<>
      <SearchInput value="" onChange={vi.fn()} placeholder="Search Folders" />
      <label htmlFor="own">Find</label><SearchInput id="own" value="" onChange={vi.fn()} placeholder="Search Bones" />
    </>);
    expect(screen.getByLabelText("Search Folders")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Find" }).hasAttribute("aria-label")).toBe(false);
  });
});
