import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setGestureTiming } from "@haptic/editor-kit";
import { dispatchPointerEvent, type PointerInit } from "@haptic/editor-kit/test-support/pointer-events";
import { attachDoubleTapStop } from "./play-double-tap";

let root: HTMLElement;
let canvas: HTMLElement;
let stop: ReturnType<typeof vi.fn<() => void>>;
let detach: () => void;

beforeEach(() => {
  root = document.createElement("div");
  canvas = document.createElement("canvas");
  root.append(canvas);
  document.body.append(root);
  stop = vi.fn<() => void>();
  detach = attachDoubleTapStop(root, stop);
});
afterEach(() => {
  detach();
  root.remove();
  setGestureTiming({ holdMs: 500, doubleTapMs: 350 });
});

function press(at: number, { x = 100, y = 100, held = 40, movedTo = x, target = canvas, ...init }: { x?: number; y?: number; held?: number; movedTo?: number; target?: Element } & PointerInit = {}) {
  dispatchPointerEvent(target, "pointerdown", { ...init, clientX: x, clientY: y, timeStamp: at });
  if (movedTo !== x) dispatchPointerEvent(target, "pointermove", { ...init, clientX: movedTo, clientY: y, timeStamp: at + held / 2 });
  dispatchPointerEvent(target, "pointerup", { ...init, clientX: movedTo, clientY: y, timeStamp: at + held });
}

it("stops once when two taps of a finger follow each other at one place", () => {
  press(1000);
  expect(stop).not.toHaveBeenCalled();
  press(1200, { x: 110, y: 94 });
  expect(stop).toHaveBeenCalledTimes(1);
  // The pair is used up: a third tap starts anew.
  press(1400);
  expect(stop).toHaveBeenCalledTimes(1);
});

it("keeps to the Double-Tap Time of the settings", () => {
  press(1000);
  press(1500);
  expect(stop).not.toHaveBeenCalled();
  setGestureTiming({ holdMs: 500, doubleTapMs: 700 });
  press(3000);
  press(3600);
  expect(stop).toHaveBeenCalledTimes(1);
});

it.each([
  ["a mouse", () => { press(1000, { pointerType: "mouse" }); press(1150, { pointerType: "mouse" }); }],
  ["a pen", () => { press(1000, { pointerType: "pen" }); press(1150, { pointerType: "pen" }); }],
  ["two taps far apart", () => { press(1000, { x: 40 }); press(1150, { x: 300 }); }],
  ["a swipe and a tap", () => { press(1000, { movedTo: 160 }); press(1150); }],
  ["a tap and a swipe", () => { press(1000); press(1150, { movedTo: 160 }); }],
  ["a long hold and a tap", () => { press(1000, { held: 900 }); press(1950); }],
  ["taps while another finger holds the game", () => {
    dispatchPointerEvent(canvas, "pointerdown", { pointerId: 1, clientX: 20, clientY: 300, timeStamp: 900 });
    press(1000, { pointerId: 2, isPrimary: false });
    press(1150, { pointerId: 2, isPrimary: false });
  }],
  ["a tap that another finger joined", () => {
    press(1000);
    dispatchPointerEvent(canvas, "pointerdown", { pointerId: 1, clientX: 100, clientY: 100, timeStamp: 1150 });
    dispatchPointerEvent(canvas, "pointerdown", { pointerId: 2, isPrimary: false, clientX: 220, clientY: 100, timeStamp: 1160 });
    dispatchPointerEvent(canvas, "pointerup", { pointerId: 2, isPrimary: false, clientX: 220, clientY: 100, timeStamp: 1190 });
    dispatchPointerEvent(canvas, "pointerup", { pointerId: 1, clientX: 100, clientY: 100, timeStamp: 1200 });
  }],
  ["a press the system cancelled", () => {
    press(1000);
    dispatchPointerEvent(canvas, "pointerdown", { clientX: 100, clientY: 100, timeStamp: 1150 });
    dispatchPointerEvent(canvas, "pointercancel", { clientX: 100, clientY: 100, timeStamp: 1170 });
    dispatchPointerEvent(canvas, "pointerup", { clientX: 100, clientY: 100, timeStamp: 1190 });
  }],
])("plays on through %s", (_name, act) => {
  act();
  expect(stop).not.toHaveBeenCalled();
});

it("counts only taps on the game, not on a control or a panel over it", () => {
  const button = document.createElement("button");
  root.append(button);
  press(1000, { target: button });
  press(1150, { target: button });
  press(1300);
  expect(stop).not.toHaveBeenCalled();
  // Beside a letterboxed game, the Play screen itself.
  press(3000, { target: root });
  press(3150, { target: root });
  expect(stop).toHaveBeenCalledTimes(1);
});

it("ends with the session", () => {
  press(1000);
  detach();
  press(1150);
  expect(stop).not.toHaveBeenCalled();
});
