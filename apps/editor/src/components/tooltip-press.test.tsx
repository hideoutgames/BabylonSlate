import { cleanup, render, screen } from "@testing-library/react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haptic/ui/components/tooltip";
import { afterEach, expect, it } from "vitest";

afterEach(cleanup);

it("lets the mouse through an open tooltip to what lies under it", () => {
  render(<Tooltip open><TooltipTrigger>New Asset</TooltipTrigger><TooltipContent>Create an asset</TooltipContent></Tooltip>);
  const positioner = screen.getByText("Create an asset").closest('[data-slot="tooltip-content"]')!.parentElement!;
  expect(getComputedStyle(positioner).pointerEvents).toBe("none");
});
