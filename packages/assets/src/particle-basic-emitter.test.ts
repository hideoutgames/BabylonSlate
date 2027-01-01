import { describe, expect, it } from "vitest";
import { UNITS_PER_METRE as M } from "@haptic/core";
import {
  createDefaultParticleEmitterPayload,
  normalizeParticleEmitterPayload,
  particleEmitterChangeTier,
  resolveBasicEmitterPlan,
  type BasicPlanFactorKey,
  type ParticleEmitterPayload,
} from "./particle-basic-emitter";
import { sampleScalarCurve, type ParticleScalarKey } from "./particle-values";

type Edit = (payload: ParticleEmitterPayload) => void;

function emitter(edit?: Edit): ParticleEmitterPayload {
  const payload = createDefaultParticleEmitterPayload();
  edit?.(payload);
  return normalizeParticleEmitterPayload(payload);
}

const gpu = { backend: "transformFeedback", space: "world" } as const;

describe("Basic emitter normalization", () => {
  it("loads a flat P17 emitter as the new defaults without its Texture", () => {
    const payload = normalizeParticleEmitterPayload({
      textureGuid: "tex-1",
      materialGuid: "mat-1",
      capacity: 1024,
      emitRate: 90,
      blendMode: "standard",
      minSize: 1,
      maxSize: 2,
      sizeGradient: [
        { t: 0, value: 1 },
        { t: 1, value: 0 },
      ],
    });
    expect(payload).toEqual(createDefaultParticleEmitterPayload());
    expect(payload).not.toHaveProperty("textureGuid");
  });

  it("keeps burst counts above Capacity and at most eight bursts", () => {
    const payload = normalizeParticleEmitterPayload({
      emitter: { capacity: 64 },
      spawn: {
        bursts: {
          enabled: false,
          entries: [
            "junk",
            { time: 0, count: 100 },
            { time: 0.5, count: 5000 },
            ...Array.from({ length: 10 }, () => ({ time: 1, count: 3 })),
          ],
        },
      },
    });
    expect(payload.spawn.bursts.entries).toHaveLength(8);
    // Capacity commits per keystroke, so a stored cap would lose counts for good.
    expect(payload.spawn.bursts.entries.slice(0, 2).map((burst) => burst.count)).toEqual([
      100, 4096,
    ]);
  });

  it("keeps a disabled module's values but leaves it out of the plan", () => {
    const payload = emitter((p) => {
      p.initialize.scale = {
        enabled: false,
        x: { mode: "constant", value: 3 },
        y: { mode: "constant", value: 4 },
      };
      p.forces.gravity.enabled = false;
      p.overLife.drag = { enabled: false, amount: { mode: "constant", value: 0.5 } };
    });
    expect(payload.initialize.scale.x).toEqual({ mode: "constant", value: 3 });
    const plan = resolveBasicEmitterPlan(payload, gpu);
    expect(plan.scaleX).toEqual({ min: 1, max: 1 });
    expect(plan.gravity).toEqual([0, 0, 0]);
    expect(plan.gradients.drag).toBeNull();
  });

  it("falls back to the default cone for unknown shapes and keeps radii above zero", () => {
    expect(normalizeParticleEmitterPayload({ shape: { kind: "mesh" } }).shape).toEqual(
      createDefaultParticleEmitterPayload().shape,
    );
    const sphere = normalizeParticleEmitterPayload({
      shape: { kind: "sphere", radius: 0 },
    }).shape;
    expect(sphere.kind === "sphere" && sphere.radius).toBeGreaterThan(0);
  });
});

