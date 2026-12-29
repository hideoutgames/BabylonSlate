import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PerformanceRecorder, type PerformanceProfile } from "@haptic/debugger";
import { serializeRenderFrameReport, type RenderFrameReport } from "@haptic/render";
import type { TraceDocumentEntry } from "@haptic/assets";
import { useSyncExternalStore } from "react";
import { playTools } from "../lib/play-tools";
import { DiagnosticResultsStore } from "../services/diagnostic-results-store";
import DiagnosticResultsDialog from "./diagnostic-results-dialog";
import { PerformanceSummary } from "./performance-summary";
import { PerformanceTimeline } from "./performance-timeline";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";

vi.mock("../context/app-settings-context", () => ({ useAppSettings: () => ({ settings: { debuggerDefaults: {} } }) }));

afterEach(() => {
  cleanup();
  playTools.reset();
});
/** A figure's value with its unit, and what it is measured against. */
const figure = (label: string) => {
  const [value, detail] = Array.from(within(screen.getByTestId("profile-figures")).getByText(label).closest("dt")!.nextElementSibling!.children, (part) => part.textContent);
  return { value, detail };
};
const rowTexts = (testId: string, label: string) => Array.from(
  screen.getAllByTestId(testId).find((row) => row.firstElementChild!.textContent === label)!.children, (cell) => cell.textContent);
