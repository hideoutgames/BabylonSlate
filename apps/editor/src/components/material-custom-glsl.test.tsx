import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { newCustomGlslProperties } from "@haptic/shader-graph";
import { MaterialCustomGlsl } from "./material-custom-glsl";

// The Inspector field binds its Text Editor tab to the Material document.
vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "material:assets/Rock.material.hasset" }),
}));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({})),
);

afterEach(cleanup);

describe("Custom GLSL sampler editor", () => {
  it("offers Texture for inputs and keeps output types numeric", async () => {
    function Host() {
      const [properties, setProperties] = useState(newCustomGlslProperties());
      return <MaterialCustomGlsl node={{ id: "custom", type: "custom.glsl", position: { x: 0, y: 0 }, properties }} setProperties={(patch) => setProperties((previous) => ({ ...previous, ...patch }))} />;
    }
    render(<Host />);
    fireEvent.click(screen.getByTestId("custom-glsl-input-a-type"));
    fireEvent.click(await screen.findByTestId("search-item-texture"));
    expect(screen.getByTestId("custom-glsl-input-a-type").textContent).toContain("Texture");
    fireEvent.click(screen.getByTestId("custom-glsl-output-add"));
    const addMenu = within(await screen.findByTestId("custom-glsl-output-add-menu"));
    expect(addMenu.queryByTestId("search-item-texture")).toBeNull();
    fireEvent.click(addMenu.getByTestId("search-item-float"));
    const outputs = screen.getAllByTestId("pin-list-editor")[1]!;
    expect((within(outputs).getByRole("textbox", { name: "Output 1 name" }) as HTMLInputElement).value).toBe("NewOutput");
    fireEvent.click(outputs.querySelector('[aria-label$=" Type"]')!);
    await screen.findByTestId("search-item-float");
    expect(screen.queryByTestId("search-item-texture")).toBeNull();
  }, 30_000);
});
