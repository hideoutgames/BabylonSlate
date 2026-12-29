import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FeatureTestCheckReport, runFeatureTestCheck } from "../services/feature-test-check";
import type { formatFeatureTestCheckReport } from "../lib/feature-test-check-report";
import { saveFinishedCheck } from "../lib/feature-test-check-record";
import { FeatureTestCheckDialog } from "./feature-test-check-dialog";

const harness = vi.hoisted(() => ({
  released: vi.fn(),
  claim: vi.fn<() => unknown>(() => null),
  run: vi.fn<typeof runFeatureTestCheck>(),
  requestPlay: vi.fn(async () => {}),
  format: vi.fn<typeof formatFeatureTestCheckReport>(),
}));
// The formatter has its own tests; here it stands in for one that cannot read a stored report.
vi.mock("../lib/feature-test-check-report", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/feature-test-check-report")>();
  harness.format.mockImplementation(actual.formatFeatureTestCheckReport);
  return { ...actual, formatFeatureTestCheckReport: harness.format };
});
// The runner has its own tests; the dialog's contract is which mode and scenes it asks it to run.
vi.mock("../services/feature-test-check", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/feature-test-check")>(),
  runFeatureTestCheck: harness.run,
}));
// The native shell is the external side: the screen's hold, and the run a computer asked for.
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...await importOriginal<typeof import("@haptic/vfs")>(), holdScreenAwake: async () => harness.released,
}));
vi.mock("../lib/feature-test-automation", () => ({ claimAutomatedRun: harness.claim }));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({ projectName: "Feature Test", listedProjects: [] })));
vi.mock("../context/play-context", () => ({
  usePlay: () => ({ requestPlay: harness.requestPlay, playFromScene: true, setPlayFromScene: () => {}, sessionOwner: { canStart: () => true } }),
}));

