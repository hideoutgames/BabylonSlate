import { UNITS_PER_METRE } from "@haptic/core";
import type { EditorCameraController } from "./editor-camera";
import type { RenderScheduler } from "./render-scheduler";
import { orthoPanFromCanvasDelta, type CanvasRect } from "./two-d";

export interface ViewportGestureOptions {
  /** Called for a stationary single-finger tap (selection pick). */
  onTap?: (
    canvasX: number,
    canvasY: number,
    /** `at`: the release event's time (`performance.now()` clock), which double-tap detection measures. */
    options?: { additive?: boolean; at?: number },
  ) => void;
  /** Hold ~250ms then drag in 2D mode: marquee select. Immediate drag pans. */
  onMarquee?: (rect: CanvasRect) => void;
  /** Live marquee overlay while dragging; null when the overlay should hide. */
  onMarqueeMove?: (rect: CanvasRect | null) => void;
  /**
   * When true at pointer-down, one-finger drag marquees immediately in 2D and
   * 3D (no pan/look, no hold timer). Gizmo hits do not win.
   */
  dragSelectActive?: () => boolean;
  /** Fired when an armed drag-select gesture ends (tap or marquee). */
  onDragSelectEnd?: () => void;
  scheduler?: Pick<RenderScheduler, "acquireContinuous">;
  /**
   * When true at pointer-down (gizmo handle hit or an active gizmo drag),
   * a one-finger drag does not look the camera.
   */
  blockLook?: (canvasX: number, canvasY: number) => boolean;
  /**
   * With `onPointer`: when true at a pointer-down `blockLook` blocks (the 2D transform box's interior), the press is
   * held from the gizmo until it moves past the tap tolerance. Released in place it is a tap; moved, the gizmo gets
   * its down at the press point and the drag goes on from there.
   */
  tapsThrough?: (canvasX: number, canvasY: number) => boolean;
  /**
   * When false, editor look / zoom / pan are ignored (Game Camera preview
   * has stolen `activeCamera`). Tap and marquee still run.
   */
  editorCameraActive?: () => boolean;
      /**
       * Scene `registerView` blit and Prefab RTT blit canvases are not the
       * Engine input element. Forward one-finger pointers so UtilityLayer
       * gizmos can drag.
       */
  onPointer?: (
    type: "down" | "move" | "up",
    canvasX: number,
    canvasY: number,
    pointerId: number,
  ) => void;
}

export interface ViewportGestureHandle {
  dispose: () => void;
}

interface PointerSample {
  x: number;
  y: number;
}

const TAP_TOLERANCE_PX = 8;
/**
 * World units per pixel of a 3D pan and of the three-finger fly (look + right).
 * 2D uses 1:1 frustum mapping instead.
 */
const PAN_SCALE = 0.01 * UNITS_PER_METRE;
/** Radians of look per pixel of one-finger / left-button drag. */
const ORBIT_SCALE = 0.005;
/** Hold before a 2D one-finger drag becomes a marquee (the editor-kit DRAG_ARM_MS default; Hold Time does not change it). */
const MARQUEE_ARM_MS = 250;

function midpoint(points: PointerSample[]): PointerSample {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return { x: x / points.length, y: y / points.length };
}

function spread(points: PointerSample[]): number {
  if (points.length < 2) return 0;
  return Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y);
}

function canvasRect(from: PointerSample, to: PointerSample): CanvasRect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}

/**
 * Gesture contract from .agents/reference/architecture.md ("Gesture rules"): one-finger tap picks;
 * one-finger drag looks in 3D (or orbits when `pivotAroundCenter`) and pans
 * in 2D; hold then move marquees in 2D; drag-select marquees immediately in
 * both modes; pinch zooms; three fingers fly the 3D camera (look + right)
 * and pan 1:1 in 2D. Two-finger translation does not orbit, pan, or fly.
 */
