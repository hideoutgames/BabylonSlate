import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { engineGpuProbe } from "./gpu-probe-engine";

describe("fixed GPU load of every frame", () => {
  let engine: NullEngine;
  afterEach(() => engine.dispose());

  it("draws its units in each drawn frame through `gpuprobe off`, keeps frames from repeating, and ends at 0", () => {
    engine = new NullEngine();
    const probe = engineGpuProbe(engine);
    const drawn = vi.spyOn(engine, "drawElementsType");
    const draws = () => { drawn.mockClear(); probe.frameDrawn(); return drawn.mock.calls.length; };
    expect(draws()).toBe(0);
    expect(probe.active).toBe(false);

    probe.setLoad(3);
    expect(draws()).toBe(3);
    // The Soak takes its probes off after every row; the load it measures under stays.
    probe.off();
    expect(draws()).toBe(3);
    // A held frame submits nothing, so nothing may be held while the load is on.
    expect(probe.active).toBe(true);
    expect(probe.holding).toBe(false);

    probe.setLoad(0);
    expect(draws()).toBe(0);
    expect(probe.active).toBe(false);
  });
});