describe("Basic emitter plan", () => {
  it("sets fixed size for constant and range modes and a gradient only for curves", () => {
    const range = resolveBasicEmitterPlan(
      emitter((p) => {
        p.initialize.size = { mode: "range", min: 0.5, max: 0.9 };
      }),
      gpu,
    );
    expect(range.size).toEqual({ min: 0.5, max: 0.9 });
    expect(range.gradients.size).toBeNull();
    const curve = resolveBasicEmitterPlan(
      emitter((p) => {
        p.initialize.size = {
          mode: "curve",
          keys: [
            { t: 0, value: 0.4 },
            { t: 1, value: 0 },
          ],
        };
      }),
      gpu,
    );
    expect(curve.gradients.size).toEqual([
      { t: 0, factor: 0.4 },
      { t: 1, factor: 0 },
    ]);
    expect(curve.size).toEqual({ min: 0.4, max: 0.4 });
  });

  it("lowers every colour mode to a colour gradient, with color2 only for a range", () => {
    const plan = (color: ParticleEmitterPayload["initialize"]["color"]) =>
      resolveBasicEmitterPlan(emitter((p) => (p.initialize.color = color)), gpu)
        .gradients.color;
    expect(plan({ mode: "constant", color: [1, 0, 0, 1] })).toEqual([
      { t: 0, color1: [1, 0, 0, 1], color2: null },
    ]);
    expect(
      plan({ mode: "range", min: [1, 0, 0, 1], max: [0, 0, 1, 1] }),
    ).toEqual([{ t: 0, color1: [1, 0, 0, 1], color2: [0, 0, 1, 1] }]);
    expect(plan(createDefaultParticleEmitterPayload().initialize.color)).toHaveLength(2);
  });

  it("stops a once emitter natively and drives a looping lifetime curve from its start value", () => {
    const once = resolveBasicEmitterPlan(
      emitter((p) => {
        p.emitter.loop = "once";
        p.emitter.duration = 1.5;
      }),
      gpu,
    );
    expect(once.targetStopDuration).toBe(1.5);
    const looping = resolveBasicEmitterPlan(
      emitter((p) => {
        p.initialize.lifetime = {
          mode: "curve",
          keys: [
            { t: 0, value: 0.5 },
            { t: 0.5, value: 3 },
            { t: 1, value: 1 },
          ],
        };
      }),
      gpu,
    );
    expect(looping.targetStopDuration).toBe(0);
    expect(looping.lifeTime).toEqual({ min: 0.5, max: 0.5 });
    expect(looping.lifetimeBound).toBe(3);
    expect(looping.schedule.lifetimeCurve).toHaveLength(3);
  });

  it("measures prewarm in seconds and skips it for once emitters", () => {
    const plan = resolveBasicEmitterPlan(
      emitter((p) => {
        p.emitter.prewarm = 2.5;
      }),
      gpu,
    );
    expect(plan.preWarmCycles).toBeLessThanOrEqual(60);
    expect(plan.preWarmCycles * plan.preWarmStepOffset * plan.updateSpeed).toBeCloseTo(2.5);
    const once = resolveBasicEmitterPlan(
      emitter((p) => {
        p.emitter.prewarm = 2.5;
        p.emitter.loop = "once";
      }),
      gpu,
    );
    expect(once.preWarmCycles).toBe(0);
    expect(once.preWarmStepOffset).toBe(1);
  });

  describe("Speed curve", () => {
    const speedCurve: ParticleScalarKey[] = [
      { t: 0, value: 2 * M },
      { t: 0.3, value: 8 * M },
      { t: 1, value: 0 },
    ];
    const factorAt = (keys: BasicPlanFactorKey[], t: number) =>
      sampleScalarCurve(keys.map((key) => ({ t: key.t, value: key.factor })), t);

    it("emits at the first key and carries the curve in the velocity gradient", () => {
      const plan = resolveBasicEmitterPlan(
        emitter((p) => (p.initialize.speed = { mode: "curve", keys: speedCurve })),
        gpu,
      );
      expect(plan.emitPower).toEqual({ min: 2 * M, max: 2 * M });
      expect(plan.gradients.velocity).toEqual([
        { t: 0, factor: 1 },
        { t: 0.3, factor: 4 },
        { t: 1, factor: 0 },
      ]);
    });

    it("emits at the largest key when the curve starts at rest", () => {
      const plan = resolveBasicEmitterPlan(
        emitter((p) => (p.initialize.speed = { mode: "curve", keys: [{ t: 0, value: 0 }, { t: 1, value: 4 * M }] })),
        gpu,
      );
      expect(plan.emitPower).toEqual({ min: 4 * M, max: 4 * M });
      expect(plan.gradients.velocity).toEqual([{ t: 0, factor: 0 }, { t: 1, factor: 1 }]);
    });

    it("gives a flat Speed curve the native setup of the same Constant Speed", () => {
      const constant = resolveBasicEmitterPlan(emitter((p) => (p.initialize.speed = { mode: "constant", value: 3 * M })), gpu);
      const flat = resolveBasicEmitterPlan(
        emitter((p) => (p.initialize.speed = { mode: "curve", keys: [{ t: 0, value: 3 * M }, { t: 1, value: 3 * M }] })),
        gpu,
      );
      expect(flat.emitPower).toEqual(constant.emitPower);
      expect(flat.gradients.velocity?.every((key) => key.factor === 1)).toBe(true);
    });

    it("multiplies the Speed curve by Speed Over Life within 1% at every age, exactly at the keys", () => {
      const multiplier: ParticleScalarKey[] = [
        { t: 0, value: 0 },
        { t: 0.6, value: 3 },
        { t: 1, value: 0.5 },
      ];
      const plan = resolveBasicEmitterPlan(
        emitter((p) => {
          p.initialize.speed = { mode: "curve", keys: speedCurve };
          p.overLife.velocity = { enabled: true, multiplier: { mode: "curve", keys: multiplier } };
        }),
        gpu,
      );
      const keys = plan.gradients.velocity!;
      const truth = (t: number) => sampleScalarCurve(speedCurve, t) * sampleScalarCurve(multiplier, t);
      let peak = 0;
      for (let i = 0; i <= 1000; i += 1) peak = Math.max(peak, truth(i / 1000));
      for (let i = 0; i <= 1000; i += 1) {
        const t = i / 1000;
        expect(Math.abs(plan.emitPower.max * factorAt(keys, t) - truth(t))).toBeLessThanOrEqual(0.01 * peak);
      }
      for (const t of [0, 0.3, 0.6, 1]) {
        expect(keys.some((key) => key.t === t)).toBe(true);
        expect(plan.emitPower.max * factorAt(keys, t)).toBeCloseTo(truth(t), 9);
      }
    });

    it("scales a constant Speed Over Life into the Speed curve", () => {
      const plan = resolveBasicEmitterPlan(
        emitter((p) => {
          p.initialize.speed = { mode: "curve", keys: speedCurve };
          p.overLife.velocity = { enabled: true, multiplier: { mode: "constant", value: 0.5 } };
        }),
        gpu,
      );
      for (const t of [0, 0.15, 0.3, 0.8, 1]) {
        expect(plan.emitPower.max * factorAt(plan.gradients.velocity!, t)).toBeCloseTo(sampleScalarCurve(speedCurve, t) * 0.5, 9);
      }
    });

    it("keeps the product's key count when only key values change, so edits stay live", () => {
      const withValues = (top: number) => (p: ParticleEmitterPayload) => {
        p.initialize.speed = { mode: "curve", keys: [{ t: 0, value: M }, { t: 0.5, value: top * M }, { t: 1, value: M }] };
        p.overLife.velocity = { enabled: true, multiplier: { mode: "curve", keys: [{ t: 0, value: 1 }, { t: 1, value: 0 }] } };
      };
      expect(particleEmitterChangeTier(emitter(withValues(2)), emitter(withValues(9)))).toBe("live");
    });

    it("rebuilds when Speed enters or leaves Curve without Speed Over Life", () => {
      const curve = (p: ParticleEmitterPayload) => (p.initialize.speed = { mode: "curve", keys: speedCurve });
      expect(particleEmitterChangeTier(emitter(), emitter(curve))).toBe("rebuild");
      expect(particleEmitterChangeTier(emitter(curve), emitter())).toBe("rebuild");
    });
  });

  it("launches every shape at the authored speed on the GPU as on the CPU, whatever its radius", () => {
    const payload = emitter((p) => {
      p.shape = { kind: "hemisphere", radius: 50, radiusRange: 0, randomizer: 0 };
      p.initialize.speed = { mode: "range", min: 2, max: 4 };
    });
    for (const backend of ["cpu", "transformFeedback"] as const) {
      expect(resolveBasicEmitterPlan(payload, { backend, space: "world" }).emitPower).toEqual({ min: 2, max: 4 });
    }
  });

  it("caps capacity on the CPU fallback only", () => {
    const payload = emitter((p) => {
      p.emitter.capacity = 2048;
    });
    expect(resolveBasicEmitterPlan(payload, gpu).capacity).toBe(2048);
    expect(
      resolveBasicEmitterPlan(payload, { backend: "cpu", space: "local" }).capacity,
    ).toBe(512);
  });

  it("schedules bursts only while the Bursts module is enabled", () => {
    const entries = [{ time: 0, count: 5, cycles: 1, interval: 0.5 }];
    const on = emitter((p) => (p.spawn.bursts = { enabled: true, entries }));
    const off = emitter((p) => (p.spawn.bursts = { enabled: false, entries }));
    expect(resolveBasicEmitterPlan(on, gpu).schedule.bursts).toEqual(entries);
    expect(resolveBasicEmitterPlan(off, gpu).schedule.bursts).toEqual([]);
  });

  it("caps each scheduled burst at the capacity its backend runs", () => {
    const payload = emitter((p) => {
      p.emitter.capacity = 1024;
      p.spawn.bursts = {
        enabled: true,
        entries: [
          { time: 0, count: 2000, cycles: 1, interval: 0.5 },
          { time: 0.5, count: 300, cycles: 1, interval: 0.5 },
        ],
      };
    });
    const counts = (backend: "cpu" | "transformFeedback") =>
      resolveBasicEmitterPlan(payload, { backend, space: "world" }).schedule.bursts.map(
        (burst) => burst.count,
      );
    expect(counts("transformFeedback")).toEqual([1024, 300]);
    expect(counts("cpu")).toEqual([512, 300]);
    expect(payload.spawn.bursts.entries[0]!.count).toBe(2000);
  });
});