export function attachViewportGestures(
  canvas: HTMLCanvasElement,
  controller: EditorCameraController,
  options: ViewportGestureOptions = {},
): ViewportGestureHandle {
  const pointers = new Map<number, PointerSample>();
  let lastMid: PointerSample | null = null;
  let lastSpread = 0;
  let pinchOrigin: {
    mid: PointerSample;
    spread: number;
    framing: ReturnType<EditorCameraController["captureFraming"]>;
  } | null = null;
  let lastPoint: PointerSample | null = null;
  let downPoint: PointerSample | null = null;
  let downAt = 0;
  let moved = false;
  let skipLook = false;
  /** Gizmo hit at pointer-down; not set when Drag Select is armed (gizmo does not win). */
  let skipTap = false;
  let tapAdditive = false;
  let marqueeArmed = false;
  let dragSelectGesture = false;
  let marqueeTimer: ReturnType<typeof setTimeout> | null = null;
  let releaseLease: (() => void) | null = null;
  /**
   * The finger whose down went to `onPointer`. Its up is always forwarded,
   * with its own id, even while other fingers stay down: a gizmo drag
   * (Babylon's PointerDragBehavior) ends only on an up from the pointer that
   * started it, and a drag left running blocks every later one-finger pan.
   */
  let forwarded: { id: number; point: PointerSample } | null = null;
  /** A tap-through press not yet given to `onPointer`: it gets its down when it moves past the tap tolerance. */
  let heldDown: { id: number; point: PointerSample } | null = null;

  const acquireLease = () => {
    if (!releaseLease && options.scheduler) {
      releaseLease = options.scheduler.acquireContinuous("viewport-gesture");
    }
  };

  const dropLease = () => {
    releaseLease?.();
    releaseLease = null;
  };

  const clearMarqueeTimer = () => {
    if (marqueeTimer !== null) {
      clearTimeout(marqueeTimer);
      marqueeTimer = null;
    }
  };

  const clearMarqueeOverlay = () => {
    options.onMarqueeMove?.(null);
  };

  const toCanvas = (event: PointerEvent): PointerSample => {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const editorActive = () => options.editorCameraActive?.() !== false;

  const zoomAt = (factor: number, point: PointerSample) => {
    if (!editorActive()) return;
    const rect = canvas.getBoundingClientRect();
    controller.zoom(factor, {
      x: point.x,
      y: point.y,
      width: rect.width,
      height: rect.height,
    });
  };

  const panFromPointerDelta = (dx: number, dy: number) => {
    if (!editorActive()) return;
    if (controller.mode === "2d") {
      const rect = canvas.getBoundingClientRect();
      const { deltaX, deltaY } = orthoPanFromCanvasDelta(
        dx,
        dy,
        controller.camera,
        { width: rect.width, height: rect.height },
      );
      controller.pan(deltaX, deltaY);
      return;
    }
    controller.pan(-dx * PAN_SCALE, dy * PAN_SCALE);
  };

  const recapturePinch = (samples: PointerSample[]) => {
    lastMid = midpoint(samples);
    lastSpread = spread(samples);
    pinchOrigin =
      samples.length === 2 && lastSpread > 0
        ? {
            mid: lastMid,
            spread: lastSpread,
            framing: controller.captureFraming(),
          }
        : null;
  };

  const forwardUp = (pointerId: number, point: PointerSample | undefined) => {
    if (forwarded?.id !== pointerId) return;
    const at = point ?? forwarded.point;
    forwarded = null;
    options.onPointer?.("up", at.x, at.y, pointerId);
  };

  /**
   * A new gesture's first finger while fingers are still tracked: their ups
   * never came (the canvas was hidden or lost them), so they are dropped
   * rather than turning this finger's drag into a pinch.
   */
  const dropStalePointers = () => {
    for (const [pointerId, point] of pointers) forwardUp(pointerId, point);
    pointers.clear();
    heldDown = null;
    lastMid = null;
    lastSpread = 0;
    pinchOrigin = null;
    lastPoint = null;
    downPoint = null;
    moved = false;
    skipLook = false;
    skipTap = false;
    tapAdditive = false;
    marqueeArmed = false;
    dragSelectGesture = false;
    clearMarqueeTimer();
    clearMarqueeOverlay();
    dropLease();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.isPrimary === true && pointers.size > 0) dropStalePointers();
    const point = toCanvas(event);
    pointers.set(event.pointerId, point);
    try { canvas.setPointerCapture?.(event.pointerId); } catch { /* The pointer may already be up (InvalidPointerId). */ }
    if (pointers.size === 1) {
      downPoint = point;
      downAt = event.timeStamp;
      lastPoint = point;
      moved = false;
      tapAdditive =
        event.ctrlKey === true ||
        event.metaKey === true ||
        event.shiftKey === true;
      dragSelectGesture = options.dragSelectActive?.() === true;
      const blocked =
        !dragSelectGesture && options.blockLook?.(point.x, point.y) === true;
      const tapsThrough = blocked && !!options.onPointer && options.tapsThrough?.(point.x, point.y) === true;
      skipTap = blocked && !tapsThrough;
      skipLook = dragSelectGesture || blocked;
      marqueeArmed = dragSelectGesture;
      if (tapsThrough) {
        heldDown = { id: event.pointerId, point };
      } else {
        if (options.onPointer) forwarded = { id: event.pointerId, point };
        options.onPointer?.("down", point.x, point.y, event.pointerId);
      }
      clearMarqueeTimer();
      if (!dragSelectGesture && controller.mode === "2d" && !skipLook) {
        marqueeTimer = setTimeout(() => {
          marqueeArmed = true;
        }, MARQUEE_ARM_MS);
      }
    } else {
      const samples = [...pointers.values()];
      recapturePinch(samples);
      lastPoint = null;
      // A held tap-through press never reaches the gizmo once it is a pinch.
      heldDown = null;
      // A second finger makes this a pinch/pan: drop Drag Select and any armed
      // or pending 2D hold marquee so the remaining finger cannot draw one.
      clearMarqueeTimer();
      if (dragSelectGesture || marqueeArmed) clearMarqueeOverlay();
      dragSelectGesture = false;
      marqueeArmed = false;
      acquireLease();
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, toCanvas(event));
    const samples = [...pointers.values()];

    if (samples.length === 1) {
      const point = samples[0]!;
      if (
        downPoint &&
        Math.hypot(point.x - downPoint.x, point.y - downPoint.y) >
          TAP_TOLERANCE_PX
      ) {
        // On a busy page the hold's timer can fire before a drag that began at once is handled: that one pans.
        if (!moved && !dragSelectGesture && event.timeStamp - downAt < MARQUEE_ARM_MS) marqueeArmed = false;
        moved = true;
      }
      if (heldDown?.id === event.pointerId) {
        if (!moved) return;
        // Past the tolerance the press is the gizmo's drag, from where it was pressed.
        forwarded = heldDown;
        heldDown = null;
        options.onPointer?.("down", forwarded.point.x, forwarded.point.y, event.pointerId);
      }
      if (forwarded?.id === event.pointerId) forwarded.point = point;
      options.onPointer?.("move", point.x, point.y, event.pointerId);
      if (moved && (dragSelectGesture || marqueeArmed) && downPoint) {
        options.onMarqueeMove?.(canvasRect(downPoint, point));
        lastPoint = point;
        return;
      }
      if (
        controller.mode === "3d" &&
        moved &&
        !skipLook &&
        lastPoint
      ) {
        const dx = point.x - lastPoint.x;
        const dy = point.y - lastPoint.y;
        if (dx !== 0 || dy !== 0) {
          acquireLease();
          if (editorActive()) {
            controller.look(-dx * ORBIT_SCALE, -dy * ORBIT_SCALE);
          }
        }
      } else if (
        controller.mode === "2d" &&
        moved &&
        !skipLook &&
        !marqueeArmed &&
        lastPoint
      ) {
        const dx = point.x - lastPoint.x;
        const dy = point.y - lastPoint.y;
        if (dx !== 0 || dy !== 0) {
          acquireLease();
          panFromPointerDelta(dx, dy);
          clearMarqueeTimer();
        }
      }
      lastPoint = point;
      return;
    }

    const mid = midpoint(samples);
    const currentSpread = spread(samples);
    if (samples.length >= 3 && lastMid) {
      const dx = mid.x - lastMid.x;
      const dy = mid.y - lastMid.y;
      if (controller.mode === "3d") {
        if (editorActive()) {
          controller.fly(-dy * PAN_SCALE, -dx * PAN_SCALE);
        }
      } else {
        panFromPointerDelta(dx, dy);
      }
    }
    // Game Camera preview owns the view: the editor camera's framing stays as it was.
    if (samples.length === 2 && pinchOrigin && pinchOrigin.spread > 0 && editorActive()) {
      const factor = currentSpread / pinchOrigin.spread;
      controller.restoreFraming(pinchOrigin.framing);
      if (Math.abs(factor - 1) > 0.001) {
        zoomAt(factor, pinchOrigin.mid);
      }
    }
    lastMid = mid;
    lastSpread = currentSpread;
  };

  const endPointer = (event: PointerEvent, cancelled = false) => endPointerId(event.pointerId, cancelled, event.timeStamp);
  const endPointerId = (pointerId: number, cancelled: boolean, releasedAt?: number) => {
    const point = pointers.get(pointerId);
    if (heldDown?.id === pointerId) heldDown = null;
    pointers.delete(pointerId);
    forwardUp(pointerId, point);
    if (pointers.size === 1) {
      const remaining = [...pointers.values()][0]!;
      lastPoint = remaining;
      downPoint = remaining;
      moved = false;
      skipLook = true;
      skipTap = true;
      pinchOrigin = null;
      lastMid = null;
      lastSpread = 0;
      dropLease();
    } else if (pointers.size === 0) {
      lastMid = null;
      lastSpread = 0;
      pinchOrigin = null;
      lastPoint = null;
      dropLease();
    } else {
      const samples = [...pointers.values()];
      recapturePinch(samples);
    }
    if (pointers.size > 0 || !point || !downPoint) {
      if (pointers.size === 0) {
        downPoint = null;
        skipLook = false;
        skipTap = false;
        marqueeArmed = false;
        dragSelectGesture = false;
        tapAdditive = false;
        clearMarqueeTimer();
        clearMarqueeOverlay();
      }
      return;
    }
    clearMarqueeTimer();
    const wasDragSelect = dragSelectGesture;
    if (!cancelled && !moved && !skipTap) {
      // When the person released, not when a busy page got round to the event.
      options.onTap?.(point.x, point.y, { additive: tapAdditive, at: releasedAt || performance.now() });
    } else if (
      !cancelled && options.onMarquee &&
      (wasDragSelect ||
        (controller.mode === "2d" && marqueeArmed && !skipLook))
    ) {
      options.onMarquee(canvasRect(downPoint, point));
    }
    if (wasDragSelect || marqueeArmed) {
      clearMarqueeOverlay();
    }
    if (wasDragSelect) {
      options.onDragSelectEnd?.();
    }
    downPoint = null;
    moved = false;
    skipLook = false;
    skipTap = false;
    marqueeArmed = false;
    dragSelectGesture = false;
    tapAdditive = false;
  };

  const cancelPointer = (event: PointerEvent) => endPointer(event, true);
  // Capture lost without an up (the canvas was hidden or removed mid-touch); after a normal up the pointer is already gone.
  const onLostCapture = (event: PointerEvent) => {
    if (pointers.has(event.pointerId)) endPointer(event, true);
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    // Horizontal-only scrolling (sideways trackpad swipe, Shift+wheel) is not zoom.
    if (event.deltaY === 0) return;
    if (!editorActive()) return;
    const rect = canvas.getBoundingClientRect();
    const hasPoint =
      Number.isFinite(event.clientX) && Number.isFinite(event.clientY);
    controller.zoom(
      event.deltaY < 0 ? 1.1 : 1 / 1.1,
      hasPoint
        ? {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
            width: rect.width,
            height: rect.height,
          }
        : undefined,
    );
  };

  const onTouch = (event: TouchEvent) => {
    event.preventDefault();
  };

  /**
   * Ends every finger as a cancel: no tap or marquee, the gizmo drag gets its
   * up, the marquee overlay and the render lease go, and captures are let go.
   */
  const cancelGesture = () => {
    for (const pointerId of [...pointers.keys()]) {
      try { canvas.releasePointerCapture?.(pointerId); } catch { /* Capture may already have ended. */ }
      endPointerId(pointerId, true);
    }
  };
  // The canvas's own window and document (a popout's, not the editor's): the
  // main window blurs when focus moves into a popout, which is no reason to end
  // a gesture there. Focus moving between elements of one page blurs no window.
  const page = canvas.ownerDocument as Document | null | undefined;
  const pageTarget = typeof page?.addEventListener === "function" ? page : null;
  const pageView = page?.defaultView;
  const viewTarget = typeof pageView?.addEventListener === "function" ? pageView : null;
  /** The window lost focus (another app, a dialog, an iframe) or the page was hidden: no up is guaranteed to come. */
  const onPageBlur = () => cancelGesture();
  const onVisibilityChange = () => {
    if (page?.visibilityState === "hidden") cancelGesture();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", cancelPointer);
  canvas.addEventListener("lostpointercapture", onLostCapture);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("touchstart", onTouch, { passive: false });
  canvas.addEventListener("touchmove", onTouch, { passive: false });
  viewTarget?.addEventListener("blur", onPageBlur);
  pageTarget?.addEventListener("visibilitychange", onVisibilityChange);

  return {
    dispose: () => {
      viewTarget?.removeEventListener("blur", onPageBlur);
      pageTarget?.removeEventListener("visibilitychange", onVisibilityChange);
      // A gesture under way ends as a cancel first: the gizmo drag gets its up and the overlay and lease go.
      cancelGesture();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endPointer);
      canvas.removeEventListener("pointercancel", cancelPointer);
      canvas.removeEventListener("lostpointercapture", onLostCapture);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("touchstart", onTouch);
      canvas.removeEventListener("touchmove", onTouch);
      clearMarqueeTimer();
      dropLease();
      pointers.clear();
      forwarded = null;
    },
  };
}
