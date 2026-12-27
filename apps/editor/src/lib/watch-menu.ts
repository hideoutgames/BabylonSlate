import { humanizePropertyLabel, type NestedMenuItem } from "@haptic/editor-kit";
import { hasSerializedPins, isRerouteNodeData } from "@haptic/graph-ui";
import type { PinWatch, WatchStore } from "../services/watch-store";

/** A pin the graph debugger records a value for. */
export type WatchablePin = { id: string; direction: "in" | "out"; name: string };

/**
 * The pins of a Class graph node whose value the followed object reports: every data output, and the
 * data inputs a node that runs reads through a wire. A pure node reports only its outputs, and an
 * unwired input only shows its literal on the node. A Reroute knot has none: it is compiled away, so
 * nothing reports a value for its pins.
 */
export function watchablePins(data: Record<string, unknown> | undefined, isWired: (pinId: string) => boolean): WatchablePin[] {
  if (!hasSerializedPins(data) || isRerouteNodeData(data)) return [];
  const pure = data.__pure === true;
  return data.__pins
    .filter((pin) => pin.kind === "data" && (pin.direction === "out" || (!pure && isWired(pin.id))))
    .map((pin) => ({ id: pin.id, direction: pin.direction, name: humanizePropertyLabel(pin.name) }));
}

/**
 * A node menu's **Watch Pin** submenu: each watchable pin, inputs first, checked while watched. Empty when the
 * node has none. An input and an output of one name say which is which.
 */
export function watchPinMenuItems(
  store: WatchStore,
  pins: readonly WatchablePin[],
  watch: (pin: WatchablePin) => PinWatch,
): NestedMenuItem[] {
  if (pins.length === 0) return [];
  const item = (pin: WatchablePin): NestedMenuItem => {
    const entry = watch(pin);
    const twin = pins.some((other) => other.direction !== pin.direction && other.name === pin.name);
    return {
      type: "checkbox",
      id: `watch-${pin.direction}-${pin.id}`,
      label: twin ? `${pin.name} (${pin.direction === "in" ? "Input" : "Output"})` : pin.name,
      checked: store.has(entry),
      onCheckedChange: (next) => (next ? store.add(entry) : store.remove(entry)),
    };
  };
  const inputs = pins.filter((pin) => pin.direction === "in").map(item);
  const outputs = pins.filter((pin) => pin.direction === "out").map(item);
  return [{
    type: "submenu",
    id: "watch-pin",
    label: "Watch Pin",
    items: inputs.length > 0 && outputs.length > 0
      ? [...inputs, { type: "separator", id: "watch-pin-outputs" }, ...outputs]
      : [...inputs, ...outputs],
  }];
}

/**
 * A pin menu's **Watch Pin** checkbox for one pin of the node, checked while watched; empty when the pin is not
 * among the node's `watchablePins`. It adds and removes the same entry as that pin's row in the node menu's
 * submenu, so the two stay in step through the store.
 */
export function watchPinToggleItem(
  store: WatchStore,
  pins: readonly WatchablePin[],
  pinId: string,
  watch: (pin: WatchablePin) => PinWatch,
): NestedMenuItem[] {
  const pin = pins.find((candidate) => candidate.id === pinId);
  if (!pin) return [];
  const entry = watch(pin);
  return [{
    type: "checkbox",
    id: "watch-pin-toggle",
    label: "Watch Pin",
    testId: "graph-pin-watch",
    checked: store.has(entry),
    onCheckedChange: (next) => (next ? store.add(entry) : store.remove(entry)),
  }];
}
