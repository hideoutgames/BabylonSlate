import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditorCamera } from "./editor-camera";
import { worldPositionFromCanvas } from "./editor-place";
import { RenderScheduler } from "./render-scheduler";
import { attachViewportGestures } from "./viewport-gestures";

type Listener = (event: Event) => void;

/**
 * The babylon Vitest project runs under Node, so gestures are exercised against
 * a canvas stub rather than jsdom; only the listener surface is used.
 */
class FakeCanvas {
  readonly listeners = new Map<string, Set<Listener>>();
  capturedPointers: number[] = [];

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  setPointerCapture(pointerId: number): void {
    this.capturedPointers.push(pointerId);
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 800, height: 600 };
  }

  emit(type: string, event: Record<string, unknown>): void {
    const payload = { preventDefault: () => {}, timeStamp: performance.now(), ...event } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(payload);
    }
  }

  listenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }
}

function pointer(
  pointerId: number,
  x: number,
  y: number,
  extras: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {},
) {
  return { pointerId, clientX: x, clientY: y, ...extras };
}

describe("attachViewportGestures", () => {
  let engine: NullEngine;
  let scene: Scene;
  let canvas: FakeCanvas;
  let scheduler: RenderScheduler;

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    canvas = new FakeCanvas();
    scheduler = new RenderScheduler();
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  function attach(
    mode: "2d" | "3d",
    options: Parameters<typeof attachViewportGestures>[2] = {},
    orthoHalfHeight?: number,
  ) {
    const controller = createEditorCamera(scene, { mode, scheduler, orthoHalfHeight });
    const handle = attachViewportGestures(
      canvas as unknown as HTMLCanvasElement,
      controller,
      { scheduler, ...options },
    );
    return { controller, handle };
  }

  it("reports a stationary single-finger tap in canvas coordinates", () => {
    const taps: Array<[number, number]> = [];
    attach("3d", { onTap: (x, y) => taps.push([x, y]) });

    canvas.emit("pointerdown", pointer(1, 120, 90));
    canvas.emit("pointermove", pointer(1, 122, 92));
    canvas.emit("pointerup", pointer(1, 122, 92));

    expect(taps).toEqual([[122, 92]]);
    expect(canvas.capturedPointers).toEqual([1]);
  });

  it("tells of a press that may become a tap: not of one the gizmo takes, nor of a second finger", () => {
    const pressed: Array<[number, number]> = [];
    let blocked = false;
    attach("3d", { onPress: (x, y) => pressed.push([x, y]), blockLook: () => blocked });
    canvas.emit("pointerdown", pointer(1, 120, 90));
    expect(pressed).toEqual([[120, 90]]);
    canvas.emit("pointerdown", pointer(2, 300, 90));
    canvas.emit("pointerup", pointer(2, 300, 90));
    canvas.emit("pointerup", pointer(1, 120, 90));
    blocked = true;
    canvas.emit("pointerdown", pointer(1, 200, 90));
    expect(pressed).toHaveLength(1);
  });

  // A double-tap is timed by when the person released, not by when a busy page got round to the release.
  it("reports a tap at its release event's time", () => {
    const taps: Array<number | undefined> = [];
    attach("3d", { onTap: (_x, _y, options) => taps.push(options?.at) });
    canvas.emit("pointerdown", { ...pointer(1, 120, 90), timeStamp: 4200 });
    canvas.emit("pointerup", { ...pointer(1, 120, 90), timeStamp: 4321 });
    expect(taps).toEqual([4321]);
  });

  it("marks a Ctrl Meta or Shift tap as additive", () => {
    const taps: Array<{ x: number; y: number; additive: boolean }> = [];
    attach("3d", {
      onTap: (x, y, options) =>
        taps.push({ x, y, additive: options?.additive === true }),
    });

    canvas.emit("pointerdown", pointer(1, 40, 50, { ctrlKey: true }));
    canvas.emit("pointerup", pointer(1, 40, 50, { ctrlKey: true }));

    expect(taps).toEqual([{ x: 40, y: 50, additive: true }]);
  });

  it("pans on a moved single finger in 2D and does not marquee", () => {
    const taps: Array<[number, number]> = [];
    const marquees: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }> = [];
    const { controller } = attach("2d", {
      onTap: (x, y) => taps.push([x, y]),
      onMarquee: (rect) => marquees.push(rect),
    });
    const targetBefore = controller.camera.target.clone();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(taps).toHaveLength(0);
    expect(marquees).toHaveLength(0);
    expect(controller.camera.target.equals(targetBefore)).toBe(false);
  });

  it("pans 2D one-finger drags 1:1 with the orthographic frustum", () => {
    const { controller } = attach("2d");
    // FakeCanvas is 800×600; default 2D frustum is 1200×1200 (half-height 600, aspect 1).
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(controller.camera.target.x).toBeCloseTo(40 * (1200 / 800), 5);
    expect(controller.camera.target.y).toBeCloseTo(40 * (1200 / 600), 5);
  });

  it("pans a larger world delta in 2D when the frustum is zoomed out", () => {
    const { controller } = attach("2d", {}, 16);

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(controller.camera.target.x).toBeCloseTo(40 * (32 / 800), 5);
    expect(controller.camera.target.y).toBeCloseTo(40 * (32 / 600), 5);
  });

  it("marquees in 2D after a 250ms hold then move", () => {
    vi.useFakeTimers();
    const marquees: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }> = [];
    const { controller } = attach("2d", {
      onMarquee: (rect) => marquees.push(rect),
    });
    const targetBefore = controller.camera.target.clone();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    vi.advanceTimersByTime(250);
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(marquees).toEqual([{ x: 60, y: 100, width: 40, height: 40 }]);
    expect(controller.camera.target.equals(targetBefore)).toBe(true);
    vi.useRealTimers();
  });

  it("tells a 2D drag from a hold by when the finger moved, not when a busy page handled it", () => {
    const marquees: unknown[] = [];
    const { controller } = attach("2d", { onMarquee: (rect) => marquees.push(rect) });
    const drag = (movedAfter: number, move = {}) => {
      const before = controller.camera.target.clone();
      canvas.emit("pointerdown", { ...pointer(1, 100, 100), timeStamp: 1000 });
      canvas.emit("pointermove", { ...pointer(1, 60, 140), timeStamp: 1000 + movedAfter, ...move });
      canvas.emit("pointerup", { ...pointer(1, 60, 140), timeStamp: 1010 + movedAfter });
      return !controller.camera.target.equals(before);
    };
    expect([drag(16), marquees.length]).toEqual([true, 0]);
    expect([drag(250), marquees.length]).toEqual([false, 1]);
    // Merged into one late event: the first of them says when the finger moved.
    const merged = [{ ...pointer(1, 98, 102), timeStamp: 1010 }, { ...pointer(1, 80, 120), timeStamp: 1020 }];
    expect([drag(400, { getCoalescedEvents: () => merged }), marquees.length]).toEqual([true, 1]);
  });

  it("does not arm a 2D hold marquee for the finger left after a pinch", () => {
    vi.useFakeTimers();
    const marquees: unknown[] = [];
    const rects: unknown[] = [];
    attach("2d", {
      onMarquee: (rect) => marquees.push(rect),
      onMarqueeMove: (rect) => { if (rect) rects.push(rect); },
    });

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    // The hold would arm while both fingers rest during the pinch.
    vi.advanceTimersByTime(250);
    canvas.emit("pointerup", pointer(2, 200, 100));
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(rects).toHaveLength(0);
    expect(marquees).toHaveLength(0);
    vi.useRealTimers();
  });

  it("does not pan in 2D when blockLook reports a gizmo hit", () => {
    const { controller } = attach("2d", { blockLook: () => true });
    const targetBefore = controller.camera.target.clone();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(controller.camera.target.equals(targetBefore)).toBe(true);
  });

  it("does not marquee in 3D, where a single-finger drag looks instead", () => {
    const marquees: unknown[] = [];
    attach("3d", { onMarquee: (rect) => marquees.push(rect) });

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 200, 200));
    canvas.emit("pointerup", pointer(1, 200, 200));

    expect(marquees).toHaveLength(0);
  });

  it("looks in place on a one-finger drag in 3D and holds a continuous lease", () => {
    const { controller } = attach("3d");
    controller.camera.getViewMatrix();
    const positionBefore = controller.camera.position.clone();
    const alphaBefore = controller.camera.alpha;

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 100));
    expect(scheduler.shouldRender()).toBe(true);

    controller.camera.getViewMatrix();
    expect(controller.camera.alpha).not.toBeCloseTo(alphaBefore, 6);
    expect(controller.camera.position.x).toBeCloseTo(positionBefore.x, 4);
    expect(controller.camera.position.y).toBeCloseTo(positionBefore.y, 4);
    expect(controller.camera.position.z).toBeCloseTo(positionBefore.z, 4);

    canvas.emit("pointerup", pointer(1, 160, 100));
    scheduler.noteRendered();
    expect(scheduler.shouldRender()).toBe(false);
  });

  it("orbits around the target on a one-finger drag when pivotAroundCenter is on", () => {
    const { controller } = attach("3d");
    controller.setPivotAroundCenter(true);
    controller.camera.getViewMatrix();
    const positionBefore = controller.camera.position.clone();
    const targetBefore = controller.camera.target.clone();
    const alphaBefore = controller.camera.alpha;

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 100));
    canvas.emit("pointerup", pointer(1, 160, 100));
    controller.camera.getViewMatrix();

    expect(controller.camera.alpha).not.toBeCloseTo(alphaBefore, 6);
    expect(controller.camera.target.x).toBeCloseTo(targetBefore.x, 4);
    expect(controller.camera.target.y).toBeCloseTo(targetBefore.y, 4);
    expect(controller.camera.target.z).toBeCloseTo(targetBefore.z, 4);
    expect(controller.camera.position.x).not.toBeCloseTo(positionBefore.x, 4);
  });

  it("does not look when blockLook reports the pointer is on a gizmo", () => {
    const { controller } = attach("3d", { blockLook: () => true });
    const alphaBefore = controller.camera.alpha;

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 100));
    canvas.emit("pointerup", pointer(1, 160, 100));

    expect(controller.camera.alpha).toBeCloseTo(alphaBefore, 6);
  });

  it("does not pick on a stationary tap that started on a gizmo", () => {
    const taps: Array<[number, number]> = [];
    attach("3d", {
      blockLook: () => true,
      onTap: (x, y) => taps.push([x, y]),
    });

    canvas.emit("pointerdown", pointer(1, 120, 90));
    canvas.emit("pointerup", pointer(1, 120, 90));

    expect(taps).toHaveLength(0);
  });

  it("does not pick after a gizmo drag even when the pointer moved", () => {
    const taps: Array<[number, number]> = [];
    attach("3d", {
      blockLook: () => true,
      onTap: (x, y) => taps.push([x, y]),
    });

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 100));
    canvas.emit("pointerup", pointer(1, 160, 100));

    expect(taps).toHaveLength(0);
  });

  it("does not orbit or pan on a two-finger drag without a pinch", () => {
    const { controller } = attach("3d");
    const alphaBefore = controller.camera.alpha;
    const targetBefore = controller.camera.target.clone();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    expect(scheduler.shouldRender()).toBe(true);

    canvas.emit("pointermove", pointer(1, 140, 100));
    canvas.emit("pointermove", pointer(2, 240, 100));

    expect(controller.camera.alpha).toBeCloseTo(alphaBefore, 6);
    expect(controller.camera.target.equals(targetBefore)).toBe(true);

    canvas.emit("pointerup", pointer(1, 140, 100));
    canvas.emit("pointerup", pointer(2, 240, 100));
    scheduler.noteRendered();
    expect(scheduler.shouldRender()).toBe(false);
  });

  it("does not pan on a two-finger drag in 2D without a pinch", () => {
    const { controller } = attach("2d");
    const alphaBefore = controller.camera.alpha;
    const targetBefore = controller.camera.target.clone();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointermove", pointer(1, 140, 100));
    canvas.emit("pointermove", pointer(2, 240, 100));

    expect(controller.camera.alpha).toBeCloseTo(alphaBefore, 6);
    expect(controller.camera.target.equals(targetBefore)).toBe(true);
  });

  function emitThreeFingerStroke(dx: number, dy: number) {
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointerdown", pointer(3, 150, 180));
    canvas.emit("pointermove", pointer(1, 100 + dx, 100 + dy));
    canvas.emit("pointermove", pointer(2, 200 + dx, 100 + dy));
    canvas.emit("pointermove", pointer(3, 150 + dx, 180 + dy));
  }

  function expectThreeFingerFly(
    controller: ReturnType<typeof createEditorCamera>,
    dx: number,
    dy: number,
  ) {
    controller.camera.getViewMatrix();
    const targetBefore = controller.camera.target.clone();
    const positionBefore = controller.camera.position.clone();
    const look = controller.camera.getDirection(Vector3.Forward()).clone();
    const right = controller.camera.getDirection(Vector3.Right()).clone();
    const up = controller.camera.getDirection(Vector3.Up()).clone();
    // A centimetre (one unit) per pixel, as the free camera in Play.
    const panScale = 1;
    const flyExpected = targetBefore
      .add(look.scale(-dy * panScale))
      .add(right.scale(-dx * panScale));
    const panExpected = targetBefore
      .add(right.scale(-dx * panScale))
      .add(up.scale(dy * panScale));
    expect(flyExpected.subtract(panExpected).length()).toBeGreaterThan(0.1);

    emitThreeFingerStroke(dx, dy);
    controller.camera.getViewMatrix();

    expect(controller.camera.target.x).toBeCloseTo(flyExpected.x, 5);
    expect(controller.camera.target.y).toBeCloseTo(flyExpected.y, 5);
    expect(controller.camera.target.z).toBeCloseTo(flyExpected.z, 5);
    const moved = controller.camera.position.subtract(positionBefore);
    const targetMoved = controller.camera.target.subtract(targetBefore);
    expect(moved.x).toBeCloseTo(targetMoved.x, 4);
    expect(moved.y).toBeCloseTo(targetMoved.y, 4);
    expect(moved.z).toBeCloseTo(targetMoved.z, 4);
  }

  it("flies the camera on a three-finger drag in 3D", () => {
    const { controller } = attach("3d");
    expectThreeFingerFly(controller, 40, 40);
  });

  it("flies the camera on a three-finger drag when pivotAroundCenter is on", () => {
    const { controller } = attach("3d");
    controller.setPivotAroundCenter(true);
    expectThreeFingerFly(controller, 40, 40);
  });

  it("pans 2D three-finger drags at the same 1:1 frustum scale", () => {
    const { controller } = attach("2d");

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointerdown", pointer(3, 150, 180));
    canvas.emit("pointermove", pointer(1, 100, 160));
    canvas.emit("pointermove", pointer(2, 200, 160));
    canvas.emit("pointermove", pointer(3, 150, 240));

    expect(controller.camera.target.x).toBeCloseTo(0, 5);
    expect(controller.camera.target.y).toBeCloseTo(60 * (1200 / 600), 5);
  });

  it("zooms when the pinch spread changes", () => {
    const { controller } = attach("2d");
    const halfHeightBefore = controller.orthoHalfHeight();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointermove", pointer(1, 50, 100));
    canvas.emit("pointermove", pointer(2, 250, 100));

    expect(controller.orthoHalfHeight()).toBeLessThan(halfHeightBefore);
  });

  it.each([false, true])("pinch-zooms 3D along the view center with pivot-around-center %s", (pivotAroundCenter) => {
    const { controller } = attach("3d");
    controller.setPivotAroundCenter(pivotAroundCenter);
    controller.camera.target.set(3, 4, 5);
    controller.camera.getViewMatrix();
    const { alpha, beta, radius } = controller.camera;

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointermove", pointer(1, 50, 100));
    canvas.emit("pointermove", pointer(2, 250, 100));

    expect(controller.camera.radius).toBeCloseTo(radius / 2, 6);
    expect(controller.camera.target.asArray()).toEqual([3, 4, 5]);
    expect(controller.camera.alpha).toBeCloseTo(alpha, 6);
    expect(controller.camera.beta).toBeCloseTo(beta, 6);

    canvas.emit("pointermove", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(2, 200, 100));
    expect(controller.camera.radius).toBeCloseTo(radius, 6);
    expect(controller.camera.target.asArray()).toEqual([3, 4, 5]);
  });

  it("pinch-zooms 2D about the finger midpoint", () => {
    const { controller } = attach("2d");
    controller.updateOrthoBounds(800 / 600);
    const size = { width: 800, height: 600 };
    const midX = 150;
    const midY = 100;
    const before = worldPositionFromCanvas(
      controller.camera,
      midX,
      midY,
      size,
      "2d",
    );

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointermove", pointer(1, 40, 100));

    const after = worldPositionFromCanvas(
      controller.camera,
      midX,
      midY,
      size,
      "2d",
    );
    expect(controller.orthoHalfHeight()).toBeLessThan(600);
    expect(after[0]).toBeCloseTo(before[0], 4);
    expect(after[1]).toBeCloseTo(before[1], 4);
  });

  it("does not look when a pinch ends with one finger still down", () => {
    const { controller } = attach("3d");
    controller.camera.getViewMatrix();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 200, 100));
    canvas.emit("pointermove", pointer(1, 50, 100));
    canvas.emit("pointermove", pointer(2, 250, 100));
    canvas.emit("pointerup", pointer(2, 250, 100));
    const alphaAfterPinch = controller.camera.alpha;
    const betaAfterPinch = controller.camera.beta;

    canvas.emit("pointermove", pointer(1, 180, 100));

    expect(controller.camera.alpha).toBeCloseTo(alphaAfterPinch, 6);
    expect(controller.camera.beta).toBeCloseTo(betaAfterPinch, 6);
  });

  it("does not apply editor zoom while Game Camera preview is on", () => {
    let preview = true;
    const { controller } = attach("3d", {
      editorCameraActive: () => !preview,
    });
    const radiusBefore = controller.camera.radius;

    canvas.emit("wheel", { deltaY: -100, clientX: 400, clientY: 300 });
    expect(controller.camera.radius).toBeCloseTo(radiusBefore, 6);

    preview = false;
    canvas.emit("wheel", { deltaY: -100, clientX: 400, clientY: 300 });
    expect(controller.camera.radius).toBeLessThan(radiusBefore);
  });

  it("pinch-zooms a pixel-perfect 2D camera smoothly, settling on a whole level only near it", () => {
    const { controller } = attach("2d");
    controller.setCanvasHeight(600);
    controller.setPixelPerfect({ pixelsPerUnit: 100 });

    canvas.emit("pointerdown", pointer(1, 0, 100));
    canvas.emit("pointerdown", pointer(2, 100, 100));
    canvas.emit("pointermove", pointer(1, 0, 100));
    canvas.emit("pointermove", pointer(2, 110, 100));

    expect(controller.pixelZoom()).toBeCloseTo(1.1, 5);
    expect(controller.orthoHalfHeight()).toBeCloseTo(3 / 1.1, 5);
    // 1.97 is within the detent of 2: the view settles at two pixels per texel while the pinch keeps its own zoom.
    canvas.emit("pointermove", pointer(2, 197, 100));
    expect(controller.pixelZoom()).toBeCloseTo(1.97, 5);
    expect(controller.orthoHalfHeight()).toBe(1.5);
    canvas.emit("pointermove", pointer(2, 215, 100));
    expect(controller.orthoHalfHeight()).toBeCloseTo(3 / 2.15, 5);
  });

  it("prevents default on touchstart and touchmove so iOS does not delay pointer events", () => {
    attach("3d");
    const start = { preventDefault: vi.fn(), touches: [{ identifier: 1 }] };
    canvas.emit("touchstart", start);
    expect(start.preventDefault).toHaveBeenCalled();

    const move = { preventDefault: vi.fn(), touches: [{ identifier: 1 }, { identifier: 2 }] };
    canvas.emit("touchmove", move);
    expect(move.preventDefault).toHaveBeenCalled();
  });

  it("zooms on wheel and releases every listener on dispose", () => {
    const { controller, handle } = attach("3d");
    const radiusBefore = controller.camera.radius;

    canvas.emit("wheel", { deltaY: -100 });
    expect(controller.camera.radius).toBeLessThan(radiusBefore);

    handle.dispose();
    expect(canvas.listenerCount()).toBe(0);
  });

  it.each([-100, 100])("3D wheel zoom keeps the camera target fixed for delta %s", (deltaY) => {
    const { controller } = attach("3d");
    controller.camera.target.set(3, 4, 5);
    controller.camera.getViewMatrix();
    const { alpha, beta, radius } = controller.camera;

    canvas.emit("wheel", { deltaY, clientX: 200, clientY: 150 });

    expect(controller.camera.radius).toBeCloseTo(deltaY < 0 ? radius / 1.1 : radius * 1.1, 6);
    expect(controller.camera.target.asArray()).toEqual([3, 4, 5]);
    expect(controller.camera.alpha).toBeCloseTo(alpha, 6);
    expect(controller.camera.beta).toBeCloseTo(beta, 6);
  });

  it.each(["2d", "3d"] as const)("ignores horizontal-only wheel scrolling in %s", (mode) => {
    const { controller } = attach(mode);
    const radius = controller.camera.radius;
    const halfHeight = controller.orthoHalfHeight();

    const wheel = { deltaX: 40, deltaY: 0, clientX: 200, clientY: 150, preventDefault: vi.fn() };
    canvas.emit("wheel", wheel);

    expect(controller.camera.radius).toBe(radius);
    expect(controller.orthoHalfHeight()).toBe(halfHeight);
    // A sideways swipe still must not scroll the page or navigate back.
    expect(wheel.preventDefault).toHaveBeenCalled();
  });

  it("2D wheel zoom keeps the world point under the cursor", () => {
    const { controller } = attach("2d");
    controller.updateOrthoBounds(800 / 600);
    const size = { width: 800, height: 600 };
    const before = worldPositionFromCanvas(
      controller.camera,
      200,
      150,
      size,
      "2d",
    );

    canvas.emit("wheel", { deltaY: -100, clientX: 200, clientY: 150 });

    const after = worldPositionFromCanvas(
      controller.camera,
      200,
      150,
      size,
      "2d",
    );
    expect(controller.camera.mode).toBe(1);
    expect(after[0]).toBeCloseTo(before[0], 4);
    expect(after[1]).toBeCloseTo(before[1], 4);
  });

  /** A gizmo handle that, like Babylon's PointerDragBehavior, ends a drag only on an up from the pointer that started it. */
  function fakeGizmo() {
    let dragPointer: number | null = null;
    const forwarded: Array<[string, number]> = [];
    return {
      forwarded,
      isDragging: () => dragPointer !== null,
      onPointer: (type: "down" | "move" | "up", _x: number, _y: number, pointerId: number) => {
        forwarded.push([type, pointerId]);
        if (type === "down" && dragPointer === null) dragPointer = pointerId;
        else if (type === "up" && dragPointer === pointerId) dragPointer = null;
      },
    };
  }

  /** A press on the 2D box's interior: it blocks look and pan and is held from the gizmo until it moves. */
  function interiorPress(mode: "2d" | "3d" = "2d") {
    const gizmo = fakeGizmo();
    const taps: Array<{ x: number; y: number; additive: boolean }> = [];
    const points: Array<[string, number, number]> = [];
    const { controller } = attach(mode, {
      onPointer: (type, x, y, pointerId) => { points.push([type, x, y]); gizmo.onPointer(type, x, y, pointerId); },
      blockLook: () => true,
      tapsThrough: () => true,
      onTap: (x, y, options) => taps.push({ x, y, additive: options?.additive === true }),
    });
    return { gizmo, taps, points, controller };
  }

  it("taps through the 2D box's interior when the press is released in place, and gives the gizmo nothing", () => {
    const { gizmo, taps } = interiorPress();
    canvas.emit("pointerdown", pointer(1, 120, 90, { shiftKey: true }));
    canvas.emit("pointermove", pointer(1, 124, 93));
    canvas.emit("pointerup", pointer(1, 124, 93));
    expect(taps).toEqual([{ x: 124, y: 93, additive: true }]);
    expect(gizmo.forwarded).toEqual([]);
  });

  it("drags the 2D box from the press point once the press moves past the tap tolerance, with no tap and no pan", () => {
    const { gizmo, taps, points, controller } = interiorPress();
    const before = controller.camera.target.clone();
    canvas.emit("pointerdown", pointer(1, 120, 90));
    canvas.emit("pointermove", pointer(1, 124, 90));
    expect(points).toEqual([]);
    canvas.emit("pointermove", pointer(1, 140, 90));
    canvas.emit("pointermove", pointer(1, 160, 90));
    canvas.emit("pointerup", pointer(1, 160, 90));
    expect(points).toEqual([["down", 120, 90], ["move", 140, 90], ["move", 160, 90], ["up", 160, 90]]);
    expect(gizmo.isDragging()).toBe(false);
    expect(taps).toEqual([]);
    expect(controller.camera.target.equals(before)).toBe(true);
  });

  it("gives a held interior press no tap and no gizmo events when a second finger turns it into a pinch", () => {
    const { gizmo, taps } = interiorPress();
    canvas.emit("pointerdown", pointer(1, 120, 90));
    canvas.emit("pointerdown", pointer(2, 300, 300));
    canvas.emit("pointerup", pointer(2, 300, 300));
    canvas.emit("pointerup", pointer(1, 120, 90));
    expect(taps).toEqual([]);
    expect(gizmo.forwarded).toEqual([]);
  });

  it("keeps a handle's press: released in place it is no tap, and the gizmo gets its down and up", () => {
    const gizmo = fakeGizmo();
    const taps: Array<[number, number]> = [];
    attach("2d", { onPointer: gizmo.onPointer, blockLook: () => true, tapsThrough: () => false, onTap: (x, y) => taps.push([x, y]) });
    canvas.emit("pointerdown", pointer(1, 120, 90));
    canvas.emit("pointerup", pointer(1, 120, 90));
    expect(taps).toEqual([]);
    expect(gizmo.forwarded.filter(([type]) => type !== "move")).toEqual([["down", 1], ["up", 1]]);
  });

  it("ends a gizmo drag when its finger lifts first during a pinch, so one-finger pan keeps working", () => {
    const gizmo = fakeGizmo();
    const { controller } = attach("2d", { onPointer: gizmo.onPointer, blockLook: () => gizmo.isDragging() });
    // Finger 1 drags the selection's box; finger 2 joins to pinch; finger 1 lifts before finger 2.
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 300, 300));
    canvas.emit("pointerup", pointer(1, 100, 100));
    canvas.emit("pointerup", pointer(2, 300, 300));
    expect(gizmo.forwarded).toContainEqual(["up", 1]);
    expect(gizmo.isDragging()).toBe(false);
    const before = controller.camera.target.clone();
    canvas.emit("pointerdown", pointer(3, 100, 100));
    canvas.emit("pointermove", pointer(3, 60, 140));
    canvas.emit("pointerup", pointer(3, 60, 140));
    expect(controller.camera.target.equals(before)).toBe(false);
  });

  it("forwards each forwarded finger's up once, with its own pointer id", () => {
    const gizmo = fakeGizmo();
    attach("2d", { onPointer: gizmo.onPointer });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 300, 300));
    canvas.emit("pointerup", pointer(2, 300, 300));
    canvas.emit("pointerup", pointer(1, 100, 100));
    // Only finger 1's down was forwarded, so only its up is.
    expect(gizmo.forwarded.filter(([type]) => type !== "move")).toEqual([["down", 1], ["up", 1]]);
  });

  it("drops a finger whose up never came when a new gesture starts, so one finger pans instead of pinching", () => {
    const gizmo = fakeGizmo();
    const { controller } = attach("2d", { onPointer: gizmo.onPointer, blockLook: () => gizmo.isDragging() });
    // Finger 1 goes down and its up is lost (the canvas was hidden mid-touch).
    canvas.emit("pointerdown", { ...pointer(1, 100, 100), isPrimary: true });
    const before = controller.camera.target.clone();
    const top = controller.camera.orthoTop;
    canvas.emit("pointerdown", { ...pointer(2, 200, 200), isPrimary: true });
    canvas.emit("pointermove", { ...pointer(2, 160, 240), isPrimary: true });
    canvas.emit("pointerup", { ...pointer(2, 160, 240), isPrimary: true });
    expect(controller.camera.target.equals(before)).toBe(false);
    expect(controller.camera.orthoTop).toBe(top);
    // The lost finger's gizmo drag ended too.
    expect(gizmo.forwarded).toContainEqual(["up", 1]);
    expect(gizmo.isDragging()).toBe(false);
  });

  it("ends a finger whose pointer capture is lost without an up", () => {
    const tap = vi.fn();
    const { controller } = attach("2d", { onTap: tap });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("lostpointercapture", pointer(1, 100, 100));
    expect(tap).not.toHaveBeenCalled();
    const before = controller.camera.target.clone();
    const top = controller.camera.orthoTop;
    canvas.emit("pointerdown", pointer(2, 200, 200));
    canvas.emit("pointermove", pointer(2, 160, 240));
    canvas.emit("pointerup", pointer(2, 160, 240));
    // The capture lost after a normal up changes nothing.
    canvas.emit("lostpointercapture", pointer(2, 160, 240));
    // A pan: the view moved and did not zoom, as a pinch with the lost finger would.
    expect(controller.camera.target.equals(before)).toBe(false);
    expect(controller.camera.orthoTop).toBe(top);
  });

  it("ignores a cancelled pointer that was never captured", () => {
    const taps: unknown[] = [];
    attach("3d", { onTap: (x, y) => taps.push([x, y]) });

    canvas.emit("pointermove", pointer(9, 10, 10));
    canvas.emit("pointercancel", pointer(9, 10, 10));

    expect(taps).toHaveLength(0);
  });

  it("does not select when iPadOS cancels a captured tap", () => {
    const tap = vi.fn();
    attach("3d", { onTap: tap });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointercancel", pointer(1, 100, 100));
    expect(tap).not.toHaveBeenCalled();
    canvas.emit("pointerdown", pointer(2, 110, 110));
    canvas.emit("pointerup", pointer(2, 110, 110));
    expect(tap).toHaveBeenCalledOnce();
  });

  it("clears a cancelled marquee without committing the selection", () => {
    const selected = vi.fn();
    const overlay = vi.fn();
    attach("3d", { dragSelectActive: () => true, onMarquee: selected, onMarqueeMove: overlay });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 140));
    canvas.emit("pointercancel", pointer(1, 160, 140));
    expect(selected).not.toHaveBeenCalled();
    expect(overlay).toHaveBeenLastCalledWith(null);
  });

  it("marquees immediately in 3D when drag select is armed and does not look", () => {
    const marquees: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    }> = [];
    const moves: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
    } | null> = [];
    const ends: number[] = [];
    const { controller } = attach("3d", {
      dragSelectActive: () => true,
      onMarquee: (rect) => marquees.push(rect),
      onMarqueeMove: (rect) => moves.push(rect),
      onDragSelectEnd: () => ends.push(1),
    });
    const alphaBefore = controller.camera.alpha;

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 140));
    canvas.emit("pointerup", pointer(1, 160, 140));

    expect(marquees).toEqual([{ x: 100, y: 100, width: 60, height: 40 }]);
    expect(moves).toContainEqual({ x: 100, y: 100, width: 60, height: 40 });
    expect(moves.at(-1)).toBeNull();
    expect(ends).toEqual([1]);
    expect(controller.camera.alpha).toBeCloseTo(alphaBefore, 6);
  });

  it("marquees immediately in 2D when drag select is armed and does not pan", () => {
    const marquees: unknown[] = [];
    const { controller } = attach("2d", {
      dragSelectActive: () => true,
      onMarquee: (rect) => marquees.push(rect),
      onDragSelectEnd: () => {},
    });
    const targetBefore = controller.camera.target.clone();

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 60, 140));
    canvas.emit("pointerup", pointer(1, 60, 140));

    expect(marquees).toEqual([{ x: 60, y: 100, width: 40, height: 40 }]);
    expect(controller.camera.target.equals(targetBefore)).toBe(true);
  });

  it("picks then ends drag select on a stationary tap while armed", () => {
    const taps: Array<[number, number]> = [];
    const marquees: unknown[] = [];
    const ends: number[] = [];
    attach("3d", {
      dragSelectActive: () => true,
      onTap: (x, y) => taps.push([x, y]),
      onMarquee: (rect) => marquees.push(rect),
      onDragSelectEnd: () => ends.push(1),
    });

    canvas.emit("pointerdown", pointer(1, 120, 90));
    canvas.emit("pointerup", pointer(1, 120, 90));

    expect(taps).toEqual([[120, 90]]);
    expect(marquees).toHaveLength(0);
    expect(ends).toEqual([1]);
  });

  it("ignores gizmo blockLook while drag select is armed", () => {
    const marquees: unknown[] = [];
    attach("3d", {
      dragSelectActive: () => true,
      blockLook: () => true,
      onMarquee: (rect) => marquees.push(rect),
      onDragSelectEnd: () => {},
    });

    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 140));
    canvas.emit("pointerup", pointer(1, 160, 140));

    expect(marquees).toHaveLength(1);
  });

  /** An event target that counts its listeners. */
  class PageTarget extends EventTarget {
    listeners = 0;
    override addEventListener(...args: Parameters<EventTarget["addEventListener"]>): void {
      this.listeners++;
      super.addEventListener(...args);
    }
    override removeEventListener(...args: Parameters<EventTarget["removeEventListener"]>): void {
      this.listeners--;
      super.removeEventListener(...args);
    }
  }

  /** The canvas's own window and document, which a gesture listens to for focus and visibility. */
  function page() {
    const view = new PageTarget();
    const document = Object.assign(new PageTarget(), { visibilityState: "visible" as DocumentVisibilityState, defaultView: view });
    Object.assign(canvas, { ownerDocument: document });
    const released: number[] = [];
    Object.assign(canvas, { releasePointerCapture: (id: number) => { released.push(id); } });
    const hide = (state: DocumentVisibilityState) => {
      document.visibilityState = state;
      document.dispatchEvent(new Event("visibilitychange"));
    };
    return { view, document, released, hide };
  }

  /** Whether a held lease keeps the view drawing once the frame that marked it dirty has drawn. */
  function leaseHeld(): boolean {
    scheduler.noteRendered();
    return scheduler.shouldRender();
  }

  it("ends a look drag as a cancel when the window loses focus, and the next drag takes the render lease again", () => {
    const { view, released } = page();
    const taps = vi.fn();
    const { controller } = attach("3d", { onTap: taps });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 100));
    expect(leaseHeld()).toBe(true);
    view.dispatchEvent(new Event("blur"));
    expect(leaseHeld()).toBe(false);
    expect(released).toEqual([1]);
    // The finger's later moves and lift belong to no gesture.
    controller.camera.getViewMatrix();
    const alpha = controller.camera.alpha;
    canvas.emit("pointermove", pointer(1, 200, 100));
    canvas.emit("pointerup", pointer(1, 200, 100));
    expect(controller.camera.alpha).toBe(alpha);
    expect(taps).not.toHaveBeenCalled();
    canvas.emit("pointerdown", pointer(2, 100, 100));
    canvas.emit("pointermove", pointer(2, 160, 100));
    expect(leaseHeld()).toBe(true);
    canvas.emit("pointerup", pointer(2, 160, 100));
    expect(leaseHeld()).toBe(false);
  });

  it("cancels a pinch over a gizmo drag when the page is hidden: the drag gets its up and the lease goes", () => {
    const { hide } = page();
    const gizmo = fakeGizmo();
    attach("2d", { onPointer: gizmo.onPointer, blockLook: () => gizmo.isDragging() });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointerdown", pointer(2, 300, 300));
    expect(leaseHeld()).toBe(true);
    hide("visible");
    expect(gizmo.isDragging()).toBe(true);
    hide("hidden");
    expect(gizmo.isDragging()).toBe(false);
    expect(gizmo.forwarded.filter(([type]) => type === "up")).toEqual([["up", 1]]);
    expect(leaseHeld()).toBe(false);
  });

  it("ends a gesture under way on dispose: marquee overlay cleared, gizmo up forwarded, captures and lease released, page listeners removed", () => {
    const { view, document, released } = page();
    const gizmo = fakeGizmo();
    const overlay: unknown[] = [];
    const marquees: unknown[] = [];
    const ends = vi.fn();
    const { handle } = attach("2d", {
      onPointer: gizmo.onPointer,
      dragSelectActive: () => true,
      onMarquee: (rect) => marquees.push(rect),
      onMarqueeMove: (rect) => overlay.push(rect),
      onDragSelectEnd: ends,
    });
    canvas.emit("pointerdown", pointer(1, 100, 100));
    canvas.emit("pointermove", pointer(1, 160, 140));
    expect(overlay.at(-1)).not.toBeNull();
    handle.dispose();
    expect(overlay.at(-1)).toBeNull();
    expect(marquees).toEqual([]);
    expect(ends).toHaveBeenCalledTimes(1);
    expect(gizmo.isDragging()).toBe(false);
    expect(released).toEqual([1]);
    // Two fingers hold the lease, which dispose lets go of.
    const second = attach("3d");
    canvas.emit("pointerdown", pointer(3, 100, 100));
    canvas.emit("pointerdown", pointer(4, 300, 300));
    expect(leaseHeld()).toBe(true);
    second.handle.dispose();
    expect(leaseHeld()).toBe(false);
    expect(canvas.listenerCount() + view.listeners + document.listeners).toBe(0);
  });

  it("leaves the editor camera's framing alone during a pinch in Game Camera preview", () => {
    const { controller } = attach("3d", { editorCameraActive: () => false });
    canvas.emit("pointerdown", pointer(1, 300, 300));
    canvas.emit("pointerdown", pointer(2, 500, 300));
    // Something else frames the editor camera while the preview shows (Frame Selection).
    controller.frame(new Vector3(5, 6, 7), 20);
    const framed = controller.captureFraming();
    canvas.emit("pointermove", pointer(2, 600, 300));
    expect(controller.captureFraming()).toEqual(framed);
  });
});
