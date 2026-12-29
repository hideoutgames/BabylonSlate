import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { TracePayload } from "@haptic/debugger";
import {
  TraceLogPanel,
  TraceSnapshotPanel,
  TraceTimelinePanel,
} from "./trace-editor";
import { TracePlaybackProvider } from "../context/trace-playback-context";
import { traceRetentionSummary } from "../lib/trace-view";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";

const traceDocument = vi.hoisted(() => ({
  id: "trace:traces/session.htrace",
  content: null as unknown,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({ openDocuments: [traceDocument] })));

const panelProps = {} as IDockviewPanelProps;

function TraceDocument() {
  return (
    <TracePlaybackProvider documentId={traceDocument.id}>
      <TraceTimelinePanel {...panelProps} />
      <TraceSnapshotPanel {...panelProps} />
      <TraceLogPanel {...panelProps} />
    </TracePlaybackProvider>
  );
}

function renderTrace(payload: TracePayload) {
  traceDocument.content = payload;
  const result = render(<TraceDocument />);
  return {
    ...result,
    rerenderTrace(next: TracePayload) {
      traceDocument.content = next;
      result.rerender(<TraceDocument />);
    },
  };
}

const actor = (guid: string, health: number) => ({
  guid,
  classId: "PlayerCharacter",
  spawnIndex: 0,
  transform: { position: [1, 2, 3], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  variables: {
    name: guid,
    health,
    samples: [1, 2, 3, 4, 5, 6],
    target: null,
    enabled: false,
  },
  components: [],
});
const payload: TracePayload = {
  seed: 7,
  retention: { byteBudget: 64 * 1024, droppedFrames: 0, complete: true, stopReason: "requested" },
  // Recorded at 120 Hz: a frame's budget is 7.33 ms.
  frameIntervalMs: 1000 / 120,
  frames: [
    {
      tickIndex: 501,
      deltaSeconds: 1 / 60,
      physicsSteps: 1,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 1,
      physicsMs: 0.5,
      logs: [
        { severity: "warn", category: "combat", message: "first warning" },
      ],
      prints: [{ message: "print-a", key: "health" }],
      snapshotText: JSON.stringify({
        tickIndex: 501,
        dt: 1 / 60,
        gameInstance: null,
        actors: [actor("player", 100), actor("removed", 10)],
      }),
    },
    {
      tickIndex: 502,
      deltaSeconds: 1 / 60,
      physicsSteps: 1,
      physicsAlpha: 1,
      timeDilation: 1,
      scriptMs: 12,
      physicsMs: 2,
      logs: [
        { severity: "error", category: "combat", message: "second error" },
      ],
      prints: [],
      snapshotText: JSON.stringify({
        tickIndex: 502,
        dt: 1 / 60,
        gameInstance: null,
        actors: [actor("added", 20), actor("player", 75)],
      }),
      inputEvents: [{ type: "key", code: "Space", down: true, tick: 502 }],
      bt: [
        {
          slotId: 2,
          status: "running",
          btNodeId: "chase",
          lastResults: {},
          blackboard: { target: "player" },
          stack: [],
          nodeMemory: {},
        },
      ],
    },
  ],
};

describe("Trace document panels", () => {
  afterEach(cleanup);

  it("says what a trace lost to its memory budget, and how it ended in its details", async () => {
    const { rerenderTrace } = renderTrace({
      ...payload,
      retention: { byteBudget: 1024 * 1024, droppedFrames: 1, complete: false, stopReason: "oversized-frame" },
    });
    expect(screen.getByTestId("trace-loss").textContent).toBe("First 1 tick not kept");
    rerenderTrace(payload);
    expect(screen.queryByTestId("trace-loss")).toBeNull();
    expect(traceRetentionSummary(payload)).toBe("Seed 7. Up to 64.0 KB, stopped by you.");
    expect(screen.getByTestId("trace-about").textContent).toBe("About This Trace");
  });

  it("expands and collapses the selected actor with the keyboard", () => {
    renderTrace(payload);
    const tree = screen.getByRole("tree", { name: "Snapshot" });
    fireEvent.keyDown(tree, { key: "Home" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(
      within(tree)
        .getAllByRole("treeitem")
        .some((row) => row.textContent?.includes("Identity")),
    ).toBe(true);
    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(
      within(tree)
        .getAllByRole("treeitem")
        .some((row) => row.textContent?.includes("Identity")),
    ).toBe(false);
  });

  it("shows a tick's costs against its budget and goes to a tick by its number", () => {
    renderTrace(payload);
    const tick = () => (screen.getByTestId("trace-playback-frame") as HTMLInputElement).value;
    const costs = () => screen.getByTestId("trace-frame-summary").textContent;
    // It opens at the last tick recorded: 14 ms fits a 60 Hz frame but not the 120 Hz one it was recorded at.
    expect(tick()).toBe("502");
    expect(costs()).toBe("Script12.00Physics2.0014.00 of 7.33 ms");
    expect(screen.getByTestId("trace-playback-time").textContent).toBe("0.03 / 0.03 s");
    fireEvent.click(screen.getByRole("button", { name: "Previous Tick" }));
    expect(tick()).toBe("501");
    expect(costs()).toBe("Script1.00Physics0.501.50 of 7.33 ms");
    fireEvent.change(screen.getByTestId("trace-playback-frame"), { target: { value: "502" } });
    fireEvent.blur(screen.getByTestId("trace-playback-frame"));
    expect(tick()).toBe("502");
  });

  it("searches nested values and preserves selection across reordered actors", () => {
    renderTrace(payload);
    fireEvent.change(screen.getByRole("textbox", { name: "Search Snapshot" }), {
      target: { value: "health" },
    });
    const tree = screen.getByRole("tree", { name: "Snapshot" });
    // Actors go by their names, as in the Play Inspector.
    expect(within(tree).getAllByRole("treeitem").map((row) => row.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^added/), expect.stringMatching(/^player/)]));
    const health = within(tree)
      .getAllByRole("treeitem")
      .find(
        (row) =>
          row.textContent?.includes("Health") && row.textContent.includes("75"),
      )!;
    const healthIndex = within(tree).getAllByRole("treeitem").indexOf(health);
    fireEvent.keyDown(tree, { key: "Home" });
    for (let i = 0; i < healthIndex; i++)
      fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(screen.getByTestId("trace-value-detail").textContent).toContain(
      "75",
    );
    fireEvent.click(screen.getByRole("button", { name: "Previous Tick" }));
    expect(screen.getByTestId("trace-value-detail").textContent).toContain(
      "100",
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Search Snapshot" }), {
      target: { value: "samples" },
    });
    expect(tree.textContent).toContain("Samples6");
    expect(tree.textContent).toContain("[5]");
  });

  it("lists what a tick changed under the object it belongs to, with its values, and one change in full", () => {
    renderTrace(payload);
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    const changes = screen.getByTestId("trace-snapshot-changes");
    expect(within(changes).getByTitle("player › Variables").textContent).toBe("player › Variables");
    const health = within(changes).getByTitle("Changed: player › Variables › Health");
    expect(health.textContent).toBe("ChangedHealth100 → 75");
    expect(within(changes).getByTitle("Actors")).toBeTruthy();
    expect(within(changes).getByTitle("Added: added").textContent).toBe("Addedadded");
    expect(within(changes).getByTitle("Removed: removed").textContent).toBe("Removedremoved");
    fireEvent.click(health);
    expect(screen.getByTestId("trace-change-detail").textContent).toContain("Before: 100\nAfter: 75");
    fireEvent.click(screen.getByRole("button", { name: "Previous Tick" }));
    expect(screen.getByText("First Recorded Tick")).toBeTruthy();
  });

  it("filters changes by kind, path and the recorded before and after values", () => {
    renderTrace(payload);
    fireEvent.click(screen.getByRole("button", { name: "Changes" }));
    const search = screen.getByRole("textbox", { name: "Search Snapshot" });
    const changes = () => screen.getByTestId("trace-snapshot-changes").textContent ?? "";
    fireEvent.change(search, { target: { value: "removed" } });
    expect(changes()).toContain("Removed");
    expect(changes()).not.toContain("Added");
    expect(changes()).not.toContain("Health");
    fireEvent.change(search, { target: { value: " 75 " } });
    expect(changes()).toContain("Health");
    expect(changes()).not.toContain("Removed");
    // Words in another order find the same change.
    fireEvent.change(search, { target: { value: "75 health" } });
    expect(changes()).toContain("Health");
    expect(changes()).not.toContain("Removed");
    fireEvent.change(search, { target: { value: "no such change" } });
    expect(screen.getByText("No Matching Changes")).toBeTruthy();
    fireEvent.change(search, { target: { value: "" } });
    expect(changes()).toContain("Added");
  });

  it("shows recorded inputs and behaviour trees even without a world snapshot", () => {
    renderTrace({
      ...payload,
      frames: [{ ...payload.frames[1]!, snapshotText: undefined }],
    });
    expect(screen.getByText("No Snapshot Recorded")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Search Snapshot" }), {
      target: { value: "Space" },
    });
    expect(
      screen.getByRole("tree", { name: "Snapshot" }).textContent,
    ).toContain("Space");
    fireEvent.change(screen.getByRole("textbox", { name: "Search Snapshot" }), {
      target: { value: "chase" },
    });
    expect(
      screen.getByRole("tree", { name: "Snapshot" }).textContent,
    ).toContain("chase");
  });

  it("shows a snapshot it cannot read as its text, and says when nothing was recorded", () => {
    const { rerenderTrace } = renderTrace({
      ...payload,
      frames: [{ ...payload.frames[0]!, snapshotText: "tick=501" }],
    });
    expect(screen.getByText(/This tick's snapshot could not be read/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Raw" }));
    expect(screen.getByTestId("trace-snapshot-raw").textContent).toBe(
      "tick=501",
    );
    rerenderTrace({ ...payload, frames: [] });
    expect(screen.getAllByText("No Recorded Ticks").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Next Tick" })).toBeNull();
  });

  it("filters log metadata, reveals full messages and navigates to their frame", () => {
    renderTrace(payload);
    expect(screen.getByRole("button", { name: "All3" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Errors 1" }));
    expect(screen.getAllByTestId("trace-playback-log-line").map((line) => line.textContent)).toEqual(["502combatsecond error"]);
    fireEvent.click(screen.getByRole("button", { name: "Warnings 1" }));
    expect(screen.getAllByTestId("trace-playback-log-line").map((line) => line.textContent)).toEqual(["501combatfirst warning"]);
    fireEvent.click(screen.getByRole("button", { name: "All3" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Search Log" }), {
      target: { value: "warn" },
    });
    const log = screen.getByTestId("trace-playback-log");
    expect(log.textContent).toContain("first warning");
    expect(log.textContent).not.toContain("second error");
    fireEvent.click(within(log).getByRole("button"));
    expect(screen.getByTestId("trace-log-detail").textContent).toContain(
      "combat",
    );
    expect((screen.getByTestId("trace-playback-frame") as HTMLInputElement).value).toBe("501");
  });

  it("jumps between slow ticks and zooms around the chosen one", () => {
    const frames = Array.from({ length: 500 }, (_, i) => ({
      ...payload.frames[0]!,
      tickIndex: 1000 + i,
      scriptMs: i === 250 ? 50 : 1,
      logs: [],
      prints: [],
    }));
    renderTrace({ ...payload, frames });
    fireEvent.click(screen.getByRole("button", { name: "Previous Slow Tick" }));
    expect((screen.getByTestId("trace-playback-frame") as HTMLInputElement).value).toBe("1250");
    expect(screen.getByTestId("trace-frame-summary").textContent).toContain("50.50 of 7.33 ms");
    const range = () => screen.getByTestId("trace-playback-graph").dataset.range;
    expect(range()).toBe("0-499");
    fireEvent.click(screen.getByRole("button", { name: "Zoom In" }));
    expect(range()).toBe("125-374");
    fireEvent.click(screen.getByRole("button", { name: "Show All Ticks" }));
    expect(range()).toBe("0-499");
  });
});

describe("Trace timeline chart", () => {
  // 300 px over frames 0 and 1 (the axis runs from -0.5 to 1.5): frame 0 sits at x = 75, frame 1 at x = 225.
  // Without a laid out window the Ticks track is the top 56 px; the markers row lies below it.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 130));
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("selects a tapped tick, names a hovered one and the events a frame recorded", () => {
    renderTrace(payload);
    const chart = screen.getByRole("group", { name: "Script and Physics Tick Times" });
    act(() => {
      dispatchPointerEvent(chart, "pointerdown", { clientX: 75, clientY: 20 });
      dispatchPointerEvent(chart, "pointerup", { clientX: 75, clientY: 20 });
    });
    const tick = () => (screen.getByTestId("trace-playback-frame") as HTMLInputElement).value;
    expect(tick()).toBe("501");
    fireEvent.keyDown(chart, { key: "ArrowRight" });
    expect(tick()).toBe("502");
    act(() => dispatchPointerEvent(chart, "pointermove", { pointerType: "mouse", clientX: 225, clientY: 20 }));
    expect(screen.getByRole("tooltip").textContent).toBe("Ticks, Tick 502, 0.03 sScript 12 msPhysics 2 msTotal 14 msOver Budget");
    act(() => dispatchPointerEvent(chart, "pointermove", { pointerType: "mouse", clientX: 225, clientY: 60 }));
    expect(screen.getByRole("tooltip").textContent).toBe("1 Log, 1 InputTick 502, 0.03 s");
  });
});
