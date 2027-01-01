import { describe, expect, it } from "vitest";
import type { OverlayPointerHit } from "@haptic/core";
import {
  applyOverlayPointer,
  createOverlayPointerState,
  releaseOverlayPointers,
  type OverlayPointerDispatch,
} from "./scene-layer-pointer";

const hit = (actorGuid: string): OverlayPointerHit => ({ layerId: "hud", actorGuid, hitTest: "block", hasButton: true });
const names = (events: readonly OverlayPointerDispatch[]) => events.map((event) => `${event.actorGuid}:${event.event}`);

describe("applyOverlayPointer", () => {
  it("emits enter/leave on move and click on press/release of the same actor", () => {
    const state = createOverlayPointerState();
    const button = {
      layerId: "hud",
      actorGuid: "ok",
      hitTest: "block" as const,
      hasButton: true,
    };

    expect(applyOverlayPointer(state, "move", [button])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onMouseEnter" },
    ]);
    expect(applyOverlayPointer(state, "down", [button])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onPressStart" },
    ]);
    expect(applyOverlayPointer(state, "up", [button])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onPressEnd" },
      { layerId: "hud", actorGuid: "ok", event: "onClick" },
    ]);
    expect(applyOverlayPointer(state, "move", [])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onMouseLeave" },
    ]);
  });

  it("keys hover per button so two buttons on one actor do not share enter/leave", () => {
    const state = createOverlayPointerState();
    const first = {
      layerId: "hud",
      actorGuid: "ok",
      hitTest: "block" as const,
      hasButton: true,
      componentId: "btn-1",
    };
    const second = {
      layerId: "hud",
      actorGuid: "ok",
      hitTest: "block" as const,
      hasButton: true,
      componentId: "btn-2",
    };
    expect(applyOverlayPointer(state, "move", [first])).toEqual([
      {
        layerId: "hud",
        actorGuid: "ok",
        event: "onMouseEnter",
        componentId: "btn-1",
      },
    ]);
    expect(applyOverlayPointer(state, "move", [second])).toEqual([
      {
        layerId: "hud",
        actorGuid: "ok",
        event: "onMouseLeave",
        componentId: "btn-1",
      },
      {
        layerId: "hud",
        actorGuid: "ok",
        event: "onMouseEnter",
        componentId: "btn-2",
      },
    ]);
  });

  it("does not click when release misses, and skips non-button hits", () => {
    const state = createOverlayPointerState();
    const button = {
      layerId: "hud",
      actorGuid: "ok",
      hitTest: "block" as const,
      hasButton: true,
    };
    const texture = {
      layerId: "hud",
      actorGuid: "tex",
      hitTest: "block" as const,
      hasButton: false,
    };

    expect(applyOverlayPointer(state, "down", [button, texture])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onMouseEnter" },
      { layerId: "hud", actorGuid: "ok", event: "onPressStart" },
    ]);
    expect(applyOverlayPointer(state, "up", [texture])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onPressEnd" },
    ]);
  });

  it("treats cancel over the pressed button as click, and cancel off-target as press end only", () => {
    const state = createOverlayPointerState();
    const button = {
      layerId: "hud",
      actorGuid: "ok",
      hitTest: "block" as const,
      hasButton: true,
    };

    expect(applyOverlayPointer(state, "down", [button])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onMouseEnter" },
      { layerId: "hud", actorGuid: "ok", event: "onPressStart" },
    ]);
    expect(applyOverlayPointer(state, "cancel", [button])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onPressEnd" },
      { layerId: "hud", actorGuid: "ok", event: "onClick" },
    ]);

    expect(applyOverlayPointer(state, "down", [button])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onPressStart" },
    ]);
    expect(applyOverlayPointer(state, "cancel", [])).toEqual([
      { layerId: "hud", actorGuid: "ok", event: "onPressEnd" },
    ]);
  });

  it("keeps each pointer's hover and press on two buttons apart", () => {
    // Finger 1 holds Jump; finger 2 taps Pause.
    const state = createOverlayPointerState();
    expect(names(applyOverlayPointer(state, "down", [hit("jump")], 1))).toEqual(["jump:onMouseEnter", "jump:onPressStart"]);
    expect(names(applyOverlayPointer(state, "down", [hit("pause")], 2))).toEqual(["pause:onMouseEnter", "pause:onPressStart"]);
    expect(names(applyOverlayPointer(state, "up", [hit("pause")], 2))).toEqual(["pause:onPressEnd", "pause:onClick"]);
    // Finger 1 slides off Jump: it leaves, still held, as one pointer does; Pause is untouched.
    expect(names(applyOverlayPointer(state, "move", [], 1))).toEqual(["jump:onMouseLeave"]);
    expect(names(applyOverlayPointer(state, "move", [hit("jump")], 1))).toEqual(["jump:onMouseEnter"]);
    expect(names(applyOverlayPointer(state, "up", [hit("jump")], 1))).toEqual(["jump:onPressEnd", "jump:onClick"]);
  });

  it("holds one button while any pointer presses it, starting on the first and ending and clicking once on the last", () => {
    const state = createOverlayPointerState();
    expect(names(applyOverlayPointer(state, "down", [hit("jump")], 1))).toEqual(["jump:onMouseEnter", "jump:onPressStart"]);
    expect(names(applyOverlayPointer(state, "down", [hit("jump")], 2))).toEqual([]);
    expect(names(applyOverlayPointer(state, "up", [hit("jump")], 1))).toEqual([]);
    expect(names(applyOverlayPointer(state, "move", [], 1))).toEqual([]);
    expect(names(applyOverlayPointer(state, "up", [hit("jump")], 2))).toEqual(["jump:onPressEnd", "jump:onClick"]);
    expect(names(applyOverlayPointer(state, "move", [], 2))).toEqual(["jump:onMouseLeave"]);
  });

  it("runs each event once for a button that one tap hits twice, by itself and by something in it that is off", () => {
    const state = createOverlayPointerState();
    const twice = [hit("menu"), { ...hit("menu"), hitTest: "passThrough" as const }];
    expect(names(applyOverlayPointer(state, "move", twice))).toEqual(["menu:onMouseEnter"]);
    expect(names(applyOverlayPointer(state, "down", twice))).toEqual(["menu:onPressStart"]);
    expect(names(applyOverlayPointer(state, "up", twice))).toEqual(["menu:onPressEnd", "menu:onClick"]);
    expect(names(applyOverlayPointer(state, "move", []))).toEqual(["menu:onMouseLeave"]);
  });

  it("gives no Click when the last pointer holding a button lifts off it, though an earlier one lifted over it", () => {
    const state = createOverlayPointerState();
    applyOverlayPointer(state, "down", [hit("jump")], 1);
    applyOverlayPointer(state, "down", [hit("jump")], 2);
    expect(names(applyOverlayPointer(state, "up", [hit("jump")], 1))).toEqual([]);
    expect(names(applyOverlayPointer(state, "up", [], 2))).toEqual(["jump:onPressEnd"]);
  });

  it("cancels only the cancelled pointer's press, and releases every pointer's hover and press once on reset", () => {
    const state = createOverlayPointerState();
    applyOverlayPointer(state, "move", [hit("menu")], 1);
    applyOverlayPointer(state, "down", [hit("jump")], 7);
    applyOverlayPointer(state, "down", [hit("fire")], 8);
    expect(names(applyOverlayPointer(state, "cancel", [], 8))).toEqual(["fire:onPressEnd"]);
    applyOverlayPointer(state, "down", [hit("menu")], 9);
    expect(names(releaseOverlayPointers(state))).toEqual(["jump:onPressEnd", "menu:onPressEnd", "jump:onMouseLeave", "fire:onMouseLeave", "menu:onMouseLeave"]);
    expect(names(releaseOverlayPointers(state))).toEqual([]);
  });
});
