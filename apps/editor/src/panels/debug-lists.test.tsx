import { act, cleanup, render, screen } from "@testing-library/react";
import { ANIM_STATE_MACHINE_DEBUG_GRAPH_ID } from "@haptic/bridge";
import { afterEach, expect, it, vi } from "vitest";
import { BreakpointStoreProvider } from "../context/breakpoints-context";
import { WatchStoreContext } from "../context/watch-store-context";
import { BreakpointStore } from "../services/breakpoint-store";
import { WatchStore } from "../services/watch-store";
import { BreakpointsPanel } from "./breakpoints-panel";
import { WatchesPanel } from "./watches-panel";

/** The project's assets, whose headers change in place as in the registry; `change` tells its readers. */
const project = vi.hoisted(() => ({
  assets: [] as Array<{ path: string; header: { type: string; name: string; guid: string } }>,
  epoch: 0,
  listeners: new Set<() => void>(),
}));
const registry = vi.hoisted(() => ({
  getByPath: (path: string) => project.assets.find((asset) => asset.path === path),
  getByGuid: (guid: string) => project.assets.find((asset) => asset.header.guid === guid),
}));
vi.mock("../context/document-context", async () => {
  const { useSyncExternalStore } = await import("react");
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
    assetRegistry: registry,
    registryEpoch: useSyncExternalStore((listener) => { project.listeners.add(listener); return () => project.listeners.delete(listener); }, () => project.epoch),
  }));
});
vi.mock("../context/play-context", () => ({ usePlay: () => ({ openSessionSource: vi.fn() }) }));

afterEach(cleanup);

it("names a breakpoint's and a watch's Class as it is called now, and a gone one as it was called when it was set", () => {
  const change = (edit: () => void) => act(() => { edit(); project.epoch += 1; for (const listener of project.listeners) listener(); });
  const hero = "assets/Hero.class.hasset";
  project.assets = [
    { path: hero, header: { type: "Class", name: "Hero", guid: "hero" } },
    { path: "assets/Walk.animgraph.hasset", header: { type: "AnimationGraph", name: "Walk", guid: "walk" } },
  ];
  const breakpoints = new BreakpointStore(), watches = new WatchStore();
  breakpoints.toggle({ assetGuid: hero, graphId: "event-graph", nodeId: "print" }, { className: "Hero", graphName: "Event Graph", nodeTitle: "Print" });
  breakpoints.toggle({ assetGuid: "walk", graphId: ANIM_STATE_MACHINE_DEBUG_GRAPH_ID, nodeId: "idle" }, { className: "Walk", graphName: "State Machine", nodeTitle: "Idle" });
  watches.add({ kind: "variable", assetGuid: hero, name: "Health", label: { className: "Hero" } });
  watches.add({ kind: "pin", assetGuid: hero, graphId: "event-graph", nodeId: "print", pinId: "text", direction: "in", label: { className: "Hero", graphName: "Event Graph", nodeTitle: "Print", pinName: "Text" } });
  render(<BreakpointStoreProvider store={breakpoints}><WatchStoreContext.Provider value={watches}><BreakpointsPanel /><WatchesPanel /></WatchStoreContext.Provider></BreakpointStoreProvider>);
  /** Each row's text, and the tooltip that says the same in full. */
  const shown = () => [
    ...screen.getAllByTestId("breakpoint-row").map((row) => [row.textContent, row.querySelector("button[title]")!.getAttribute("title")]),
    ...screen.getAllByTestId("watch-row").map((row) => [row.textContent!.replace(screen.getAllByTestId("watch-value")[0]!.textContent!, ""), row.querySelector("span[title]")!.getAttribute("title")]),
  ];
  const named = (script: string, machine: string) => [
    [`Print${script} › Event Graph`, `${script} › Event Graph › Print`],
    [`Idle${machine} › State Machine`, `${machine} › State Machine › Idle`],
    [`Health${script} › Variable`, `${script} › Variable › Health`],
    [`Text${script} › Event Graph › Print`, `${script} › Event Graph › Print › Text`],
  ];
  expect(shown()).toEqual(named("Hero", "Walk"));
  change(() => { project.assets[0]!.header.name = "Knight"; project.assets[1]!.header.name = "Walk Cycle"; });
  expect(shown()).toEqual(named("Knight", "Walk Cycle"));
  change(() => { project.assets = []; });
  expect(shown()).toEqual(named("Hero", "Walk"));
});
