// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentsStorageAdapter, type HostDeviceState, type HostWebProcess, type ThermalState } from "@haptic/vfs";
import { createFakeDocumentsFs } from "@haptic/vfs/fake-documents-fs";
import type { FeatureTestCheckReport } from "../services/feature-test-check";
import type { AutomationHost } from "./feature-test-automation";

const settings = vi.hoisted(() => ({ debugMode: false, dropEditorWorldDuringPlay: false }));
/** Whether the app's settings refuse to be stored. */
const storing = vi.hoisted(() => ({ fails: false }));
vi.mock("../context/app-settings-context", () => ({
  updateAppSettings: async (mutate: (value: typeof settings) => void) => {
    if (storing.fails) throw new Error("the settings could not be stored");
    mutate(settings);
  },
}));

const ROOT = "Application Support/Haptic/Automation";
const report = (patch: Partial<FeatureTestCheckReport> = {}): FeatureTestCheckReport =>
  ({ mode: "quick", startedAt: 1, durationMs: 2, cancelled: false, scenes: [], pageErrors: [], ...patch });

/** The app's automation folder over an in-memory Capacitor Filesystem, and a device whose heat the test sets. */
function device(files: Record<string, unknown> = {}) {
  const fs = createFakeDocumentsFs();
  for (const [path, value] of Object.entries(files)) {
    const parts = `${ROOT}/${path}`.split("/");
    for (let depth = 1; depth < parts.length; depth++) fs.tree.set(parts.slice(0, depth).join("/"), { kind: "dir" });
    fs.tree.set(parts.join("/"), { kind: "file", data: new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)) });
  }
  let now = Date.UTC(2026, 0, 1);
  const state: { thermal: ThermalState | null } = { thermal: "nominal" };
  const web: { process: HostWebProcess | null } = { process: null };
  const released = vi.fn();
  const host: AutomationHost = {
    storage: async () => {
      const storage = new DocumentsStorageAdapter({ fs, location: "library", platform: "ios" });
      await storage.openDocumentsProject("Automation");
      return storage;
    },
    deviceState: async (): Promise<HostDeviceState | null> =>
      state.thermal && { thermal: state.thermal, lowPowerMode: false, batteryLevel: 1, charging: true },
    webProcess: async () => web.process,
    holdScreenAwake: vi.fn(async () => released),
    now: () => now,
    sleep: async (ms) => { now += ms; },
  };
  const read = (path: string) => {
    const data = fs.tree.get(`${ROOT}/${path}`)?.data;
    return data ? new TextDecoder().decode(data) : null;
  };
  return { fs, host, state, web, released, read, status: (id: string) => JSON.parse(read(`runs/${id}/status.json`) ?? "null") as Record<string, unknown> | null };
}

/** The module as a freshly launched app holds it. */
async function launch() {
  vi.resetModules();
  return import("./feature-test-automation");
}

