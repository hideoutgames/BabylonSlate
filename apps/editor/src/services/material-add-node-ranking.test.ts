import { describe, expect, it } from "vitest";
import { filterPaletteForPin, searchPaletteNodes, type PaletteNode, type SerializedPin } from "@haptic/graph-ui";
import { materialAddNodePalette, materialPinsAreCompatible } from "@haptic/shader-graph";

describe("Material Add Node ranking", () => {
  // The Surface palette as the Material editor builds it, ranked as Add Node ranks a dragged pin.
  const palette: PaletteNode[] = materialAddNodePalette("surface");
  const outputOf = (type: string): SerializedPin =>
    palette.find((row) => row.id === type)!.pins!.find((pin) => pin.direction === "out")!;
  const suggestedFor = (pin: SerializedPin) =>
    filterPaletteForPin(palette, pin, materialPinsAreCompatible).map((row) => row.title);

  it("leads a dragged Float output with the staples, the exact-type row first among equal weights", () => {
    expect(suggestedFor(outputOf("const.float")).slice(0, 8)).toEqual([
      "Add",
      "Multiply",
      "Mix",
      "Texture Sample",
      "Subtract",
      "Divide",
      "One Minus",
      // Weight 7: Combine's Float inputs match exactly, Clamp's generic pins do not.
      "Combine",
    ]);
  });

  it("puts Texture Sample ahead of Multiply for a dragged UV", () => {
    expect(suggestedFor(outputOf("input.uv")).slice(0, 4)).toEqual(["Texture Sample", "Add", "Multiply", "Mix"]);
  });

  it("lists Texture Sample first for a dragged Texture", () => {
    expect(suggestedFor(outputOf("param.texture"))[0]).toBe("Texture Sample");
  });

  it("lists the heavier M nodes first when searching for m", () => {
    expect(searchPaletteNodes(palette, "m").map((row) => row.title).slice(0, 6)).toEqual([
      "Multiply",
      "Mix",
      "Minimum",
      "Maximum",
      "Material Function",
      "Modulo",
    ]);
  });
});
