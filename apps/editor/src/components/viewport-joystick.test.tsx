import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ViewportMode } from "@haptic/core";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { receiveActiveAppSettingsUpdate, updateAppSettings } from "../context/app-settings-context";
import { SceneEditingProvider, useSceneEditing } from "../context/scene-editing-context";
import { patchEngineViewportPrefs } from "../lib/viewport-engine-prefs";
import { ViewportJoystickOverlay } from "./viewport-joystick";

let controls: ReturnType<typeof useSceneEditing>;
function Controls() {
  controls = useSceneEditing();
  return null;
}

function renderOverlay(mode: ViewportMode, props: Partial<Parameters<typeof ViewportJoystickOverlay>[0]> = {}) {
  return render(
    <SceneEditingProvider initialViewportMode={mode}>
      <Controls />
      <ViewportJoystickOverlay onFly={() => {}} {...props} />
    </SceneEditingProvider>,
  );
}

const stick = () => screen.queryByTestId("viewport-joystick");

describe("ViewportJoystickOverlay", () => {
  beforeAll(() => {
    // jsdom has no pointer capture.
    HTMLElement.prototype.setPointerCapture = () => {};
  });
  afterEach(async () => {
    cleanup();
    await updateAppSettings((settings) => {
      settings.viewportJoystickEnabled = true;
      settings.viewportDisableJoystickIn2D = true;
    });
  });

  it("hides the stick in 2D and shows it in 3D while Disable Joystick in 2D Views is on", () => {
    renderOverlay("2d");
    expect(stick()).toBeNull();
    act(() => controls.setViewportMode("3d"));
    expect(stick()).not.toBeNull();
    act(() => controls.setViewportMode("2d"));
    expect(stick()).toBeNull();
    act(() => controls.setViewportMode("3d"));
    expect(stick()).not.toBeNull();
  });

  it("shows the stick in 2D once the setting is off, applying the change live", () => {
    renderOverlay("2d");
    act(() => receiveActiveAppSettingsUpdate({ viewportDisableJoystickIn2D: false }));
    expect(stick()).not.toBeNull();
    act(() => receiveActiveAppSettingsUpdate({ viewportDisableJoystickIn2D: true }));
    expect(stick()).toBeNull();
  });

  it("follows the Joystick Engine Setting in every open viewport, in 2D and 3D", async () => {
    await updateAppSettings((settings) => {
      settings.viewportDisableJoystickIn2D = false;
    });
    render(<>
      <SceneEditingProvider initialViewportMode="3d"><ViewportJoystickOverlay onFly={() => {}} /></SceneEditingProvider>
      <SceneEditingProvider initialViewportMode="2d"><ViewportJoystickOverlay onFly={() => {}} /></SceneEditingProvider>
    </>);
    expect(screen.queryAllByTestId("viewport-joystick")).toHaveLength(2);
    // The toolbar's Viewport Settings > Joystick writes the setting this way.
    await act(() => patchEngineViewportPrefs({ viewportJoystickEnabled: false }));
    expect(screen.queryAllByTestId("viewport-joystick")).toHaveLength(0);
    await act(() => patchEngineViewportPrefs({ viewportJoystickEnabled: true }));
    expect(screen.queryAllByTestId("viewport-joystick")).toHaveLength(2);
  });

  it.each([
    ["the viewport switches to 2D", () => controls.setViewportMode("2d")],
    ["the Joystick is turned off", () => receiveActiveAppSettingsUpdate({ viewportJoystickEnabled: false })],
  ])("ends a held drag when %s", (_case, hide) => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      const onFly = vi.fn();
      const onActiveChange = vi.fn();
      renderOverlay("3d", { onFly, onActiveChange });
      act(() => dispatchPointerEvent(stick()!, "pointerdown", { clientX: 0, clientY: -40 }));
      expect(onActiveChange).toHaveBeenLastCalledWith(true);
      act(() => vi.advanceTimersByTime(100));
      expect(onFly).toHaveBeenCalled();
      act(hide);
      expect(stick()).toBeNull();
      expect(onActiveChange).toHaveBeenLastCalledWith(false);
      onFly.mockClear();
      act(() => vi.advanceTimersByTime(100));
      expect(onFly).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("steps in the frames of the viewport it flies, asks the page for none, and stops at once when let go", () => {
    const page = vi.fn(() => 1);
    vi.stubGlobal("requestAnimationFrame", page);
    try {
      let queued: FrameRequestCallback | null = null;
      const frames = { request: (callback: FrameRequestCallback) => { queued = callback; return 7; }, cancel: vi.fn(() => { queued = null; }) };
      vi.spyOn(performance, "now").mockReturnValue(5000);
      const run = (time: number) => { const callback = queued!; queued = null; callback(time); };
      let forward = 0;
      renderOverlay("3d", { speed: 800, onFly: (step) => { forward += step; }, frames: () => frames });
      page.mockClear();
      act(() => dispatchPointerEvent(stick()!, "pointerdown", { clientX: 0, clientY: -200 }));
      // A frame whose refresh began before the press flies nothing; the first after it, the 20 ms since the press.
      run(4995);
      expect(forward).toBe(0);
      run(5020);
      expect(forward).toBeCloseTo(16, 6);
      for (const time of [5053, 5087, 5120]) run(time);
      expect(forward).toBeCloseTo(96, 6);
      act(() => dispatchPointerEvent(stick()!, "pointerup", { clientX: 0, clientY: -200 }));
      expect(queued).toBeNull();
      expect(frames.cancel).toHaveBeenLastCalledWith(7);
      expect(page).not.toHaveBeenCalled();
    } finally {
      cleanup();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it("flies from its first frame on when the frames are timed on another clock than the press", () => {
    try {
      let queued: FrameRequestCallback | null = null;
      const frames = { request: (callback: FrameRequestCallback) => { queued = callback; return 7; }, cancel: vi.fn(() => { queued = null; }) };
      // The press is timed by `performance.now()`, far ahead of the times these frames carry.
      vi.spyOn(performance, "now").mockReturnValue(5000);
      const run = (time: number) => { const callback = queued!; queued = null; callback(time); };
      let forward = 0;
      renderOverlay("3d", { speed: 800, onFly: (step) => { forward += step; }, frames: () => frames });
      act(() => dispatchPointerEvent(stick()!, "pointerdown", { clientX: 0, clientY: -200 }));
      // The first frame cannot say how long ago the press was, so it flies nothing; each later one flies its own interval.
      run(40);
      expect(forward).toBe(0);
      run(60);
      expect(forward).toBeCloseTo(16, 6);
      run(85);
      expect(forward).toBeCloseTo(36, 6);
    } finally {
      cleanup();
      vi.restoreAllMocks();
    }
  });

  describe("owns one pointer until it ends", () => {
    const knob = () => (stick()!.firstElementChild as HTMLElement).style.transform;
    const press = (init = {}) => act(() => dispatchPointerEvent(stick()!, "pointerdown", { clientX: 0, clientY: -40, ...init }));
    const pointer = (type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", init = {}) =>
      act(() => dispatchPointerEvent(document.body, type, init));
    const hold = () => {
      const onFly = vi.fn(), onActiveChange = vi.fn();
      renderOverlay("3d", { onFly, onActiveChange });
      const centre = knob();
      press();
      expect(knob()).not.toBe(centre);
      onActiveChange.mockClear();
      return { onFly, onActiveChange, centre };
    };
    beforeEach(() => { vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] }); });
    afterEach(() => { vi.useRealTimers(); });

    it.each<[string, () => void]>([
      ["it lifts anywhere on the page", () => pointer("pointerup")],
      ["it is cancelled", () => pointer("pointercancel")],
      ["another element takes its capture", () => {
        act(() => { stick()!.dispatchEvent(Object.assign(new Event("lostpointercapture", { bubbles: true }), { pointerId: 1 })); });
      }],
      ["it moves with nothing pressed", () => pointer("pointermove", { buttons: 0 })],
      ["a new first finger lands elsewhere", () => pointer("pointerdown", { pointerId: 2, isPrimary: true })],
      ["the last finger leaves the page", () => {
        act(() => { document.body.dispatchEvent(Object.assign(new Event("touchend", { bubbles: true }), { touches: [] })); });
      }],
      ["the window loses focus", () => { act(() => { window.dispatchEvent(new Event("blur")); }); }],
      ["the page is hidden", () => {
        const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
        act(() => { document.dispatchEvent(new Event("visibilitychange")); });
        hidden.mockRestore();
      }],
    ])("springs back and stops flying when %s", (_case, end) => {
      const { onFly, onActiveChange, centre } = hold();
      end();
      expect(knob()).toBe(centre);
      expect(onActiveChange.mock.calls).toEqual([[false]]);
      onFly.mockClear();
      act(() => vi.advanceTimersByTime(100));
      expect(onFly).not.toHaveBeenCalled();
      press({ pointerId: 3 });
      expect(knob()).not.toBe(centre);
    });

    it("ignores a second finger, a mouse and a pen while a finger holds it", () => {
      const { onActiveChange, centre } = hold();
      const held = knob();
      press({ pointerId: 2, isPrimary: false, clientY: 40 });
      press({ pointerId: 3, pointerType: "mouse", clientY: 40 });
      press({ pointerId: 4, pointerType: "pen", clientY: 40 });
      pointer("pointerup", { pointerId: 2, isPrimary: false });
      pointer("pointerup", { pointerId: 3, pointerType: "mouse" });
      expect(knob()).toBe(held);
      expect(onActiveChange).not.toHaveBeenCalled();
      pointer("pointerup");
      expect(knob()).toBe(centre);
    });

    it("is not taken by a pointer that is already up", () => {
      const onActiveChange = vi.fn();
      renderOverlay("3d", { onActiveChange });
      const centre = knob();
      const capture = vi.spyOn(HTMLElement.prototype, "setPointerCapture").mockImplementation(() => { throw new DOMException("No such pointer", "NotFoundError"); });
      press();
      capture.mockRestore();
      expect(knob()).toBe(centre);
      expect(onActiveChange).not.toHaveBeenCalled();
      press();
      expect(knob()).not.toBe(centre);
    });
  });

  // A full push flies one second's distance in each second of holding it, however few frames the device draws.
  it.each([
    ["60 fps", Array<number>(120).fill(1000 / 60), 1600],
    ["10 fps", Array<number>(20).fill(100), 1600],
    ["5 fps", Array<number>(10).fill(200), 1600],
    ["one 10 s stall", [10_000], 200],
  ])("flies at Camera Speed in real time at %s", (_case, frameGaps, distance) => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => { frames.length = 0; });
    try {
      let forward = 0;
      vi.spyOn(performance, "now").mockReturnValue(5000);
      renderOverlay("3d", { speed: 800, onFly: (step) => { forward += step; } });
      act(() => dispatchPointerEvent(stick()!, "pointerdown", { clientX: 0, clientY: -200 }));
      let now = 5000;
      frames.shift()!(now);
      for (const gap of frameGaps) frames.shift()!(now += gap);
      expect(forward).toBeCloseTo(distance, 3);
    } finally {
      cleanup();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
