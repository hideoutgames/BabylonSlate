import { describe, expect, it } from "vitest";
import { searchPaletteNodes } from "@haptic/graph-ui";
import { materialAddNodePalette } from "@haptic/shader-graph";

describe("Add Node search for the User Interface shapes", () => {
  // The Add Node rows of a User Interface Material, searched as Add Node searches them.
  const firstFor = (query: string, domain: "ui" | "surface" = "ui") =>
    searchPaletteNodes(materialAddNodePalette(domain), query)[0]?.id;

  it.each([
    ["circle", "ui.ellipse"],
    ["oval", "ui.ellipse"],
    ["rectangle", "ui.roundedRectangle"],
    ["capsule", "ui.roundedRectangle"],
    ["pill", "ui.roundedRectangle"],
    ["hexagon", "ui.polygon"],
    ["triangle", "ui.polygon"],
    ["star", "ui.star"],
    ["segment", "ui.line"],
  ])("finds %j first as %s", (query, id) => {
    expect(firstFor(query)).toBe(id);
  });

  it("finds no User Interface shape in a Surface Material, where Sphere Mask answers a circle", () => {
    const surface = searchPaletteNodes(materialAddNodePalette("surface"), "circle").map((row) => row.id);
    expect(surface.some((id) => id.startsWith("ui."))).toBe(false);
    expect(surface[0]).toBe("math.sphereMask");
  });
});
