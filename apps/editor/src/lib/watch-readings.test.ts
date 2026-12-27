import { describe, expect, it } from "vitest";
import type { DebugObserveTarget } from "@haptic/bridge";
import { GraphDebugStore } from "../services/graph-debug-store";
import type { WatchEntry } from "../services/watch-store";
import { readWatch, watchReadingText } from "./watch-readings";

const HERO: DebugObserveTarget = { kind: "class", classId: "Hero" };
const pinWatch: WatchEntry = {
  kind: "pin", assetGuid: "assets/Hero.class.hasset", graphId: "event-graph", nodeId: "set", pinId: "value", direction: "in",
  label: { className: "Hero", graphName: "Event Graph", nodeTitle: "Set Health", pinName: "Value" },
};
const goldWatch: WatchEntry = { kind: "variable", assetGuid: "assets/Hero.class.hasset", name: "gold", label: { className: "Hero" } };

describe("readWatch", () => {
  it("says why a watch has no value until the followed object of its Class reports one", () => {
    const debug = new GraphDebugStore();
    expect(watchReadingText(readWatch(goldWatch, debug))).toBe("Not Debugged");
    debug.setTarget({ kind: "class", classId: "Villain" });
    expect(readWatch(goldWatch, debug)).toEqual({ kind: "notDebugged" });

    debug.setTarget(HERO);
    debug.receiveRoster({ target: HERO, reset: true, added: [], removed: [] });
    expect(watchReadingText(readWatch(goldWatch, debug))).toBe("No Object");

    debug.receiveRoster({ target: HERO, reset: false, added: [{ id: "h1", kind: "actor", label: "Hero" }], removed: [] });
    expect(watchReadingText(readWatch(pinWatch, debug))).toBe("No Value Yet");
    debug.receiveVariables({ target: HERO, instanceId: "h1", tickIndex: 1, values: [["gold", "12"]] });
    debug.receiveTrace({ target: HERO, instanceId: "h1", tickIndex: 1, graphs: [{
      assetGuid: "assets/Hero.class.hasset", graphId: "event-graph", nodes: ["set"], edges: [], values: [["set", "value", "in", "40"]],
    }] });
    expect(readWatch(goldWatch, debug)).toEqual({ kind: "value", text: "12" });
    expect(readWatch(pinWatch, debug)).toEqual({ kind: "value", text: "40" });
  });

  it("reads a Scene Script's watch while the script's own class is debugged", () => {
    const debug = new GraphDebugStore();
    const LEVEL: DebugObserveTarget = { kind: "class", classId: "Scene:level" };
    const wave: WatchEntry = { kind: "variable", assetGuid: "assets/Level.scene.hasset", name: "wave", label: { className: "Level" } };
    const classIdOf = (path: string) => path === "assets/Level.scene.hasset" ? "Scene:level" : path;
    debug.setTarget(LEVEL);
    debug.receiveRoster({ target: LEVEL, reset: true, added: [{ id: "s1", kind: "scene", label: "Level" }], removed: [] });
    debug.receiveVariables({ target: LEVEL, instanceId: "s1", tickIndex: 1, values: [["wave", "3"]] });
    expect(readWatch(wave, debug, classIdOf)).toEqual({ kind: "value", text: "3" });
    expect(readWatch(goldWatch, debug, classIdOf)).toEqual({ kind: "notDebugged" });
  });

  it("reads a parent Class's pins from the followed object while stepping has opened that Class", () => {
    const debug = new GraphDebugStore();
    const CHILD: DebugObserveTarget = { kind: "class", classId: "Child" };
    debug.setTarget(CHILD);
    debug.receiveRoster({ target: CHILD, reset: true, added: [{ id: "c1", kind: "actor", label: "Child" }], removed: [] });
    debug.receiveTrace({ target: CHILD, instanceId: "c1", tickIndex: 1,
      graphs: [{ assetGuid: "assets/Hero.class.hasset", graphId: "event-graph", nodes: ["set"], edges: [], values: [] }],
      steps: [[0, "set", null, [["set", "value", "in", "40"]]]] });
    debug.stepBack();
    expect(readWatch(pinWatch, debug)).toEqual({ kind: "notDebugged" });
    debug.setTarget(HERO, "assets/Hero.class.hasset");
    expect(readWatch(pinWatch, debug)).toEqual({ kind: "value", text: "40" });
    expect(readWatch(goldWatch, debug)).toEqual({ kind: "notDebugged" });
  });
});