/** `frames` samples 10 ms apart, except the ones listed in `slow`, which take 40 ms. */
function recording(frames = 3, slow: readonly number[] = [], memory = false) {
  let now = 0;
  const recorder = new PerformanceRecorder({ now: () => now });
  recorder.start({ sessionId: "session", mode: "play", sourceSha: "source", buildId: null, sceneId: "scene",
    runtimeHost: "worker", quality: "low", frameCap: 60, frameIntervalMs: 1000 / 60, enabledDiagnostics: [], gpuTiming: "unavailable" });
  for (let index = 0; index < frames; index++) {
    now += slow.includes(index) ? 40 : frames === 3 ? 20 : 10;
    recorder.recordFrame({ frameId: index, tickId: index, sceneGeneration: 1, completedAtMs: now, preparationMs: 1, submissionMs: 2, copyMs: 0.5,
      drawCalls: 8, width: 640, height: 360, resolutionScale: 0.5 });
    recorder.recordTick({ tickId: index, elapsedMs: now, scriptMs: 1, physicsMs: 2, publishMs: 0.25, otherMs: 0,
      gameInstanceMs: 0.1, sceneSubsystemsMs: 0, actorsMs: 0.5, componentsMs: 0.2, objectsMs: 0, postPhysicsMs: 0.05, sceneSystemsMs: 0.15, garbageCollectionMs: 0 });
    if (memory) recorder.recordMemory({ sampledAtMs: now, textureBytes: (index + 1) * 1024 * 1024, geometryBytes: 1024 * 1024 });
  }
  return recorder.stop()!;
}
it("leads with the frame rate, the slow frames and the tick, and measures frames and ticks apart", () => {
  // Three frames 20 ms apart, so two late intervals; a tick spends 1 ms on scripts and 2 ms on physics.
  render(<PerformanceSummary profile={recording()} />);
  expect(figure("Frame Rate")).toEqual({ value: "50FPS", detail: "20.0 ms" });
  expect(figure("Slow Frames")).toEqual({ value: "2", detail: "of 2" });
  expect(figure("Script and Physics")).toEqual({ value: "3.00ms", detail: "of 15.7" });
  expect(figure("GPU")).toEqual({ value: "–", detail: "not measured" });
  expect(screen.getByRole("group", { name: "Game" }).textContent).toContain("Physics2.00");
  expect(screen.getByRole("group", { name: "Rendering" }).textContent).toContain("Submission2.00");
  // Every measurement folds out, without a budget where it has none.
  expect(screen.queryByText("All Measurements")).toBeTruthy();
  expect(screen.queryAllByTestId("profile-row")).toHaveLength(0);
  fireEvent.click(screen.getByRole("button", { name: "All Measurements" }));
  expect(rowTexts("profile-row", "Frame Time").slice(0, 7)).toEqual(["Frame Time", "2", "20.00", "20.00", "20.00", "20.00", "2 (100.0%)"]);
  expect(rowTexts("profile-row", "Physics").slice(0, 7)).toEqual(["Physics", "3", "2.00", "2.00", "2.00", "2.00", "–"]);
  expect(rowTexts("profile-row", "Scene Systems").slice(1, 3)).toEqual(["3", "0.15"]);
});
it("compares two recordings side by side, marking each percentile that got slower", () => {
  // The baseline's frames are 20 ms apart; this recording has one 40 ms frame, so its median interval is 30 ms.
  render(<PerformanceSummary profile={recording(3, [1])} baseline={{ label: "Recording 1", profile: recording() }} />);
  expect(figure("Frame Rate")).toEqual({ value: "33FPS", detail: "-33.3%" });
  expect(figure("Slow Frames")).toEqual({ value: "2", detail: "2 before" });
  // The comparison opens the measurements by itself.
  const row = screen.getAllByTestId("profile-compare-row").find((entry) => entry.textContent?.startsWith("Frame Time"))!;
  expect(row.textContent).toContain("20.00 → 30.00");
  const change = within(row).getByText(/^\+10\.00 \(\+50\.0%\)$/);
  expect(change.className).toContain("text-destructive");
  // No distribution bars while comparing.
  expect(screen.queryByRole("columnheader", { name: "Distribution" })).toBeNull();
});
it("stacks runtime ticks by phase", () => {
  render(<PerformanceTimeline profile={recording()} />);
  const legend = screen.getByTestId("performance-timeline-legend");
  expect(legend.textContent).toContain("Actors");
  expect(legend.textContent).toContain("Scene Systems");
});
it("shows a frame with the tick it presents, and a tick with the first frame presenting it", () => {
  render(<PerformanceTimeline profile={recording()} />);
  // What a frame cost comes before where and when it was measured.
  const columns = screen.getAllByRole("columnheader").map((column) => column.textContent);
  expect(columns.slice(0, 5)).toEqual(["Sample", "Frame", "Tick", "Frame Time ms", "Preparation ms"]);
  expect(columns.indexOf("Completed at ms")).toBeGreaterThan(columns.indexOf("Draw Calls"));
  expect(screen.getByRole("region", { name: "Tick 0" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Ticks" }));
  expect(screen.getByRole("columnheader", { name: "Time ms" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Frame 0" })).toBeTruthy();
});
it("plots accounted memory, lists its samples, and says when the browser reported no long tasks", () => {
  render(<PerformanceTimeline profile={recording(3, [], true)} />);
  expect(screen.getByRole("group", { name: /3 memory samples/ })).toBeTruthy();
  expect(screen.getByText(/This browser does not report long tasks/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Memory" }));
  expect(screen.getByRole("columnheader", { name: "Textures MiB" })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: "Geometry MiB" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Sample 0" }).textContent).toContain("Textures1.0 MiB");
});
describe("on the chart", () => {
  // 300 px over the 60 ms recording: a sample at t ms sits at x = 5t; the Frames track is the top 56 px.
  const at = (time: number) => Math.floor(time / 60 * 100) * 3 + 1.5;
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 130));
  });
  afterEach(() => vi.restoreAllMocks());

  it("selects a tapped tick and shows the frame that presents it", () => {
    render(<PerformanceTimeline profile={recording()} />);
    const chart = screen.getByRole("group", { name: /Performance timeline/ });
    act(() => {
      dispatchPointerEvent(chart, "pointerdown", { clientX: at(40), clientY: 80 });
      dispatchPointerEvent(chart, "pointerup", { clientX: at(40), clientY: 80 });
    });
    expect(screen.getByRole("columnheader", { name: "Time ms" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Sample 1" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Frame 1" })).toBeTruthy();
  });

  it("summarizes a dragged range of every track, until it is cleared", () => {
    render(<PerformanceTimeline profile={recording()} />);
    const chart = screen.getByRole("group", { name: /Performance timeline/ });
    act(() => {
      dispatchPointerEvent(chart, "pointerdown", { clientX: 90, clientY: 20 });
      dispatchPointerEvent(chart, "pointermove", { clientX: 210, clientY: 20 });
      dispatchPointerEvent(chart, "pointerup", { clientX: 210, clientY: 20 });
    });
    const summary = screen.getByRole("status", { name: "Range Summary" });
    // The first frame has no interval yet, so one frame of the two in range is measured.
    expect(summary.textContent).toContain("Frames 1: median 20.00 ms");
    expect(summary.textContent).toContain("Ticks 2: median 3.00 ms");
    fireEvent.click(screen.getByRole("button", { name: "Clear Range" }));
    expect(screen.queryByRole("status", { name: "Range Summary" })).toBeNull();
  });

  it("opens the Timeline at the frame picked in the Summary", () => {
    const store = new DiagnosticResultsStore();
    store.importResult({ kind: "profile", profile: recording() });
    act(() => store.open());
    render(<DiagnosticResultsDialog store={store} />);
    const chart = screen.getByRole("group", { name: "Frame time: 3 frames" });
    act(() => {
      dispatchPointerEvent(chart, "pointerdown", { clientX: at(40), clientY: 40 });
      dispatchPointerEvent(chart, "pointerup", { clientX: at(40), clientY: 40 });
    });
    expect(screen.getByRole("group", { name: /Performance timeline/ })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Sample 1" })).toBeTruthy();
    // The panel's size changes the room, not what is chosen.
    act(() => playTools.toggleFullScreen());
    expect(screen.getByRole("region", { name: "Sample 1" })).toBeTruthy();
  });

  it("plots the metric picked for frames", async () => {
    render(<PerformanceTimeline profile={recording()} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Metric" }));
    const drawCalls = await screen.findByRole("option", { name: "Draw Calls" });
    act(() => {
      dispatchPointerEvent(drawCalls, "pointerdown", { pointerType: "mouse" });
      dispatchPointerEvent(drawCalls, "pointerup", { pointerType: "mouse" });
    });
    fireEvent.click(drawCalls, { detail: 1 });
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Metric" }).textContent).toContain("Draw Calls"));
    const chart = screen.getByRole("group", { name: /Performance timeline/ });
    act(() => dispatchPointerEvent(chart, "pointermove", { pointerType: "mouse", clientX: at(40), clientY: 20 }));
    expect(screen.getByRole("tooltip").textContent).toContain("Draw Calls 8");
  });
});
it("selects the next over-budget sample in the table and its details", () => {
  render(<PerformanceTimeline profile={recording(150, [120])} />);
  fireEvent.click(screen.getByLabelText("Next Over Budget"));
  const row = screen.getByText("120", { selector: "button" }).closest('[role="row"]');
  expect(row?.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByLabelText("Sample 120")).toBeTruthy();
});
it("lists script costs by Class and opens an entry's graph at its entry node", async () => {
  const entries = [
    { assetGuid: "Door.class", classId: "Door", className: "Door", exportName: "onTick", event: "onTick", title: "Event Tick", graphId: "event-graph", nodeId: "tick" },
    { assetGuid: "Door.class", classId: "Door", className: "Door", exportName: "evaluate", title: "Transition Rule" },
  ];
  const profile: PerformanceProfile = { ...recording(), scriptEntries: entries,
    scripts: { columns: ["tickId", "entry", "calls", "totalMs"], count: 2, chunks: [Float64Array.of(0, 0, 2, 1.5, 0, 1, 1, 0.5)] } };
  const store = new DiagnosticResultsStore();
  const opened: unknown[] = [];
  store.setSourceOpener(async (location) => { opened.push(location); return "The asset is no longer in the project."; });
  store.importResult({ kind: "profile", profile });
  act(() => store.open());
  render(<DiagnosticResultsDialog store={store} />);
  fireEvent.click(screen.getByRole("button", { name: "Scripts" }));
  expect(screen.getAllByTestId("profile-script-class").map((row) => row.querySelector("th")?.textContent)).toEqual(["Door"]);
  expect(screen.getAllByTestId("profile-script-entry").map((row) => row.querySelector("th")?.textContent)).toEqual(["Event Tick", "Transition Rule"]);
  // Words in another order find the entry.
  const search = screen.getByRole("textbox", { name: "Search Classes, Events and Functions" });
  fireEvent.change(search, { target: { value: "tick event" } });
  expect(screen.getAllByTestId("profile-script-entry").map((row) => row.querySelector("th")?.textContent)).toEqual(["Event Tick"]);
  fireEvent.change(search, { target: { value: "" } });
  // An entry recorded without its node has nothing to open.
  expect(screen.queryByRole("button", { name: "Transition Rule" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Event Tick" }));
  expect(opened).toEqual([expect.objectContaining({ assetGuid: "Door.class", graphId: "event-graph", nodeId: "tick" })]);
  await waitFor(() => expect(screen.getByText("The asset is no longer in the project.")).toBeTruthy());
});
it("opens an exported frame report again without replacing the recording", async () => {
  const report: RenderFrameReport = {
    version: 1, frame: { renderFrameId: 12, snapshotFrameId: 11, tickId: 40, sceneGeneration: 2, viewId: 1, width: 640, height: 360, backend: "webgl2" },
    graphs: [], tasks: [], resources: [], limitations: [], complete: true, droppedRecords: 0, retainedBytes: 0, byteBudget: 262144,
    stages: [{ id: 0, name: "Main Scene", kind: "frameGraph", sceneUniqueId: 7, startedAtMs: 100, submissionMs: 4, completed: true }],
  };
  const store = new DiagnosticResultsStore();
  store.importResult({ kind: "profile", profile: recording() });
  act(() => store.open());
  render(<DiagnosticResultsDialog store={store} />);
  const text = serializeRenderFrameReport(report);
  const file = new File([text], "frame.babframe.json", { type: "application/json" });
  // jsdom's File has no text().
  Object.defineProperty(file, "text", { value: async () => text });
  fireEvent.change(screen.getByLabelText("Open saved result"), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByText(/Frame 12, Tick 40/)).toBeTruthy());
  expect(within(screen.getByRole("list", { name: "Executed Frame Stages" })).getAllByRole("button")).toHaveLength(1);
  // Words in another order find the stage.
  fireEvent.change(screen.getByRole("textbox", { name: "Search Stages" }), { target: { value: "scene main" } });
  expect(within(screen.getByRole("list", { name: "Executed Frame Stages" })).getAllByRole("button")).toHaveLength(1);
  // The frame's own details stand beside the stages until one is chosen.
  expect(screen.getByRole("region", { name: "This Frame" }).textContent).toContain("BackendWebGL 2");
  fireEvent.click(screen.getByTitle(/^Main Scene/));
  expect(screen.getByRole("region", { name: "Main Scene" }).textContent).toContain("Submission4.00 ms");
  fireEvent.click(screen.getByRole("button", { name: "Summary" }));
  expect(screen.getByText(/3 frames, 3 ticks/)).toBeTruthy();
});
function liveStore() {
  const store = new DiagnosticResultsStore();
  const ports = {
    startProfile: vi.fn(async () => {}), stopProfile: vi.fn(async () => recording()), captureFrame: vi.fn(async () => { throw new Error("The game is loading."); }),
    startTrace: vi.fn(async () => {}), stopTrace: vi.fn(async () => {}),
  };
  const lease = store.bindSession({ mode: "play", ...ports });
  act(() => store.open());
  const open = () => store.getSnapshot().open;
  function Host() {
    return useSyncExternalStore(store.subscribe, open) ? <DiagnosticResultsDialog store={store} /> : null;
  }
  render(<Host />);
  return { store, ports, lease };
}
/** The panel over the lower half, beside the game. */
const half = () => playTools.restore({ fullScreen: false, height: 0.5 });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

it("shows a running recording instead of an empty view, and its Summary once stopped", async () => {
  half();
  const { ports } = liveStore();
  expect(screen.getByText("No Recording")).toBeTruthy();
  await press("Record Performance");
  expect(ports.startProfile).toHaveBeenCalledExactlyOnceWith({ durationMs: 10_000, byteBudget: 16 * 1024 * 1024, gpuTiming: false });
  expect(screen.getByTestId("profiler-recording").textContent).toContain("Recording 0:00 / 0:10");
  expect(screen.queryByRole("button", { name: "Record Performance" })).toBeNull();
  // The Frame view keeps its own content, with the recording's Stop in the header.
  await press("Frame");
  expect(screen.getByText("No Frame Captured")).toBeTruthy();
  await press("Stop Recording");
  expect(ports.stopProfile).toHaveBeenCalledOnce();
  await press("Summary");
  expect(screen.getByTestId("profile-summary")).toBeTruthy();
  // The next recording starts from the header.
  expect(screen.getByRole("button", { name: "Record Performance" })).toBeTruthy();
});
it("makes way for the game it records when it fills the screen, and comes back with the result", async () => {
  const { store, ports, lease } = liveStore();
  await press("Record Performance");
  expect(ports.startProfile).toHaveBeenCalledOnce();
  expect(screen.queryByRole("dialog")).toBeNull();
  // The recording reached its length.
  act(() => lease.publishProfile({ ...recording(), stopReason: "duration" }));
  expect(screen.getByTestId("profile-summary")).toBeTruthy();
  await press("Traces");
  await press("Record Trace");
  expect(ports.startTrace).toHaveBeenCalledOnce();
  expect(store.getSnapshot().open).toBe(false);
});
it("stays open to say why a recording did not start", async () => {
  const { ports } = liveStore();
  ports.startProfile.mockRejectedValueOnce(new Error("The game is loading."));
  await press("Record Performance");
  expect(screen.getByRole("alert").textContent).toBe("The game is loading.");
});
it("says why a capture failed", async () => {
  liveStore();
  await press("Frame");
  await press("Capture Frame");
  expect(screen.getByRole("alert").textContent).toBe("The game is loading.");
});
it("records a trace, lists the project's traces with their length, and opens one", async () => {
  half();
  const { store, ports, lease } = liveStore();
  const kept: TraceDocumentEntry[] = [];
  const library = { list: vi.fn(async () => [...kept]), open: vi.fn(async () => {}) };
  store.traces = library;
  await press("Traces");
  expect(screen.getByText("No Traces")).toBeTruthy();
  await press("Record Trace");
  expect(ports.startTrace).toHaveBeenCalledOnce();
  act(() => lease.publishTraceStarted());
  expect(screen.getByRole("status").textContent).toBe("Recording0:00");
  expect(screen.queryByRole("button", { name: "Record Trace" })).toBeNull();
  await press("Stop Trace");
  expect(ports.stopTrace).toHaveBeenCalledOnce();
  act(() => lease.publishTraceEnded());
  kept.push({ path: "derived/p/traces/trace-1000-2070-31.htrace", fileName: "trace-1000-2070-31.htrace", recordedAt: 1000, durationMs: 2070, ticks: 31, size: 2048 });
  await act(async () => store.noteTraceSaved());
  const row = screen.getByTestId("trace-list-row");
  expect(row.textContent).toMatch(/2\.1 s31 ticks2\.0 KB$/);
  fireEvent.click(row);
  expect(library.open).toHaveBeenCalledExactlyOnceWith("derived/p/traces/trace-1000-2070-31.htrace");
});
it("picks one of several recordings to show and one to compare it with", async () => {
  const { store } = liveStore();
  act(() => store.importResult({ kind: "profile", profile: recording() }, "first.json"));
  expect(screen.queryByRole("combobox", { name: "Recording" })).toBeNull();
  act(() => store.importResult({ kind: "profile", profile: recording(3, [1]) }, "second.json"));
  expect(screen.getByRole("combobox", { name: "Recording" }).textContent).toContain("second.json");
  act(() => store.compareWith(store.getSnapshot().profiles[1]!.id));
  expect(figure("Frame Rate").detail).toBe("-33.3%");
  expect(screen.getAllByTestId("profile-compare-row").length).toBeGreaterThan(0);
});
it("keeps the results when the game stops, and offers nothing to record then", async () => {
  const { store, lease } = liveStore();
  act(() => store.importResult({ kind: "profile", profile: recording() }));
  expect(screen.getByRole("button", { name: "Record Performance" })).toBeTruthy();
  act(() => lease.release());
  expect(screen.getByTestId("profile-summary")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Record Performance" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Capture Frame" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Frame" }));
  expect(screen.getByText("Start Play or Preview Build to measure the game.")).toBeTruthy();
});
it("judges a recording by the frame interval it was recorded at, wherever it is opened", () => {
  // Ticks of 9 ms script and physics: within a 60 Hz frame's 15.67 ms, past a 120 Hz frame's 7.33 ms.
  const recorded = (frameIntervalMs: number) => {
    let now = 0;
    const recorder = new PerformanceRecorder({ now: () => now });
    recorder.start({ sessionId: "session", mode: "play", sourceSha: null, buildId: null, sceneId: "scene",
      runtimeHost: "worker", quality: "low", frameCap: null, frameIntervalMs, enabledDiagnostics: [], gpuTiming: "unavailable" });
    for (let index = 0; index < 4; index++) {
      now += frameIntervalMs;
      recorder.recordTick({ tickId: index, elapsedMs: now, scriptMs: 5, physicsMs: 4, publishMs: 0, otherMs: 0,
        gameInstanceMs: 0, sceneSubsystemsMs: 0, actorsMs: 5, componentsMs: 0, objectsMs: 0, postPhysicsMs: 0, sceneSystemsMs: 0, garbageCollectionMs: 0 });
    }
    return recorder.stop()!;
  };
  const overBudget = () => {
    fireEvent.click(screen.getByRole("button", { name: "All Measurements" }));
    return [figure("Script and Physics").detail, rowTexts("profile-row", "Script and Physics")[6]];
  };
  const fast = render(<PerformanceSummary profile={recorded(1000 / 120)} />);
  expect(overBudget()).toEqual(["of 7.3", "4 (100.0%)"]);
  fast.unmount();
  render(<PerformanceSummary profile={recorded(1000 / 60)} />);
  expect(overBudget()).toEqual(["of 15.7", "0 (0.0%)"]);
});
