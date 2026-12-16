import { describe, expect, it } from "vitest";
import type { MaterialCostFeatures } from "./lower";
import {
  classifyMaterialCost,
  createMaterialPreviewState,
  materialPreviewError,
  materialPreviewReducer,
  renderActionEnabled,
  type MaterialPreviewState,
} from "./preview-state";

function features(
  overrides: Partial<MaterialCostFeatures> = {},
): MaterialCostFeatures {
  return {
    operations: 6,
    textureSamples: 0,
    weight: 8,
    usesSceneDepth: false,
    usesSceneNormal: false,
    customBlocks: 0,
    ...overrides,
  };
}

const BUDGET = { frameBudgetMs: 1000 / 60, domain: "surface" as const };

function drive(
  state: MaterialPreviewState,
  events: Parameters<typeof materialPreviewReducer>[1][],
): MaterialPreviewState {
  return events.reduce(materialPreviewReducer, state);
}

describe("material cost classification", () => {
  it("calls a small surface graph cheap", () => {
    expect(classifyMaterialCost(features(), BUDGET)).toBe("cheap");
  });

  it("calls a heavy graph expensive on structure alone", () => {
    expect(
      classifyMaterialCost(features({ weight: 400, operations: 120 }), BUDGET),
    ).toBe("expensive");
  });

  it("calls many texture samples expensive", () => {
    expect(classifyMaterialCost(features({ textureSamples: 8 }), BUDGET)).toBe(
      "expensive",
    );
  });

  it("always calls custom GLSL expensive because it is unprofiled", () => {
    expect(classifyMaterialCost(features({ customBlocks: 1 }), BUDGET)).toBe(
      "expensive",
    );
  });

  it("always calls a post-process graph expensive", () => {
    expect(
      classifyMaterialCost(features(), { ...BUDGET, domain: "postProcess" }),
    ).toBe("expensive");
  });

  it("prefers measured compile times over structure once samples exist", () => {
    const slow = classifyMaterialCost(features(), {
      ...BUDGET,
      observedCompileMs: [400, 380],
    });
    expect(slow).toBe("expensive");
    const fast = classifyMaterialCost(features({ weight: 400 }), {
      ...BUDGET,
      observedCompileMs: [3, 4],
    });
    expect(fast).toBe("cheap");
  });

  it("does not let one cold compile make a simple material manual", () => {
    for (const observedCompileMs of [[900, 6], [6, 900], [900, 6, 7]]) {
      expect(classifyMaterialCost(features(), { ...BUDGET, observedCompileMs })).toBe("cheap");
    }
  });

  it("still calls consistently slow compiles expensive despite a fast outlier", () => {
    expect(
      classifyMaterialCost(features(), { ...BUDGET, observedCompileMs: [400, 5, 380] }),
    ).toBe("expensive");
  });

  it("scales the threshold with the frame budget rather than a fixed constant", () => {
    const observedCompileMs = [40, 42];
    expect(
      classifyMaterialCost(features(), { ...BUDGET, observedCompileMs }),
    ).toBe("expensive");
    expect(
      classifyMaterialCost(features(), {
        frameBudgetMs: 1000 / 4,
        domain: "surface",
        observedCompileMs,
      }),
    ).toBe("cheap");
  });
});

