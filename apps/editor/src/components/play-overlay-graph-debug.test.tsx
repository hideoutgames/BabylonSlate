import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { useLayoutEffect } from "react";
import type { Engine } from "@babylonjs/core";
import type { CommandMessage, DebugObserveTarget } from "@haptic/bridge";
import { GraphDebugProvider, useGraphDebugStore } from "../context/graph-debug-context";
import type { GraphDebugStore } from "../services/graph-debug-store";
import { startPlaySession, type PlaySession } from "../services/play-session";
import { PlayOverlay } from "./play-overlay";
import { SimulationControlsProvider, useSimulationControls, type SimulationControls } from "../context/simulation-controls-context";

vi.mock("../services/play-session", () => ({ startPlaySession: vi.fn() }));
// Stable: a new callback each render would restart the session effect.
const play = vi.hoisted(() => ({}));
vi.mock("../context/play-context", () => ({
  usePlay: () => play,
}));
vi.mock("../context/app-settings-context", () => ({
  useAppSettings: () => ({ settings: {} }),
}));
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  createAppSettingsStore: () => ({ load: () => new Promise(() => {}) }),
}));
vi.mock("@haptic/render/lifecycle-pause", () => ({ attachLifecyclePause: () => () => {} }));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const setInterval = window.setInterval.bind(window);
  vi.spyOn(window, "setInterval").mockImplementation((handler, delay, ...args) =>
    (delay === 200 ? 0 : setInterval(handler, delay, ...args)) as unknown as ReturnType<typeof globalThis.setInterval>);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const DOOR = { kind: "class", classId: "Door" } as const;
const GUARD = { kind: "behaviourTree", assetGuid: "guard" } as const;
type Roster = Extract<CommandMessage, { type: "debugRoster" }>;
type Trace = Extract<CommandMessage, { type: "executionTrace" }>;
type BtState = Extract<CommandMessage, { type: "btState" }>;

let store: GraphDebugStore | null = null;
let controls: SimulationControls | null = null;
function Toolbar() {
  controls = useSimulationControls();
  return null;
}
/** Waits for the session's next tick; `settleTicks` completes them, as a runtime tick does. */
let tickWaiters: Array<(ticked: boolean) => void> = [];
const settleTicks = async () => { await act(async () => { for (const resolve of tickWaiters.splice(0)) resolve(true); }); };
/** The editor has a graph focused before the session starts. */
function Focused({ target }: { target: DebugObserveTarget }) {
  const current = useGraphDebugStore();
  store = current;
  useLayoutEffect(() => { current?.setTarget(target); }, [current, target]);
  return null;
}

async function openSession(mode: "simulate" | "play", target: DebugObserveTarget = DOOR) {
  const observeGraphDebug = vi.fn();
  vi.mocked(startPlaySession).mockReturnValue({
    handle: { resize() {}, setSize() {}, scheduler: { setResizing() {} } },
    executeConsoleCommand: () => Promise.resolve({ success: true, output: "" }),
    observeGraphDebug,
    afterNextTick: () => new Promise<boolean>((resolve) => { tickWaiters.push(resolve); }),
    setPauseReason: async (_reason: string, paused: boolean) => ({ success: true, paused, pauseReasons: paused ? ["user"] : [] }),
    requestPausedRedraw() {},
    stop: () => ({
      diagnostics: [], droppedDiagnostics: 0, textureCountBefore: 0,
      released: Promise.resolve({ textureCountAfter: 0, textureLeak: false, quarantined: false }),
      runtimeMode: "worker", viewReleased: Promise.resolve(true), lastTrace: Promise.resolve(null),
    }),
  } as unknown as PlaySession);
  tickWaiters = [];
  render(
    <SimulationControlsProvider>
      <GraphDebugProvider>
        <Focused target={target} />
        <PlayOverlay sharedEngine={{} as Engine} sessionTicket={{ mode } as never} onClose={() => {}} />
      </GraphDebugProvider>
      <Toolbar />
    </SimulationControlsProvider>,
  );
  await act(async () => {});
  const options = vi.mocked(startPlaySession).mock.calls.at(-1)![0] as unknown as {
    onSessionPaused?: (paused: boolean, cause?: { code: string; message: string; assetGuid?: string; nodeId?: string; instanceId?: string }) => void;
    onDebugRoster?: (roster: Roster) => void;
    onExecutionTrace?: (trace: Trace) => void;
    onBtState?: (state: BtState) => void;
  };
  return { observeGraphDebug, options };
}

const roster = (ids: string[], reset = true, removed: string[] = []): Roster => ({
  type: "debugRoster", target: DOOR, reset, removed,
  added: ids.map((id) => ({ id, kind: "actor", label: id })),
});

