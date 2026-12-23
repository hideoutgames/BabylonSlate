import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { BREAKPOINT_PAUSE_CODE, type SessionPauseCause } from "@haptic/bridge";
import { SimulationControlsProvider, usePublishSimulationControls, type SimulationControls } from "../context/simulation-controls-context";
import { SessionErrorNotice } from "./session-error-notice";

const openSessionSource = vi.hoisted(() => vi.fn(async () => ({ opened: true })));
vi.mock("../context/play-context", () => {
  const hero = { guid: "hero", path: "assets/Hero.class.hasset", name: "Hero", type: "Class" };
  const reportLocationSources = {
    findAsset: (ref: string) => (ref === hero.path ? hero : undefined),
    openContent: () => ({ nodes: [{ id: "print", type: "debug.printString", position: { x: 0, y: 0 }, data: {} }], edges: [] }),
    readContent: async () => null,
  };
  return { usePlay: () => ({ openSessionSource, reportLocationSources }) };
});

const controls = (stoppedAt: SessionPauseCause | null): SimulationControls => ({
  mode: "play", paused: true, pausePending: false, stepPending: false, inputMode: "game", inputPending: false,
  keepChanges: false, stoppedAt, togglePause: () => {}, step: () => {}, setInputMode: () => {},
});
function Session({ stoppedAt }: { stoppedAt: SessionPauseCause | null }) {
  usePublishSimulationControls(controls(stoppedAt));
  return <SessionErrorNotice />;
}
const app = (stoppedAt: SessionPauseCause | null) => <SimulationControlsProvider><Session stoppedAt={stoppedAt} /></SimulationControlsProvider>;

afterEach(() => { cleanup(); openSessionSource.mockClear(); });

it("says what error the session paused on and where, opens it again, and goes when it resumes", async () => {
  const error = {
    code: "runtime.uncaught", message: "Cannot read properties of null (reading 'boom')",
    assetGuid: "assets/Hero.class.hasset", graphId: "event-graph", nodeId: "print",
  };
  const { rerender } = render(app(error));
  const message = screen.getByRole("status");
  expect(message.textContent).toBe(error.message);
  await waitFor(() => expect(message.textContent).toBe(`${error.message}Hero › Print String`));
  fireEvent.click(screen.getByRole("button", { name: "Show Source" }));
  expect(openSessionSource).toHaveBeenCalledWith({ severity: "error", ...error });
  rerender(app(null));
  expect(screen.queryByTestId("session-error")).toBeNull();
});

it("offers no source for an error that names none, and leaves a breakpoint to the toolbar", async () => {
  const { rerender } = render(app({ code: "runtime.log", message: "Out of ammo" }));
  await act(async () => {});
  expect(screen.getByTestId("session-error").textContent).toBe("Out of ammo");
  expect(screen.queryByRole("button")).toBeNull();
  rerender(app({ code: BREAKPOINT_PAUSE_CODE, message: "Breakpoint", assetGuid: "assets/Hero.class.hasset", nodeId: "print" }));
  expect(screen.queryByTestId("session-error")).toBeNull();
});
