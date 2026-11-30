import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ViewportMode } from "@haptic/core";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { SceneEditingProvider, useSceneEditing } from "../context/scene-editing-context";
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
  afterEach(() => {
    cleanup();
    receiveActiveAppSettingsUpdate({ viewportDisableJoystickIn2D: true });
  });

  it("hides the stick in 2D and shows it in 3D while Disable Joystick In 2D Views is on", () => {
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

  it("shows no stick in 2D or 3D while the viewport's Joystick is off", () => {
    receiveActiveAppSettingsUpdate({ viewportDisableJoystickIn2D: false });
    renderOverlay("3d");
    act(() => controls.setJoystickEnabled(false));
    expect(stick()).toBeNull();
    act(() => controls.setViewportMode("2d"));
    expect(stick()).toBeNull();
  });

  it("ends a held drag when the viewport switches to 2D", () => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      const onFly = vi.fn();
      const onActiveChange = vi.fn();
      renderOverlay("3d", { onFly, onActiveChange });
      act(() => dispatchPointerEvent(stick()!, "pointerdown", { clientX: 0, clientY: -40 }));
      expect(onActiveChange).toHaveBeenLastCalledWith(true);
      act(() => vi.advanceTimersByTime(100));
      expect(onFly).toHaveBeenCalled();
      act(() => controls.setViewportMode("2d"));
      expect(stick()).toBeNull();
      expect(onActiveChange).toHaveBeenLastCalledWith(false);
      onFly.mockClear();
      act(() => vi.advanceTimersByTime(100));
      expect(onFly).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