describe("Graph debugging in the Play overlay", () => {
  it("asks the runtime to watch the focused Class as the Simulation starts, then to follow the first instance listed", async () => {
    const { observeGraphDebug, options } = await openSession("simulate");
    expect(observeGraphDebug).toHaveBeenCalledExactlyOnceWith(DOOR, null);

    act(() => options.onDebugRoster!(roster(["d1", "d2"])));
    expect(observeGraphDebug).toHaveBeenLastCalledWith(DOOR, "d1");

    // The followed instance despawns: the next one is followed.
    act(() => options.onDebugRoster!(roster([], false, ["d1"])));
    expect(observeGraphDebug).toHaveBeenLastCalledWith(DOOR, "d2");
  });

  it("hands the followed instance's trace to the store", async () => {
    const { options } = await openSession("simulate");
    act(() => options.onDebugRoster!(roster(["d1"])));
    const seen: number[] = [];
    store!.subscribeTrace((trace) => seen.push(trace.tickIndex));
    const graphs = [{ assetGuid: "Door.class", graphId: "event-graph", nodes: ["a"], edges: [], values: [["a", "p", "in", "7"] as [string, string, "in", string]] }];
    act(() => options.onExecutionTrace!({ type: "executionTrace", target: DOOR, instanceId: "d1", tickIndex: 9, graphs }));
    expect(seen).toEqual([9]);
    expect(store!.value("Door.class", "event-graph", "a", "p", "in")).toBe("7");
  });

  it("hands a followed Behaviour Tree's state to the store", async () => {
    const { observeGraphDebug, options } = await openSession("simulate", GUARD);
    expect(observeGraphDebug).toHaveBeenCalledExactlyOnceWith(GUARD, null);
    act(() => options.onDebugRoster!({ ...roster(["bt-1"]), target: GUARD }));
    expect(observeGraphDebug).toHaveBeenLastCalledWith(GUARD, "bt-1");
    act(() => options.onBtState!({
      type: "btState", instanceId: "bt-1", slotId: 0, status: "running", btNodeId: "wait",
      lastResults: {}, blackboard: { hp: 3 }, stack: [{ nodeId: "root", childIndex: 0, opened: true }],
    }));
    expect(store!.status("guard", "root")).toBe("running");
    expect(store!.blackboard("guard")).toEqual({ hp: 3 });
  });

  it("stops asking, and forgets the target, once the Simulation closes", async () => {
    const { observeGraphDebug } = await openSession("simulate");
    cleanup();
    await act(async () => {});
    expect(observeGraphDebug).toHaveBeenCalledTimes(1);
    expect(store!.getSnapshot().target).toBeNull();
  });

  it("watches nothing while Play runs behind its view, and the focused graph while Play is stopped", async () => {
    const { observeGraphDebug, options } = await openSession("play");
    expect(observeGraphDebug).not.toHaveBeenCalled();

    await act(async () => options.onSessionPaused!(true, { code: "runtime.breakpoint", message: "Breakpoint", assetGuid: "Door.class", nodeId: "open" }));
    expect(observeGraphDebug).toHaveBeenCalledExactlyOnceWith(DOOR, null);
    act(() => options.onDebugRoster!(roster(["d1"])));
    expect(observeGraphDebug).toHaveBeenLastCalledWith(DOOR, "d1");

    // Back in the game, the runtime stops watching.
    await act(async () => options.onSessionPaused!(false));
    expect(observeGraphDebug).toHaveBeenLastCalledWith(null, null);
  });

  it("keeps a resumed Play stop's graphs held through its next tick, lit by the tick that stops again", async () => {
    const { options } = await openSession("play");
    const stopAt = (nodeId: string) => ({ code: "runtime.breakpoint", message: "Breakpoint", assetGuid: "Door.class", nodeId, instanceId: "d1" });
    const trace = (tickIndex: number, nodeId: string): Trace => ({
      type: "executionTrace", target: DOOR, instanceId: "d1", tickIndex,
      graphs: [{ assetGuid: "Door.class", graphId: "event-graph", nodes: [nodeId], edges: [], values: [[nodeId, "p", "out", `${tickIndex}`]] }],
      steps: [[0, nodeId, null, []]],
    });
    await act(async () => options.onSessionPaused!(true, stopAt("open")));
    act(() => options.onDebugRoster!(roster(["d1"])));
    act(() => options.onExecutionTrace!(trace(5, "open")));
    // Reviewing the stop's tick (which retakes the hold on its path), then Resume.
    expect(store!.stepBack()).toBe(true);
    expect(store!.stepPosition()).toMatchObject({ tickIndex: 5, nodeId: "open" });
    const held: boolean[] = [];
    store!.subscribeHold((value) => held.push(value));
    const lit: string[] = [];
    store!.subscribeTrace((run) => lit.push(`${run.tickIndex}:${run.graphs[0]!.nodes.join()}`));
    // A canvas that opens during the review lights the path under review.
    expect(lit.splice(0)).toEqual(["5:open"]);
    await act(async () => { controls!.togglePause(); });
    // Still held while the game runs its tick behind the editor; the review is over.
    expect(store!.stepPosition()).toBeNull();
    expect(held).toEqual([true]);

    // The tick stops again at another node: its trace, then its pause, then the tick completes.
    act(() => options.onExecutionTrace!(trace(6, "close")));
    await act(async () => options.onSessionPaused!(true, stopAt("close")));
    await settleTicks();
    expect(held).toEqual([true]);
    expect(lit).toEqual(["6:close"]);
    expect(store!.value("Door.class", "event-graph", "close", "p", "out")).toBe("6");
    expect(store!.stepPosition()).toBeNull();
    // Step Back reviews the new stop's tick first.
    expect(store!.stepBack()).toBe(true);
    expect(store!.stepPosition()).toMatchObject({ tickIndex: 6, nodeId: "close" });
    held.length = 0;

    // Resume from there into a tick that does not stop: the graphs are released as Play shows again.
    await act(async () => { controls!.togglePause(); });
    expect(held).toEqual([]);
    await settleTicks();
    expect(held).toEqual([false]);
    expect(controls).toBeNull();
  });
});