describe("FeatureTestCheckDialog", () => {
  beforeEach(() => {
    localStorage.clear();
    harness.run.mockReset();
    harness.format.mockClear();
    harness.released.mockClear();
    harness.claim.mockReset().mockReturnValue(null);
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("offers Profile, which runs the check on the main scene only and shows its report", async () => {
    const report: FeatureTestCheckReport = { mode: "profile", startedAt: 1_000, durationMs: 240_000, cancelled: false, scenes: [], pageErrors: [] };
    harness.run.mockResolvedValue(report);
    const onOpenChange = vi.fn();
    render(<FeatureTestCheckDialog open onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByTestId("feature-test-check-profile"));
    expect(screen.getByTestId("feature-test-check-profile").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText(/^Plays the main scene at this device's quality settings/)).toBeTruthy();
    // Breakdown's own options stay with Breakdown.
    expect(screen.queryByTestId("feature-test-check-breakdown-ab")).toBeNull();
    fireEvent.click(screen.getByTestId("feature-test-check-start"));
    await waitFor(() => expect(harness.run).toHaveBeenCalledTimes(1));
    const options = harness.run.mock.calls[0]![0];
    expect(options.mode).toBe("profile");
    expect(options.scenes).toEqual([{ name: "main", path: "assets/main.scene.hasset" }]);
    expect(options.breakdown).toBeUndefined();
    const text = await screen.findByTestId("feature-test-check-report");
    expect((text as HTMLTextAreaElement).value).toMatch(/^Haptic Feature Test Check \(Profile\)/);
  });

  it("mounts with the project when a saved report of this build cannot be formatted, discarding it", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    harness.format.mockImplementationOnce(() => { throw new TypeError("Cannot read properties of undefined (reading 'builds')"); });
    saveFinishedCheck({ mode: "profile", startedAt: 1_000, durationMs: 1_000, cancelled: false, scenes: [], pageErrors: [] });
    render(<FeatureTestCheckDialog open onOpenChange={vi.fn()} />);
    expect(harness.format).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("feature-test-check-report")).toBeNull();
    expect(screen.getByTestId("feature-test-check-start")).toBeTruthy();
    expect(localStorage.getItem("haptic:feature-test-check:unfinished")).toBeNull();
    error.mockRestore();
  });

  it("shows a saved report of this build when it mounts", () => {
    saveFinishedCheck({ mode: "profile", startedAt: 1_000, durationMs: 1_000, cancelled: false, scenes: [], pageErrors: [] });
    render(<FeatureTestCheckDialog open onOpenChange={vi.fn()} />);
    expect((screen.getByTestId("feature-test-check-report") as HTMLTextAreaElement).value).toMatch(/^Haptic Feature Test Check \(Profile\)/);
  });

  it("writes the report once per step and only the small samples record on the 2 s timer, and runs on when storage refuses", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const writes: string[] = [];
    let full = false;
    const original = Storage.prototype.setItem;
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      writes.push(key);
      if (full && key === "haptic:feature-test-check:unfinished") throw new DOMException("full", "QuotaExceededError");
      original.call(this, key, value);
    });
    try {
      const report: FeatureTestCheckReport = { mode: "profile", startedAt: 1_000, durationMs: 240_000, cancelled: false, scenes: [], pageErrors: [] };
      let finish!: () => void;
      harness.run.mockImplementation(async (options) => {
        for (const step of ["main: measuring light baseline 1", "main: measuring light samplers off", "main: measuring light baseline 2"]) options.onStep!(step, report);
        await new Promise<void>((resolve) => { finish = resolve; });
        // A step whose write the storage refuses: the check goes on.
        full = true;
        options.onStep!("main: measuring light world hidden", report);
        return report;
      });
      render(<FeatureTestCheckDialog open onOpenChange={vi.fn()} />);
      fireEvent.click(screen.getByTestId("feature-test-check-profile"));
      fireEvent.click(screen.getByTestId("feature-test-check-start"));
      await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
      const body = () => writes.filter((key) => key === "haptic:feature-test-check:unfinished").length;
      const samples = () => writes.filter((key) => key.startsWith("haptic:feature-test-check:unfinished-samples:")).length;
      expect(body()).toBe(3);
      // Each step also takes a sample, into the samples record.
      await vi.waitFor(() => expect(samples()).toBe(3));
      const before = samples();
      // Ten seconds of the sampler: five samples, no report.
      await vi.advanceTimersByTimeAsync(10_000);
      await vi.waitFor(() => expect(samples()).toBe(before + 5));
      expect(body()).toBe(3);
      vi.useRealTimers();
      finish();
      const text = await screen.findByTestId("feature-test-check-report");
      expect((text as HTMLTextAreaElement).value).toMatch(/^Haptic Feature Test Check \(Profile\)/);
      expect(body()).toBe(4);
    } finally {
      setItem.mockRestore();
      vi.useRealTimers();
    }
  });

  it("offers a Water Breakdown, which measures FT_World's water from the Medium tier at half resolution", async () => {
    harness.run.mockResolvedValue({ mode: "breakdown", startedAt: 1_000, durationMs: 1_000, cancelled: false, scenes: [], pageErrors: [] });
    render(<FeatureTestCheckDialog open onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByTestId("feature-test-check-breakdown"));
    fireEvent.click(screen.getByTestId("feature-test-check-breakdown-water"));
    fireEvent.click(screen.getByTestId("feature-test-check-start"));
    await waitFor(() => expect(harness.run).toHaveBeenCalledTimes(1));
    const options = harness.run.mock.calls[0]![0];
    expect(options.scenes.map((scene) => scene.name)).toEqual(["FT_World"]);
    expect(options.breakdown).toMatchObject({ method: "water", tier: "medium at resolution 0.5" });
  });

  it("offers a Soak of the chosen scene and minutes, and holds the screen on until the check ends", async () => {
    let finish!: (report: FeatureTestCheckReport) => void;
    harness.run.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<FeatureTestCheckDialog open onOpenChange={vi.fn()} />);
    expect(screen.queryByTestId("feature-test-check-soak-minutes")).toBeNull();
    fireEvent.click(screen.getByTestId("feature-test-check-soak"));
    expect(screen.getByTestId("feature-test-check-soak-scene").textContent).toContain("main");
    fireEvent.change(screen.getByTestId("feature-test-check-soak-minutes"), { target: { value: "5" } });
    fireEvent.click(screen.getByTestId("feature-test-check-start"));
    await waitFor(() => expect(harness.run).toHaveBeenCalledTimes(1));
    expect(harness.run.mock.calls[0]![0]).toMatchObject({
      mode: "soak", scenes: [{ name: "main" }], soak: { minutes: 5, rowSeconds: 30, quality: null },
    });
    expect(harness.released).not.toHaveBeenCalled();
    finish({ mode: "soak", startedAt: 1_000, durationMs: 1_000, cancelled: false, scenes: [], pageErrors: [] });
    await waitFor(() => expect(harness.released).toHaveBeenCalledTimes(1));
  });

  it("starts the automated run its project was opened for without a tap, and hands it the text Copy Report gives", async () => {
    const run = {
      request: { id: "run-1", check: "soak", options: { soak: { scene: "FT_World", quality: "low" } } },
      info: { id: "run-1", project: "reused", hidden: [] }, progress: vi.fn(), finish: vi.fn(),
    };
    harness.claim.mockReturnValueOnce(run);
    harness.run.mockImplementation(async (options) => {
      options.deps.onProgress!("FT_World: soaking, row 1 of 30");
      return { mode: "soak", startedAt: 1_000, durationMs: 1_000, cancelled: false, scenes: [], pageErrors: [], automation: options.automation };
    });
    const { rerender } = render(<FeatureTestCheckDialog open={false} onOpenChange={vi.fn()} />);
    await waitFor(() => expect(run.finish).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    expect(harness.run.mock.calls[0]![0]).toMatchObject({
      mode: "soak", scenes: [{ name: "FT_World" }], soak: { minutes: 15, rowSeconds: 30, quality: "low" }, automation: { id: "run-1" },
    });
    expect(run.progress).toHaveBeenCalledWith("FT_World: soaking, row 1 of 30");
    const { text, error } = run.finish.mock.calls[0]![0] as { text: string; error: string | null };
    expect(error).toBeNull();
    expect(text).toMatch(/^Haptic Feature Test Check \(Soak\)/);
    expect(text).toContain("Automated run run-1: used the project it found");
    rerender(<FeatureTestCheckDialog open onOpenChange={vi.fn()} />);
    expect((screen.getByTestId("feature-test-check-report") as HTMLTextAreaElement).value).toBe(text);
  }, 30_000);
});
