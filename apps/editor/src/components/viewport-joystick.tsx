import { useCallback, useEffect, useRef, useState } from "react";
import { watchPointerRelease } from "@haptic/core/pointer-release";
import { DEFAULT_FLY_SPEED, flyStepSeconds, type ViewFrameSource } from "@haptic/render";
import { cn } from "@haptic/ui/lib/utils";
import { useDisableJoystickIn2D, useViewportJoystickEnabled } from "../context/app-settings-context";
import { useSceneEditing } from "../context/scene-editing-context";
import {
  joystickValueFromPointer,
  VIEWPORT_JOYSTICK_RADIUS,
  type JoystickValue,
} from "./viewport-joystick-math";

export interface ViewportJoystickProps {
  /** Called every frame of `frames` while the stick is held, already dt-scaled. */
  onFly: (forward: number, right: number) => void;
  /** True while a pointer is down on the stick (for a render lease). */
  onActiveChange?: (active: boolean) => void;
  speed?: number;
  /** The frames a hold steps in, read as it begins: an editor view's own (`EditorTools.frames`), else the page's animation frames. */
  frames?: () => ViewFrameSource | null | undefined;
}

const PAGE_FRAMES: ViewFrameSource = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
};

/**
 * The editor camera stick in its viewport corner, while the Joystick Engine
 * Setting is on and, with **Disable Joystick in 2D Views**, the viewport
 * shows 3D (Scene Layer viewports are always 2D). Hiding it unmounts the
 * stick, which ends a held drag: the fly loop stops and `onActiveChange(false)`
 * releases the render lease.
 */
export function ViewportJoystickOverlay(props: ViewportJoystickProps) {
  const { viewportMode } = useSceneEditing();
  const joystickEnabled = useViewportJoystickEnabled();
  const disableIn2D = useDisableJoystickIn2D();
  if (!joystickEnabled || (disableIn2D && viewportMode === "2d")) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-start p-4">
      <div className="pointer-events-auto">
        <ViewportJoystick {...props} />
      </div>
    </div>
  );
}

/**
 * On-screen editor camera stick. It only flies the viewport camera and never
 * writes to the Play input ring.
 */
export function ViewportJoystick({
  onFly,
  onActiveChange,
  speed = DEFAULT_FLY_SPEED,
  frames,
}: ViewportJoystickProps) {
  const baseRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef<JoystickValue>({ x: 0, y: 0 });
  const onFlyRef = useRef(onFly);
  onFlyRef.current = onFly;
  const onActiveChangeRef = useRef(onActiveChange);
  onActiveChangeRef.current = onActiveChange;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const heldFramesRef = useRef(PAGE_FRAMES);
  const frameRef = useRef(0);
  /** The press, then each frame: the time the camera has flown up to. */
  const lastTimeRef = useRef(0);
  /** The pointer that owns the stick until it is released, lost or taken; every other one is ignored meanwhile. */
  const ownerRef = useRef<{ pointerId: number; stopWatching: () => void } | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });

  const stopLoop = useCallback(() => {
    if (frameRef.current !== 0) {
      heldFramesRef.current.cancel(frameRef.current);
      frameRef.current = 0;
    }
  }, []);

  const tick = useCallback((time: number) => {
    frameRef.current = 0;
    const dt = flyStepSeconds(lastTimeRef.current, time);
    // A frame's time may lie before a press handled later in its refresh: the next one still counts from the press.
    lastTimeRef.current = Math.max(lastTimeRef.current, time);
    const { x, y } = valueRef.current;
    if (x !== 0 || y !== 0) {
      onFlyRef.current(y * speedRef.current * dt, x * speedRef.current * dt);
    }
    frameRef.current = heldFramesRef.current.request(tick);
  }, []);

  const release = useCallback(() => {
    ownerRef.current?.stopWatching();
    ownerRef.current = null;
    valueRef.current = { x: 0, y: 0 };
    setKnob({ x: 0, y: 0 });
    stopLoop();
    onActiveChangeRef.current?.(false);
  }, [stopLoop]);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const base = baseRef.current;
    if (!base || ownerRef.current) return;
    // A pointer that cannot be captured is already up.
    try { base.setPointerCapture(event.pointerId); } catch { return; }
    ownerRef.current = { pointerId: event.pointerId, stopWatching: watchPointerRelease(event, release) };
    const rect = base.getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = rect.top + rect.height / 2;
    const value = joystickValueFromPointer(
      originX,
      originY,
      event.clientX,
      event.clientY,
      VIEWPORT_JOYSTICK_RADIUS,
    );
    valueRef.current = value;
    setKnob({ x: value.x, y: value.y });
    onActiveChangeRef.current?.(true);
    stopLoop();
    heldFramesRef.current = framesRef.current?.() ?? PAGE_FRAMES;
    // Seeded at the press, so the first frame already flies.
    lastTimeRef.current = performance.now();
    frameRef.current = heldFramesRef.current.request(tick);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (ownerRef.current?.pointerId !== event.pointerId) return;
    const base = baseRef.current;
    if (!base) return;
    const rect = base.getBoundingClientRect();
    const value = joystickValueFromPointer(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
      event.clientX,
      event.clientY,
      VIEWPORT_JOYSTICK_RADIUS,
    );
    valueRef.current = value;
    setKnob({ x: value.x, y: value.y });
  };

  useEffect(() => () => release(), [release]);

  const knobOffsetX = knob.x * VIEWPORT_JOYSTICK_RADIUS;
  const knobOffsetY = -knob.y * VIEWPORT_JOYSTICK_RADIUS;

  return (
    <div
      ref={baseRef}
      className={cn(
        "viewport-joystick relative size-24 touch-none rounded-full",
      )}
      data-testid="viewport-joystick"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
    >
      <div
        className="viewport-joystick-knob pointer-events-none absolute size-10 rounded-full"
        style={{
          left: "50%",
          top: "50%",
          transform: `translate(calc(-50% + ${knobOffsetX}px), calc(-50% + ${knobOffsetY}px))`,
        }}
      />
    </div>
  );
}
