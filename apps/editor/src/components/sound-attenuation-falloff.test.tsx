import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { resolveSoundAttenuationCurve } from "@haptic/assets";
import { AttenuationFalloffPlot } from "./sound-attenuation-falloff";

afterEach(cleanup);

describe("AttenuationFalloffPlot", () => {
  it("draws the volume from full at the source to silent past Max Radius, with both radii named at their distance", () => {
    const { curve } = resolveSoundAttenuationCurve({ falloff: "linear", customCurve: null });
    render(<AttenuationFalloffPlot attenuation={{ innerRadius: 200, maxRadius: 2000, curve }} />);
    const plot = screen.getByRole("img", { name: "Attenuation falloff" });
    // The last path is the line; the first is the area under it.
    const points = [...plot.querySelectorAll("path")].at(-1)!.getAttribute("d")!.match(/[-\d.]+ [-\d.]+/g)!.map((point) => point.split(" ").map(Number));
    expect(points[0]).toEqual([0, 0]);
    expect(points.at(-1)).toEqual([100, 100]);
    const left = (name: string) => Number.parseFloat(screen.getByText(name).style.left);
    expect(left("Inner Radius")).toBeGreaterThan(0);
    expect(left("Max Radius")).toBeCloseTo(left("Inner Radius") * 10);
    expect(left("Max Radius")).toBeLessThan(100);
    // Its rulers: volume up, distance across.
    expect(screen.getByText("50%")).toBeTruthy();
    expect(screen.getByText("1000")).toBeTruthy();
  });
});
