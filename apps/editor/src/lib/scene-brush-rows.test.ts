import { describe, expect, it, vi } from "vitest";
import { foliageBrushRows, type FoliageBrush } from "./scene-brush-rows";

const brush: FoliageBrush = { radius: 400, density: 0.000025, spacing: 50, maxSlope: 60, alignToNormal: true, randomYaw: true };

describe("foliageBrushRows", () => {
  it("shows Density per square metre and stores it per square centimetre, the unit the brush paints in", () => {
    const set = vi.fn();
    const density = foliageBrushRows(brush, set).find((row) => row.label === "Density");
    expect(density).toMatchObject({ unit: "/m²", value: 0.25 });
    if (density?.kind !== "number") throw new Error("Density is a number row");
    density.onChange(2);
    expect(set).toHaveBeenCalledWith({ ...brush, density: 0.0002 });
  });
});
