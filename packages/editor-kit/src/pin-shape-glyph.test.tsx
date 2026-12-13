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

  it("draws a Soft circle with a dashed ring, keeping the ring visible around its fill once plugged in", () => {
    const glyph = (connected: boolean, soft: boolean) =>
      render(<PinShapeGlyph shape="circle" soft={soft} connected={connected} outlined={false} color="red" />).container.firstElementChild as HTMLElement;
    const unplugged = glyph(false, true);
    expect(unplugged.getAttribute("data-pin-soft")).toBe("true");
    expect(unplugged.className).toContain("border-dashed");
    expect(unplugged.style.backgroundColor).toBe("transparent");
    const plugged = glyph(true, true);
    // Filled, but the fill stops at the content box so the dashed border still shows.
    expect(plugged.className).toContain("border-2");
    expect(plugged.className).toContain("border-dashed");
    expect(plugged.style.backgroundColor).toBe("red");
    expect(plugged.style.backgroundClip).toBe("content-box");
    // A Hard circle is unchanged: solid, and a plugged one without its outline fills edge to edge.
    const hard = glyph(true, false);
    expect(hard.hasAttribute("data-pin-soft")).toBe(false);
    expect(hard.className).not.toContain("border-dashed");
    expect(hard.className).not.toContain("border-2");
  });

  it("keeps the published container glyphs for a Soft Array or Map", () => {
    const list = render(<PinShapeGlyph shape="list" soft connected={false} />).container.firstElementChild!;
    expect(list.classList.contains("tabler-icon-layout-list")).toBe(true);
    expect(list.hasAttribute("data-pin-soft")).toBe(false);
  });
});
