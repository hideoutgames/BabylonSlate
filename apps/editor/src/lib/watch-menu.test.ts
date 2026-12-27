import { describe, expect, it } from "vitest";
import type { SerializedPin } from "@haptic/graph-ui";
import { WatchStore, type PinWatch } from "../services/watch-store";
import { watchablePins, watchPinMenuItems, watchPinToggleItem } from "./watch-menu";

const pin = (id: string, direction: "in" | "out", kind = "data"): SerializedPin =>
  ({ id, name: id, kind: kind as SerializedPin["kind"], direction, type: { kind: kind === "exec" ? "exec" : "float" } });
const pins = [pin("execIn", "in", "exec"), pin("newHealth", "in"), pin("bonus", "in"), pin("result", "out")];

describe("watchablePins", () => {
  it("offers outputs and the wired inputs of a node that runs, and only outputs of a pure node", () => {
    const wired = (pinId: string) => pinId === "newHealth";
    expect(watchablePins({ __pins: pins }, wired)).toEqual([
      { id: "newHealth", direction: "in", name: "New Health" },
      { id: "result", direction: "out", name: "Result" },
    ]);
    expect(watchablePins({ __pins: pins, __pure: true }, wired)).toEqual([{ id: "result", direction: "out", name: "Result" }]);
    expect(watchablePins(undefined, wired)).toEqual([]);
  });
});

describe("watchPinMenuItems", () => {
  it("toggles a watch on each pin, inputs before outputs", () => {
    const store = new WatchStore();
    const watch = (entry: { id: string; direction: "in" | "out"; name: string }): PinWatch => ({
      kind: "pin", assetGuid: "Content/Hero.class", graphId: "event-graph", nodeId: "n", pinId: entry.id, direction: entry.direction,
      label: { className: "Hero", graphName: "Event Graph", nodeTitle: "Set", pinName: entry.name },
    });
    const offered = watchablePins({ __pins: pins }, (pinId) => pinId === "newHealth");
    const [menu] = watchPinMenuItems(store, offered, watch);
    expect(menu).toMatchObject({ type: "submenu", label: "Watch Pin" });
    const items = menu?.type === "submenu" ? menu.items : [];
    expect(items.map((item) => item.type === "separator" ? "|" : item.type === "checkbox" && `${item.label}:${item.checked}`))
      .toEqual(["New Health:false", "|", "Result:false"]);
    const first = items[0];
    if (first?.type === "checkbox") first.onCheckedChange(true);
    expect(store.list()).toEqual([watch(offered[0]!)]);
    expect(watchPinMenuItems(store, [], watch)).toEqual([]);
  });

  it("says which is the input and which the output when both have one name", () => {
    const pin = (id: string, direction: "in" | "out", name: string) => ({ id, direction, name });
    const watch = (entry: { id: string; direction: "in" | "out"; name: string }): PinWatch => ({
      kind: "pin", assetGuid: "a", graphId: "g", nodeId: "n", pinId: entry.id, direction: entry.direction,
      label: { className: "Hero", graphName: "Event Graph", nodeTitle: "Set", pinName: entry.name },
    });
    const [menu] = watchPinMenuItems(new WatchStore(), [pin("value", "in", "Count"), pin("out", "out", "Count"), pin("old", "out", "Old")], watch);
    expect(menu?.type === "submenu" ? menu.items.flatMap((item) => item.type === "checkbox" ? [item.label] : []) : [])
      .toEqual(["Count (Input)", "Count (Output)", "Old"]);
  });
});

describe("watchPinToggleItem", () => {
  const watch = (entry: { id: string; direction: "in" | "out"; name: string }): PinWatch => ({
    kind: "pin", assetGuid: "Content/Hero.class", graphId: "event-graph", nodeId: "n", pinId: entry.id, direction: entry.direction,
    label: { className: "Hero", graphName: "Event Graph", nodeTitle: "Set", pinName: entry.name },
  });
  const offered = watchablePins({ __pins: pins }, (pinId) => pinId === "newHealth");

  it("is one Watch Pin checkbox that adds and removes the pin's own watch", () => {
    const store = new WatchStore();
    const toggle = () => {
      const [item] = watchPinToggleItem(store, offered, "result", watch);
      if (item?.type !== "checkbox") throw new Error("Watch Pin is a checkbox");
      return item;
    };
    expect(toggle()).toMatchObject({ label: "Watch Pin", checked: false, testId: "graph-pin-watch" });
    toggle().onCheckedChange(true);
    expect(store.list()).toEqual([watch({ id: "result", direction: "out", name: "Result" })]);
    expect(toggle().checked).toBe(true);
    // The node menu's submenu reads the same store.
    const [menu] = watchPinMenuItems(store, offered, watch);
    const rows = menu?.type === "submenu" ? menu.items : [];
    expect(rows.map((row) => row.type === "checkbox" && `${row.label}:${row.checked}`)).toContain("Result:true");
    toggle().onCheckedChange(false);
    expect(store.list()).toEqual([]);
  });

  it("offers nothing for a pin that is not watchable", () => {
    const store = new WatchStore();
    for (const pinId of ["execIn", "bonus", "missing"]) expect(watchPinToggleItem(store, offered, pinId, watch)).toEqual([]);
  });
});
