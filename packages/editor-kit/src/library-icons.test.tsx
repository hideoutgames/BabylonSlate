import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BootstrapMaskIcon, PhosphorPuzzlePieceIcon, TablerClickIcon } from "./library-icons";

describe("library icons", () => {
  it.each([
    ["Tabler", TablerClickIcon],
    ["Phosphor", PhosphorPuzzlePieceIcon],
    ["Bootstrap", BootstrapMaskIcon],
  ] as const)("keeps a %s icon decorative unless the caller names it, as a Lucide icon is", (_library, Icon) => {
    const { container } = render(<Icon className="size-4" />);
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    const named = render(<Icon aria-label="Plugin" />).container.querySelector("svg")!;
    expect(named.getAttribute("aria-label")).toBe("Plugin");
    expect(named.getAttribute("aria-hidden")).toBeNull();
  });
});