describe("material preview state machine", () => {
  it("starts clean with nothing compiled", () => {
    const state = createMaterialPreviewState();
    expect(state.status).toBe("clean");
    expect(state.readyGeneration).toBeNull();
  });

  it("marks an edit dirty and bumps the generation", () => {
    const state = materialPreviewReducer(createMaterialPreviewState(), {
      type: "edit",
      cost: "cheap",
    });
    expect(state.status).toBe("dirty");
    expect(state.generation).toBe(1);
  });

  it("queues a cheap graph once input goes idle", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "idle" },
    ]);
    expect(state.status).toBe("queued");
    expect(state.queuedGeneration).toBe(1);
  });

  it("leaves an expensive graph dirty when input goes idle", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "expensive" },
      { type: "idle" },
    ]);
    expect(state.status).toBe("dirty");
  });

  it("compiles an expensive graph when Render is pressed", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "expensive" },
      { type: "idle" },
      { type: "render" },
    ]);
    expect(state.status).toBe("queued");
    expect(state.queuedGeneration).toBe(1);
  });

  it("never drops the final edit made during a compile", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "lowerStart", generation: 1 },
      { type: "compileStart", generation: 1 },
      { type: "edit", cost: "cheap" },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
    ]);
    expect(state.readyGeneration).toBe(1);
    expect(state.generation).toBe(2);
    expect(state.status).toBe("dirty");
  });

  it("still queues the final edit when the compile it superseded fails", () => {
    const failed = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "lowerStart", generation: 1 },
      { type: "compileStart", generation: 1 },
      { type: "edit", cost: "cheap" },
      { type: "result", generation: 1, ok: false, error: "block failed" },
    ]);
    expect(failed.status).toBe("dirty");
    expect(failed.compilingGeneration).toBeNull();
    const queued = materialPreviewReducer(failed, { type: "idle" });
    expect(queued.status).toBe("queued");
    expect(queued.queuedGeneration).toBe(2);
  });

  it("discards a stale result from an superseded generation", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "compileStart", generation: 1 },
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "compileStart", generation: 2 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
    ]);
    expect(state.readyGeneration).toBeNull();
    expect(state.status).toBe("gpuCompiling");
  });

  it("settles on ready when the newest generation compiles", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
    ]);
    expect(state.status).toBe("ready");
    expect(state.readyGeneration).toBe(1);
  });

  it("records an error but keeps the last good generation", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
      { type: "edit", cost: "cheap" },
      { type: "idle" },
      { type: "compileStart", generation: 2 },
      { type: "result", generation: 2, ok: false, error: "block failed" },
    ]);
    expect(state.status).toBe("error");
    expect(materialPreviewError(state)).toBe("block failed");
    expect(state.readyGeneration).toBe(1);
  });

  it("collects compile samples so the policy can adapt", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 12 },
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 2 },
      { type: "result", generation: 2, ok: true, durationMs: 18 },
    ]);
    expect(state.compileSamplesMs).toEqual([12, 18]);
  });

  it("allows a manual Render while clean but blocks queued or compiling work", () => {
    const clean = createMaterialPreviewState();
    expect(renderActionEnabled(clean)).toBe(true);
    const queued = drive(clean, [
      { type: "edit", cost: "expensive" },
      { type: "render" },
    ]);
    expect(renderActionEnabled(queued)).toBe(false);
    const compiling = materialPreviewReducer(queued, {
      type: "compileStart",
      generation: 1,
    });
    expect(renderActionEnabled(compiling)).toBe(false);
  });

  it("enables Render while dirty and after an error", () => {
    const dirty = materialPreviewReducer(createMaterialPreviewState(), {
      type: "edit",
      cost: "expensive",
    });
    expect(renderActionEnabled(dirty)).toBe(true);
    const failed = drive(dirty, [
      { type: "render" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: false, error: "nope" },
    ]);
    expect(renderActionEnabled(failed)).toBe(true);
  });

  it("queues a fresh generation when Render is pressed on a ready preview", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 4 },
    ]);
    expect(renderActionEnabled(state)).toBe(true);
    const refreshed = materialPreviewReducer(state, { type: "render" });
    expect(refreshed.status).toBe("queued");
    expect(refreshed.generation).toBe(2);
    expect(refreshed.queuedGeneration).toBe(2);
  });

  it("keeps a presentation failure, and a failed status, through a later successful compile", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
      { type: "previewError", error: "Environment irradiance preparation failed." },
    ]);
    expect(state.status).toBe("error");
    expect(materialPreviewError(state)).toBe("Environment irradiance preparation failed.");
    // An edit compiles while the presenter still cannot draw: the message stays and the preview is still not ready.
    const recompiled = drive(state, [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 2 },
      { type: "result", generation: 2, ok: true, durationMs: 5 },
    ]);
    expect(recompiled.status).toBe("error");
    expect(recompiled.readyGeneration).toBe(2);
    expect(materialPreviewError(recompiled)).toBe("Environment irradiance preparation failed.");
    // The presenter drew a frame: ready, no error line.
    const presented = materialPreviewReducer(recompiled, { type: "previewError", error: null });
    expect(presented.status).toBe("ready");
    expect(materialPreviewError(presented)).toBeNull();
  });

  it("fails a first compile that succeeds after the presentation already failed", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "previewError", error: "readback lost" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
    ]);
    expect(state.status).toBe("error");
    expect(materialPreviewError(state)).toBe("readback lost");
  });

  it("keeps a compile failure when the presentation recovers", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
      { type: "previewError", error: "readback lost" },
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 2 },
      { type: "result", generation: 2, ok: false, error: "block failed" },
      { type: "previewError", error: null },
    ]);
    expect(state.status).toBe("error");
    expect(materialPreviewError(state)).toBe("block failed");
    const fixed = drive(state, [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 3 },
      { type: "result", generation: 3, ok: true, durationMs: 5 },
    ]);
    expect(fixed.status).toBe("ready");
    expect(materialPreviewError(fixed)).toBeNull();
  });

  it("fails on a link error found after the compile succeeded, until the next compile succeeds", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 1 },
      { type: "result", generation: 1, ok: true, durationMs: 5 },
      { type: "programError", error: "link failed" },
      // The presenter's own frames recovering do not hide the link failure.
      { type: "previewError", error: null },
    ]);
    expect(state.status).toBe("error");
    expect(materialPreviewError(state)).toBe("link failed");
    const fixed = drive(state, [
      { type: "edit", cost: "cheap" },
      { type: "compileStart", generation: 2 },
      { type: "result", generation: 2, ok: true, durationMs: 5 },
    ]);
    expect(fixed.status).toBe("ready");
    expect(materialPreviewError(fixed)).toBeNull();
  });

  it("resets to clean on dispose", () => {
    const state = drive(createMaterialPreviewState(), [
      { type: "edit", cost: "cheap" },
      { type: "dispose" },
    ]);
    expect(state.status).toBe("clean");
    expect(state.queuedGeneration).toBeNull();
  });
});
