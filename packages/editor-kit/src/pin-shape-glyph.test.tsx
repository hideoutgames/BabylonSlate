import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PinShapeGlyph } from "./pin-shape-glyph";

describe("PinShapeGlyph", () => {
  it.each([
    ["list", "layout-list"],
    ["map", "layout-grid"],
  ] as const)("draws a %s pin as Tabler's %s outline unplugged and its filled icon plugged in", (shape, icon) => {
    const glyph = (connected: boolean) => render(<PinShapeGlyph shape={shape} connected={connected} color="var(--pin-float)" />).container.firstElementChild!;
    const unplugged = glyph(false);
    expect(unplugged.classList.contains(`tabler-icon-${icon}`)).toBe(true);
    expect(unplugged.getAttribute("data-pin-connected")).toBe("false");
    const plugged = glyph(true);
    expect(plugged.classList.contains(`tabler-icon-${icon}-filled`)).toBe(true);
    expect(plugged.getAttribute("data-pin-shape")).toBe(shape);
  });
});