describe("Basic emitter change tiers", () => {
  const tier = (edit: Edit, base: Edit = () => {}) =>
    particleEmitterChangeTier(emitter(base), emitter((p) => {
      base(p);
      edit(p);
    }));

  it("reports no change for equal payloads", () => {
    expect(tier(() => {})).toBe("none");
  });

  it("keeps uniform and same-count gradient edits live", () => {
    expect(tier((p) => (p.spawn.rate = { mode: "constant", value: 55 }))).toBe("live");
    expect(
      tier((p) => {
        if (p.shape.kind === "cone") p.shape.radius = 0.4;
      }),
    ).toBe("live");
    expect(
      tier((p) => {
        if (p.initialize.color.mode === "curve") {
          p.initialize.color.keys[1]!.color = [1, 0, 0, 0];
        }
      }),
    ).toBe("live");
    expect(tier((p) => (p.render.blendMode = "subtract"))).toBe("live");
    expect(
      tier((p) => {
        p.spawn.rate = {
          mode: "curve",
          keys: [
            { t: 0, value: 5 },
            { t: 1, value: 50 },
          ],
        };
      }),
    ).toBe("live");
  });

  it("respawns on define and key-count changes", () => {
    expect(
      tier((p) => {
        if (p.initialize.color.mode === "curve") {
          p.initialize.color.keys.splice(1, 0, { t: 0.5, color: [1, 1, 0, 1] });
        }
      }),
    ).toBe("respawn");
    expect(
      tier((p) => {
        p.shape = { kind: "sphere", radius: 0.5, radiusRange: 1, direction: { mode: "radial", randomizer: 0 } };
      }),
    ).toBe("respawn");
    expect(
      tier((p) => {
        if (p.shape.kind === "cone") {
          p.shape.direction = { mode: "directed", direction1: [0, 1, 0], direction2: [0, 1, 0] };
        }
      }),
    ).toBe("respawn");
    expect(tier((p) => (p.render.blendMode = "multiply"))).toBe("respawn");
  });

  it("edits a Dynamic Parameter live, its key count included, and plans nothing while the module is off", () => {
    const on = (edit: (parameters: ParticleEmitterPayload["overLife"]["dynamicParameters"]) => void = () => {}) =>
      emitter((p) => { p.overLife.dynamicParameters.enabled = true; edit(p.overLife.dynamicParameters); });
    const curve = [{ t: 0, value: 0 }, { t: 0.5, value: 3 }, { t: 1, value: 1 }];
    const edited = on((parameters) => { parameters.param2 = { mode: "range", min: -2, max: 4 }; parameters.param3 = { mode: "curve", keys: curve }; });
    expect(particleEmitterChangeTier(on(), edited)).toBe("live");
    expect(resolveBasicEmitterPlan(edited, gpu).dynamicParameters).toEqual([
      { keys: [{ t: 0, value: 1 }], spread: 0 }, { keys: [{ t: 0, value: -2 }], spread: 6 }, { keys: curve, spread: 0 }, { keys: [{ t: 0, value: 1 }], spread: 0 },
    ]);
    expect(resolveBasicEmitterPlan(emitter((p) => { p.overLife.dynamicParameters.param1 = { mode: "constant", value: 3 }; }), gpu).dynamicParameters).toBeNull();
  });

  it("rebuilds when the gradient signature or native construction changes", () => {
    expect(
      tier((p) => {
        p.initialize.size = {
          mode: "curve",
          keys: [
            { t: 0, value: 1 },
            { t: 1, value: 0 },
          ],
        };
      }),
    ).toBe("rebuild");
    expect(
      tier((p) => {
        p.initialize.color = { mode: "range", min: [1, 1, 1, 1], max: [1, 0, 0, 1] };
      }),
    ).toBe("rebuild");
    expect(tier((p) => (p.overLife.drag.enabled = true))).toBe("rebuild");
    expect(tier((p) => (p.overLife.dynamicParameters.enabled = true))).toBe("rebuild");
    expect(tier((p) => (p.render.materialGuid = "mat-2"))).toBe("rebuild");
    expect(tier((p) => (p.render.billboard = "stretched"))).toBe("rebuild");
    expect(tier((p) => (p.emitter.capacity = 512))).toBe("rebuild");
    expect(tier((p) => (p.emitter.prewarm = 1))).toBe("rebuild");
  });

  it("rebuilds a once emitter's duration but keeps a loop's duration live", () => {
    expect(tier((p) => (p.emitter.duration = 3))).toBe("live");
    expect(
      tier(
        (p) => (p.emitter.duration = 3),
        (p) => (p.emitter.loop = "once"),
      ),
    ).toBe("rebuild");
  });
});
