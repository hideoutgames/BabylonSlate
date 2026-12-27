import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { afterEach, expect, it, vi } from "vitest";
import { SimulationTransformToolbar } from "./simulation-transform-toolbar";

afterEach(cleanup);

it("shows the chosen transform tool in the look every tool rail shares, and reports another choice", () => {
  const onToolChange = vi.fn();
  render(<TooltipProvider><SimulationTransformToolbar tool="rotate" onToolChange={onToolChange} /></TooltipProvider>);
  const rotate = screen.getByRole("button", { name: "Rotate", pressed: true });
  expect(rotate.classList).toContain("toolbar-island-tool");
  fireEvent.click(screen.getByRole("button", { name: "Scale" }));
  expect(onToolChange).toHaveBeenCalledExactlyOnceWith("scale");
});