beforeEach(() => {
  settings.debugMode = false;
  settings.dropEditorWorldDuringPlay = false;
  storing.fails = false;
  localStorage.clear();
  vi.stubGlobal("__HAPTIC_BUILD_LABEL__", "0.0.1 Development build");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("takeAutomatedRun", () => {
  it("moves the request into its run's folder and starts, so the next launch does not run it again", async () => {
    const request = { id: "run-1", check: "quick" };
    // A run of the same id before left its answers.
    const app = device({ "request.json": request, "runs/run-1/status.json": { id: "run-1", state: "finished" }, "runs/run-1/report.txt": "old" });
    const run = await (await launch()).takeAutomatedRun(true, app.host);
    expect(run?.request).toEqual(request);
    expect(app.read("request.json")).toBeNull();
    expect(JSON.parse(app.read("runs/run-1/request.json")!)).toEqual(request);
    expect(app.read("runs/run-1/report.txt")).toBeNull();
    expect(app.status("run-1")).toEqual({
      id: "run-1", state: "starting", stage: "starting", updatedAt: "2026-01-01T00:00:00.000Z", startedAt: "2026-01-01T00:00:00.000Z",
      thermal: "nominal", lowPowerMode: false,
    });
    // The app dies here: the next launch finds a dead run and no request.
    expect(await (await launch()).takeAutomatedRun(true, app.host)).toBeNull();
    expect(app.status("run-1")).toMatchObject({ state: "crashed" });
    await run!.fail("the test ends it");
  });

  it("does not start a request it could not move", async () => {
    const app = device({ "request.json": { id: "run-1", check: "quick" } });
    app.fs.deleteFile = async () => { throw new Error("read-only"); };
    await expect((await launch()).takeAutomatedRun(true, app.host)).rejects.toThrow("read-only");
    expect(app.read("runs/run-1/status.json")).toBeNull();
  });

  it("answers a request it cannot read in runs/invalid and deletes it", async () => {
    const app = device({ "request.json": { id: "run-1", check: "stress" } });
    expect(await (await launch()).takeAutomatedRun(true, app.host)).toBeNull();
    expect(app.status("invalid")).toMatchObject({ state: "failed", error: expect.stringContaining("check is not one of") });
    expect(app.read("request.json")).toBeNull();
    expect(app.read("runs/run-1/request.json")).toBeNull();
  });

  it("takes an empty object as a withdrawn request: deleted, with no answer", async () => {
    const app = device({ "request.json": "{}\n" });
    expect(await (await launch()).takeAutomatedRun(true, app.host)).toBeNull();
    expect(app.read("request.json")).toBeNull();
    expect(app.status("invalid")).toBeNull();
  });

  it("takes requests only as the app starts", async () => {
    const app = device();
    const automation = await launch();
    expect(await automation.takeAutomatedRun(true, app.host)).toBeNull();
    await (await app.host.storage())!.writeText("request.json", JSON.stringify({ id: "late", check: "quick" }));
    expect(await automation.takeAutomatedRun(true, app.host)).toBeNull();
    expect(app.read("request.json")).not.toBeNull();
  });

  it("settles a run the app stopped during with what its own check had kept, and leaves ended runs alone", async () => {
    const dead = { id: "dead", state: "running", stage: "main: soaking, row 3 of 30", startedAt: "2025-12-31T23:00:00.000Z", updatedAt: "2025-12-31T23:10:00.000Z" };
    const app = device({ "runs/dead/request.json": { id: "dead", check: "soak" }, "runs/dead/status.json": dead, "runs/early/request.json": {}, "runs/done/status.json": { id: "done", state: "finished" } });
    const { saveUnfinishedCheck } = await import("./feature-test-check-record");
    saveUnfinishedCheck({ step: "main: soaking, row 3 of 30", report: report({ mode: "soak", automation: { id: "dead", project: "reused", hidden: [] } }), resources: [] });
    localStorage.setItem("haptic:feature-test-check:automation-restore-debug", "1");
    settings.debugMode = true;
    expect(await (await launch()).takeAutomatedRun(true, app.host)).toBeNull();
    expect(app.status("dead")).toMatchObject({ state: "crashed", stage: "main: soaking, row 3 of 30", startedAt: dead.startedAt });
    expect(app.read("runs/dead/report.txt")).toContain("DID NOT FINISH");
    // The rows it had, for a computer to compare.
    expect(JSON.parse(app.read("runs/dead/report.json")!)).toMatchObject({
      request: { id: "dead", check: "soak" }, build: { channel: "development" },
      report: { mode: "soak", automation: { id: "dead" }, unfinished: { step: "main: soaking, row 3 of 30" } },
    });
    expect(app.read("runs/early/report.json")).toBeNull();
    // Another run's record is not this one's.
    expect(app.status("early")).toMatchObject({ state: "crashed", stage: "starting" });
    expect(app.read("runs/early/report.txt")).toContain("before its check kept anything");
    expect(app.status("done")).toEqual({ id: "done", state: "finished" });
    // Debug Mode, which the dead run had turned on.
    expect(settings.debugMode).toBe(false);
    // The report's formatter loads with the first crashed run.
  }, 30_000);

  it.each<[string, HostWebProcess | null, string]>([
    ["the page's process ended by the system", { launchedAt: 1, terminatedAt: Date.UTC(2025, 11, 31, 23, 10, 5), active: true },
      "the system terminated the web content process at 2025-12-31T23:10:05.000Z, with the app in front; the app itself went on"],
    ["the whole app stopped", { launchedAt: Date.UTC(2025, 11, 31, 23, 20), terminatedAt: null, active: null },
      "the whole app was stopped, not only its page (the app process started again at 2025-12-31T23:20:00.000Z)"],
    ["an earlier page's end, before the run", { launchedAt: 1, terminatedAt: Date.UTC(2025, 11, 31, 22), active: true },
      "the page was reloaded; the system terminated neither the app nor its web content process"],
  ])("tells a crashed run's cause: %s", async (_, process, cause) => {
    const app = device({ "runs/dead/request.json": { id: "dead", check: "soak" }, "runs/dead/status.json": {
      id: "dead", state: "running", stage: "main: soaking, row 3 of 30", startedAt: "2025-12-31T23:00:00.000Z", updatedAt: "2025-12-31T23:10:00.000Z",
    } });
    app.web.process = process;
    const { saveUnfinishedCheck } = await import("./feature-test-check-record");
    saveUnfinishedCheck({ step: "main: soaking, row 3 of 30", report: report({ mode: "soak", automation: { id: "dead", project: "reused", hidden: [] } }), resources: [] });
    expect(await (await launch()).takeAutomatedRun(true, app.host)).toBeNull();
    expect(app.status("dead")!.error).toContain(`last alive 2025-12-31T23:10:00.000Z: ${cause}`);
    expect(app.read("runs/dead/report.txt")).toContain(`the app stopped while main: soaking, row 3 of 30: ${cause}.`);
    expect(JSON.parse(app.read("runs/dead/report.json")!).report.unfinished.stoppedBy).toBe(cause);
  }, 30_000);
});

describe("AutomatedRun", () => {
  async function started(request: Record<string, unknown> = {}, thermal: ThermalState | null = "nominal") {
    const app = device({ "request.json": { id: "run-1", check: "quick", ...request } });
    app.state.thermal = thermal;
    const automation = await launch();
    const run = (await automation.takeAutomatedRun(true, app.host))!;
    return { app, automation, run };
  }

  it("holds the screen from its start, turns Debug Mode on, writes the report before the status ends, and puts both back", async () => {
    const { app, automation, run } = await started();
    expect(app.host.holdScreenAwake).toHaveBeenCalledTimes(1);
    expect(automation.claimAutomatedRun()).toBeNull();
    await run.openingProject("created");
    expect(settings.debugMode).toBe(true);
    expect(automation.claimAutomatedRun()).toBe(run);
    expect(automation.claimAutomatedRun()).toBeNull();
    run.progress("main: starting Play");
    await vi.waitFor(() => expect(app.status("run-1")).toMatchObject({ state: "running", stage: "main: starting Play" }));
    // Files as they reach their final names.
    const rename = app.fs.rename;
    const order: string[] = [];
    app.fs.rename = async (options) => {
      await rename(options);
      order.push(options.to.slice(options.to.lastIndexOf("/") + 1));
    };
    expect(app.released).not.toHaveBeenCalled();
    const result = report({ automation: run.info, deviceStates: { atStart: { thermal: "fair", lowPowerMode: false, batteryLevel: 1, charging: true }, changes: [] } });
    await run.finish({ text: "the report", report: result, error: null });
    expect(app.status("run-1")).toMatchObject({ state: "finished" });
    expect(app.status("run-1")).not.toHaveProperty("error");
    expect(app.read("runs/run-1/report.txt")).toBe("the report");
    expect(JSON.parse(app.read("runs/run-1/report.json")!)).toEqual({
      request: { id: "run-1", check: "quick" },
      build: { label: "0.0.1 Development build", channel: "development", packageVersion: null, appleBuildNumber: null, sourceSha: null },
      thermalAtStart: "fair", report: JSON.parse(JSON.stringify(result)),
    });
    expect(order.indexOf("status.json")).toBeGreaterThan(order.indexOf("report.txt"));
    expect(order.indexOf("status.json")).toBeGreaterThan(order.indexOf("report.json"));
    expect(app.released).toHaveBeenCalledTimes(1);
    expect(settings.debugMode).toBe(false);
  });

  it("keeps when the app was off the screen during the run, and nothing after its end", async () => {
    const { app, run } = await started();
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const show = async (state: DocumentVisibilityState, afterMs: number) => {
      await app.host.sleep(afterMs);
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      await show("visible", 1_000);
      expect(run.info.hidden).toEqual([]);
      await show("hidden", 4_000);
      await show("visible", 12_000);
      await show("hidden", 3_000);
      expect(run.info.hidden).toEqual([{ atMs: 5_000, ms: 12_000 }, { atMs: 20_000, ms: null }]);
      await run.finish({ text: "the report", report: report({ automation: run.info }), error: null });
      await show("visible", 1_000);
      expect(run.info.hidden).toEqual([{ atMs: 5_000, ms: 12_000 }, { atMs: 20_000, ms: null }]);
      expect(JSON.parse(app.read("runs/run-1/report.json")!).report.automation.hidden).toHaveLength(2);
      // Launched behind another app: hidden from the start, with no event to say so.
      visibility.mockReturnValue("hidden");
      const behind = await started();
      expect(behind.run.info.hidden).toEqual([{ atMs: 0, ms: null }]);
      await behind.run.fail("done");
    } finally {
      visibility.mockRestore();
    }
  });

  it("keeps a picture in the run's own folder, whatever its name", async () => {
    const { app, run } = await started();
    expect(await run.savePicture("FT_World-../low", new Blob(["jpeg"]))).toBe("pictures/FT_World----low.jpg");
    expect(app.read("runs/run-1/pictures/FT_World----low.jpg")).toBe("jpeg");
    await run.fail("done");
  });

  it("leaves Debug Mode on for a user who has it on", async () => {
    settings.debugMode = true;
    const { run } = await started();
    await run.openingProject("reused");
    await run.fail("stop");
    expect(settings.debugMode).toBe(true);
  });

  describe("Drop Editor World During Simulation and Play", () => {
    const asked = (drop: boolean) => ({ check: "soak", options: { dropEditorWorldDuringPlay: drop } });
    const finished = (run: { info: FeatureTestCheckReport["automation"] }) => ({ text: "the report", report: report({ automation: run.info }), error: null });

    it("is on for a run that asks for it, says so in the report, and is put back at its end", async () => {
      const { app, run } = await started(asked(true));
      expect(settings.dropEditorWorldDuringPlay).toBe(false);
      await run.openingProject("reused");
      expect(settings.dropEditorWorldDuringPlay).toBe(true);
      await run.finish(finished(run));
      expect(settings.dropEditorWorldDuringPlay).toBe(false);
      expect(JSON.parse(app.read("runs/run-1/report.json")!).report.automation.dropEditorWorldDuringPlay).toBe(true);
      expect(localStorage).toHaveLength(0);
    });

    it("is put back when the run fails", async () => {
      const { run } = await started(asked(true));
      await run.openingProject("reused");
      await run.fail("its project did not open");
      expect(settings.dropEditorWorldDuringPlay).toBe(false);
    });

    it.each([false, true])("is put back to the app's own %s at the next launch after the app stopped during the run", async (own) => {
      settings.dropEditorWorldDuringPlay = own;
      const { app, run } = await started(asked(!own));
      await run.openingProject("reused");
      expect(settings.dropEditorWorldDuringPlay).toBe(!own);
      // The page ends here. The next launch first cannot store its settings, and keeps what to put back for the one after.
      storing.fails = true;
      await (await launch()).takeAutomatedRun(true, app.host);
      expect(settings.dropEditorWorldDuringPlay).toBe(!own);
      storing.fails = false;
      await (await launch()).takeAutomatedRun(true, app.host);
      expect(settings.dropEditorWorldDuringPlay).toBe(own);
      expect(localStorage).toHaveLength(0);
      await run.fail("the test ends it");
    });

    it.each([false, true])("stays the app's own %s for a run that asks for nothing, and the report says which it was", async (own) => {
      settings.dropEditorWorldDuringPlay = own;
      const { app, run } = await started();
      await run.openingProject("reused");
      expect(settings.dropEditorWorldDuringPlay).toBe(own);
      await run.finish(finished(run));
      expect(settings.dropEditorWorldDuringPlay).toBe(own);
      expect(JSON.parse(app.read("runs/run-1/report.json")!).report.automation.dropEditorWorldDuringPlay).toBe(own);
    });
  });

  it.each<[string, FeatureTestCheckReport, string | null, string]>([
    ["a cancelled check", report({ cancelled: true }), null, "the check was cancelled"],
    ["a check that threw", report({ cancelled: true }), "boom", "boom"],
    ["a soak that ended early", report({ scenes: [{ play: { soak: { ended: "the graphics context was lost 4:30 into the soak" } } }] as never }), null,
      "the soak ended early: the graphics context was lost 4:30 into the soak"],
  ])("fails on %s, with its report", async (_, result, error, reason) => {
    const { app, run } = await started();
    await run.finish({ text: "partial", report: result, error });
    expect(app.status("run-1")).toMatchObject({ state: "failed", error: reason });
    expect(app.read("runs/run-1/report.txt")).toBe("partial");
  });

  it("waits until the device is as cool as asked, and records the wait", async () => {
    const { app, run } = await started({ waitForThermal: { state: "fair", maxMinutes: 10 } }, "critical");
    const sleep = app.host.sleep;
    let polls = 0;
    app.host.sleep = async (ms) => { await sleep(ms); polls += 1; if (polls === 3) app.state.thermal = "fair"; };
    const stages: string[] = [];
    await run.waitForThermal((stage) => stages.push(stage));
    expect(stages[0]).toBe("waiting for thermal state fair, now critical");
    expect(run.info.thermalWait).toEqual({ target: "fair", waitedMs: 15_000, startedAt: "critical", endedAt: "fair", outcome: "reached" });
    await vi.waitFor(() => expect(app.status("run-1")).toMatchObject({ state: "waiting-thermal" }));
    await run.fail("done");
  });

  it("starts anyway once the wait's limit passes, and at once where no thermal state is reported", async () => {
    const hot = await started({ waitForThermal: { state: "nominal", maxMinutes: 1 } }, "serious");
    await hot.run.waitForThermal(() => {});
    expect(hot.run.info.thermalWait).toMatchObject({ waitedMs: 60_000, endedAt: "serious", outcome: "timed-out" });
    await hot.run.fail("done");
    expect(JSON.parse(hot.app.read("runs/run-1/report.json")!)).toMatchObject({ thermalAtStart: "serious", report: null });
    const unknown = await started({ waitForThermal: { state: "nominal", maxMinutes: 1 } }, null);
    await unknown.run.waitForThermal(() => {});
    expect(unknown.run.info.thermalWait).toMatchObject({ waitedMs: 0, startedAt: null, outcome: "unreported" });
    await unknown.run.fail("done");
  });

  it("changes updatedAt with every write, at least every ten seconds with nothing new to say, until it ends", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      const { app, run } = await started();
      const seen = [app.status("run-1")!.updatedAt];
      // The clock stands still: the value still changes.
      for (let beat = 0; beat < 3; beat++) {
        vi.advanceTimersByTime(10_000);
        await vi.waitFor(() => expect(seen).not.toContain(app.status("run-1")!.updatedAt));
        seen.push(app.status("run-1")!.updatedAt);
      }
      await run.fail("done");
      const ended = app.status("run-1")!.updatedAt;
      vi.advanceTimersByTime(60_000);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(app.status("run-1")!.updatedAt).toBe(ended);
    } finally {
      vi.useRealTimers();
    }
  });
});
