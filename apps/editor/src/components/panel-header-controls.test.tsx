import { cleanup, render, screen } from "@testing-library/react";
import { PlusIcon } from "lucide-react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@haptic/ui/components/tooltip";
import { PanelHeaderAction, PanelHeaderSearch } from "./panel-header-controls";

const layout = vi.hoisted(() => ({ phoneTouch: false }));
vi.mock("../shell/use-platform-layout", () => ({
  usePhoneTouchSizing: () => layout.phoneTouch,
}));

function renderHeader() {
  render(
    <TooltipProvider>
      <PanelHeaderSearch aria-label="Search actors" value="" onChange={() => {}} />
      <PanelHeaderAction label="Add actor"><PlusIcon /></PanelHeaderAction>
    </TooltipProvider>,
  );
  return {
    search: screen.getByRole("textbox", { name: "Search actors" }),
    action: screen.getByRole("button", { name: "Add actor" }),
  };
}

describe("panel header controls", () => {
  afterEach(() => {
    cleanup();
    layout.phoneTouch = false;
  });

  it("stay 28px on desktop and in the tablet touch layout, where the action gets a hit area that stays inside the header", () => {
    const { search, action } = renderHeader();
    expect(search.className).toContain("h-7");
    expect(search.className).not.toMatch(/\bh-(8|11)\b|pointer-coarse:h-/);
    // icon-sm: 28px square; no pointer-coarse growth to the touch layout's control size.
    expect(action.className).toContain("size-7");
    expect(action.className).not.toMatch(/touch-(target|control)/);
    // 2px past each side (half the 4px gap) and 4px past top and bottom (the header padding).
    expect(action.className).toContain("pointer-coarse:after:-inset-x-0.5");
    expect(action.className).toContain("pointer-coarse:after:-inset-y-1");
  });

  it("grow to 44px in the phone touch layout", () => {
    layout.phoneTouch = true;
    const { search, action } = renderHeader();
    expect(search.className).toContain("h-11");
    expect(action.className).toContain("pointer-coarse:size-[var(--touch-control)]");
  });
});
