import type { Scene } from "@babylonjs/core/scene";
import { HeldUntilReleased, inputModeReachesLayers, sceneLayerCanvasToLayer, type InputMode, type OverlayLayoutEntry } from "@haptic/core";
import { watchPointerRelease } from "@haptic/core/pointer-release";
import type { CreateEngineOptions } from "./create-engine-types";
import type { Joystick2DInput } from "./joystick2d-input";
import { overlayScrollFit, type OverlayLayoutRenderer, type OverlayScroll } from "./overlay-layout-render";
import { mapCanvasPointer } from "./pick-coords";
import type { attachPlayCursor } from "./play-cursor";
import type { PlayMouseLock } from "./play-mouse-lock";
import type { SceneLayerCompositor, SceneLayerView } from "./scene-layer-compositor";
import { applyOverlayPointer, releaseOverlayPointers, type OverlayPointerPhase, type OverlayPointerState } from "./scene-layer-pointer";
import type { UIControls2DInput } from "./ui-controls2d-input";

/** What Play's game input reads from the Engine handle being built. */
export interface PlayGameInputContext {
  canvas: HTMLCanvasElement;
  scene: Scene;
  options: CreateEngineOptions;
  pointerCanvas: () => { width: number; height: number };
  sceneLayerCompositor: SceneLayerCompositor | null;
  /** Whether a Scene Layer has loaded and is in the picture. */
  layerTakesInput: (layerId: string) => boolean;
  overlayLayouts: OverlayLayoutRenderer;
  /** False while the handle is paused, disposed or editing a Simulation. */
  acceptsGameInput: () => boolean;
  joysticks: Joystick2DInput;
  uiControls: UIControls2DInput;
  playCursor: ReturnType<typeof attachPlayCursor> | null;
  /** Locks the mouse to the view at a press, while the game looks around with it. */
  mouseLock: PlayMouseLock | null;
  /** `finger`: small elements take it a little outside their rectangle (`touchMinTargetPx`). */
  dispatchOverlayPointer: (phase: OverlayPointerPhase, canvasX: number, canvasY: number, pointerId: number, finger: boolean) => boolean;
  overlayPointerState: OverlayPointerState;
  onRollback: (cleanup: () => void) => void;
}

/**
 * Play's canvas input for SceneLayer UI: pointers, touch, wheel and drag
 * scrolling, on-screen joysticks and UI controls, and control keys. Attaches
 * its listeners on a game view (not an editor view) and detaches them on
 * rollback; the handle's dispose calls `detach`.
 */
export function createPlayGameInput({
  canvas,
  scene,
  options,
  pointerCanvas,
  sceneLayerCompositor,
  layerTakesInput,
  overlayLayouts,
  acceptsGameInput,
  joysticks,
  uiControls,
  playCursor,
  mouseLock,
  dispatchOverlayPointer,
  overlayPointerState,
  onRollback,
}: PlayGameInputContext): {
  /** A pointer a joystick, UI control or scroll drag holds, which the game must not also read. */
  ownsGamePointer: (pointerId: number) => boolean;
  /** Lets go of a scroll drag whose box takes no more input. */
  refreshScrollDrag: () => void;
  /** Releases every held pointer, joystick, control and key; the mouse lock is `PlayMouseLock`'s. */
  resetJoysticks: () => void;
  /** The mouse was locked to the view: it points at nothing, so Scene Layers let go of its hover. */
  releaseMouse: () => void;
  /** Set Input Mode took effect: in Scene Only, Scene Layers take no pointer, wheel or key input, and let go of what they held. */
  setInputMode: (mode: InputMode) => void;
  detach: () => void;
} {
  /** False in Scene Only: pointers, the wheel and keys reach the game alone, never a Scene Layer. */
  let layersTakeInput = true;
  /** Pointers already down when Scene Only ended: Scene Layers never see them, only a fresh press. */
  const heldAcrossModes = new HeldUntilReleased<number>();

  // Tap-to-pick: continuous hover picking is off for touch.
  const overlayPointerCanvasCoords = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };
  /** A canvas point in a layer's units; a World Layer Component's layer maps it through its quad. */
  const layerPoint = (layer: SceneLayerView, x: number, y: number) => {
    const size = pointerCanvas();
    return layer.canvasToLayer
      ? layer.canvasToLayer(x, y, size.width, size.height)
      : sceneLayerCanvasToLayer(x, y, size.width, size.height, layer.viewBounds, layer.cameraState);
  };
  const blockerAt = (x: number, y: number) => {
    const mapped = mapCanvasPointer(scene, x, y, pointerCanvas());
    return sceneLayerCompositor?.blockerAt(mapped.x, mapped.y);
  };
  /**
   * The scrolling box under a canvas point that a scroll moves: the one it fits best (`overlayScrollFit`), of equals the
   * innermost on the topmost layer. So a page scrolls under a strip or a short list that cannot move that way. A
   * blocking element keeps the scroll from the boxes behind it, on its own layer and below.
   */
  const scrollTargetAt = (x: number, y: number, fit: (scroll: OverlayScroll, layer: SceneLayerView) => number) => {
    const size = pointerCanvas();
    const mapped = mapCanvasPointer(scene, x, y, size);
    const blocker = blockerAt(x, y);
    let best: { target: OverlayLayoutEntry; layer: SceneLayerView; fit: number; scaleX: number; scaleY: number } | undefined;
    for (const layer of [...(sceneLayerCompositor?.sortedLayers() ?? [])].reverse()) {
      if (!layerTakesInput(layer.layerId)) continue;
      // A World Layer Component's panel scrolls only where it shows: not behind geometry or another panel.
      if (sceneLayerCompositor && !sceneLayerCompositor.pointerReaches(layer.layerId, mapped.x, mapped.y)) continue;
      const point = layerPoint(layer, x, y);
      if (!point) continue;
      const blocks = blocker?.layerId === layer.layerId;
      const target = overlayLayouts.scrollAt(layer.layerId, point.x, point.y, (scroll) => fit(scroll, layer), blocks ? blocker.mesh : undefined);
      const targetFit = target?.componentId && target.scroll ? fit(target.scroll, layer) : -1;
      // Wheel steps: layer units per screen pixel at the camera's zoom, along the box's own axes.
      const zoom = layer.cameraState.zoom;
      if (target && targetFit > (best?.fit ?? -1)) best = { target, layer, fit: targetFit, scaleX: layer.viewBounds.width / Math.max(1, size.width) / zoom / (target.scroll?.scaleX || 1), scaleY: layer.viewBounds.height / Math.max(1, size.height) / zoom / (target.scroll?.scaleY || 1) };
      if (blocks) break;
    }
    return best;
  };
  /** A press that may drag a scrolling box; `target` is the box it drags once it has moved far enough to tell its direction. */
  let scrollDrag: { pointerId: number; startX: number; startY: number; x: number; y: number; target: NonNullable<ReturnType<typeof scrollTargetAt>> | null } | null = null;
  /** Every pointer pressed on the canvas until it ends, with what stops watching for its release. */
  const activeGamePointers = new Map<number, () => void>();
  const endGamePointer = (pointerId: number): boolean => {
    activeGamePointers.get(pointerId)?.();
    return activeGamePointers.delete(pointerId);
  };
  /** The pointer whose press asked for the mouse lock. */
  let mousePointerId: number | null = null;
  const ownsGamePointer = (pointerId: number) =>
    joysticks.owns(pointerId) || uiControls.owns(pointerId) || (scrollDrag?.pointerId === pointerId && scrollDrag.target !== null);
  const onOverlayWheel = (event: WheelEvent) => {
    if (!acceptsGameInput() || !layersTakeInput || mouseLock?.locked()) return;
    const rect = canvas.getBoundingClientRect();
    // A horizontal box or Shift+wheel scrolls sideways by the dominant axis: a
    // native horizontal swipe keeps deltaX, and a vertical wheel with a little
    // horizontal jitter still scrolls by deltaY.
    const scrollsSideways = (scroll: OverlayScroll | undefined) => event.shiftKey || scroll?.axis === "horizontal";
    const dominant = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    const factor = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
    const x = event.clientX - rect.left, y = event.clientY - rect.top;
    if (uiControls.scrollList(x, y, dominant * factor, () => blockerAt(x, y))) { event.preventDefault(); return; }
    const hit = scrollTargetAt(x, y, (scroll) =>
      scrollsSideways(scroll) ? overlayScrollFit(scroll, dominant, 0) : overlayScrollFit(scroll, event.deltaX, event.deltaY));
    if (!hit) return;
    event.preventDefault();
    const deltaX = scrollsSideways(hit.target.scroll) ? dominant : event.deltaX;
    options.onSceneLayerScroll?.({ layerId: hit.layer.layerId, actorId: hit.target.actorId, componentId: hit.target.componentId!, deltaX: deltaX * factor * hit.scaleX, deltaY: event.shiftKey ? 0 : event.deltaY * factor * hit.scaleY });
  };
  const releaseCapture = (pointerId: number) => {
    try { canvas.releasePointerCapture?.(pointerId); } catch { /* Capture may already have ended. */ }
  };
  /** Ends the 2D Button presses this pointer alone holds, as a cancel: On Press End without On Click. */
  const cancelOverlayPress = (pointerId: number) => {
    for (const result of applyOverlayPointer(overlayPointerState, "cancel", [], pointerId)) options.onSceneLayerPointer?.(result);
  };
  /**
   * A pointer lifted, cancelled or lost while the game takes no input: let go
   * of what it held (scroll, control, stick, 2D presses) as a cancel, and
   * deliver no click, commit or move.
   */
  const releasePausedPointer = (pointerId: number) => {
    if (scrollDrag?.pointerId === pointerId) scrollDrag = null;
    uiControls.release(pointerId, true);
    joysticks.release(pointerId);
    cancelOverlayPress(pointerId);
  };
  /** Whether a 2D control's text editor has the page's focus. A canvas outside a document (an offscreen or stub canvas) has none to edit in. */
  const editingText = () => {
    const page = canvas.ownerDocument as Document | null | undefined;
    return uiControls.ownsElement(page?.activeElement ?? null);
  };
  const isMouse = (event: PointerEvent) => (event.pointerType || "mouse") === "mouse";
  const isFinger = (event: PointerEvent) => event.pointerType === "touch";
  /** While the mouse is locked it has no place on the view (its position stands still), so no Scene Layer hears it. */
  const mouseIsLocked = (event: PointerEvent) => isMouse(event) && mouseLock?.locked() === true;
  /** Whether a press landed on something of a Scene Layer that takes it: a control, a stick, a 2D Button or a scroll box. */
  const heldByLayers = (pointerId: number) =>
    joysticks.owns(pointerId) || uiControls.owns(pointerId) || scrollDrag?.pointerId === pointerId
    || (overlayPointerState.pointers.get(pointerId)?.pressed.size ?? 0) > 0;
  const onPointerDown = (event: PointerEvent) => {
    pressView(event);
    // Any other mouse press on the view is the gesture a lock needs.
    if (!isMouse(event) || !acceptsGameInput() || heldByLayers(event.pointerId)) return;
    mousePointerId = event.pointerId;
    mouseLock?.press();
  };
  const pressView = (event: PointerEvent) => {
    if (!acceptsGameInput()) return;
    endGamePointer(event.pointerId);
    // The canvas's own listeners below end what reaches it: a lift is a click there, not a cancel.
    activeGamePointers.set(event.pointerId, view ? watchPointerRelease(event, () => onPointerLost(event), canvas) : () => {});
    event.preventDefault();
    // Focusing the canvas ends a text edit. A press inside the field being edited only moves its caret, so with an edit
    // open the canvas waits until the controls know where the press landed.
    const editing = layersTakeInput && editingText();
    if (!editing) canvas.focus({ preventScroll: true });
    if (mouseIsLocked(event)) return;
    try { canvas.setPointerCapture?.(event.pointerId); } catch { /* The pointer may already be up (InvalidPointerId). */ }
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    playCursor?.notePointer(event.pointerType ?? "mouse", x, y);
    // Only the left mouse button (or a pen's tip) presses what a layer holds, as in Unreal: any other is the game's, and leaves an edit open.
    if (!layersTakeInput || !isFinger(event) && event.button > 0) return;
    // Game views keep no world selection; a ray pick here changed nothing.
    dispatchOverlayPointer("down", x, y, event.pointerId, isFinger(event));
    if (editing && !(uiControls.owns(event.pointerId) && editingText())) canvas.focus({ preventScroll: true });
    if (joysticks.owns(event.pointerId)) return;
    const controlOwns = uiControls.owns(event.pointerId);
    if (controlOwns && !uiControls.allowsScroll(event.pointerId)) return;
    // The first finger keeps the scroll: a second one stays a plain press instead of taking over and stranding it.
    if (scrollDrag && activeGamePointers.has(scrollDrag.pointerId)) return;
    // A finger, a pen or the left mouse button drags a Scroll Box, all past the same 8 px slop (`onPointerMove`).
    const dragScrolls = event.pointerType === "touch" || event.pointerType === "pen" || event.button === 0;
    // Over boxes that all fit what they hold there is nothing to drag, and the press stays the button's.
    if (dragScrolls && scrollTargetAt(x, y, (scroll) => overlayScrollFit(scroll, 0, 0))?.fit) scrollDrag = { pointerId: event.pointerId, startX: x, startY: y, x, y, target: null };
  };
  const onPointerMove = (event: PointerEvent) => {
    // Asked for too: the browser may move the cursor before it says that the lock began.
    if (isMouse(event) && mouseLock?.engaged()) return;
    if (!acceptsGameInput() || ((event.pointerType === "touch" || event.buttons > 0) && !activeGamePointers.has(event.pointerId))) return;
    const { x, y } = overlayPointerCanvasCoords(event);
    if (!layersTakeInput || heldAcrossModes.has(event.pointerId)) { playCursor?.notePointer(event.pointerType ?? "mouse", x, y); return; }
    if (joysticks.move(event.pointerId, x, y)) return;
    if (scrollDrag?.pointerId === event.pointerId) {
      const { startX, startY } = scrollDrag;
      // The drag in layer units through the layer camera, so it follows a moved, turned or zoomed view.
      const dragged = (layer: SceneLayerView, fromX: number, fromY: number) => {
        const from = layerPoint(layer, fromX, fromY), to = layerPoint(layer, x, y);
        return from && to ? { x: from.x - to.x, y: to.y - from.y } : null;
      };
      if (!scrollDrag.target && Math.hypot(x - startX, y - startY) >= 8) {
        const target = scrollTargetAt(startX, startY, (scroll, layer) => {
          const by = dragged(layer, startX, startY);
          return by ? overlayScrollFit(scroll, by.x, by.y) : 0;
        });
        if (target?.fit) {
          uiControls.cancelForScroll(event.pointerId);
          scrollDrag.target = target;
          cancelOverlayPress(event.pointerId);
        }
      }
      if (scrollDrag.target) {
        const { target, layer } = scrollDrag.target;
        const by = dragged(layer, scrollDrag.x, scrollDrag.y);
        if (!by) return;
        options.onSceneLayerScroll?.({ layerId: layer.layerId, actorId: target.actorId, componentId: target.componentId!,
          deltaX: by.x / (target.scroll?.scaleX || 1), deltaY: by.y / (target.scroll?.scaleY || 1) });
        scrollDrag.x = x; scrollDrag.y = y;
        return;
      }
    }
    if (uiControls.move(event.pointerId, x, y)) return;
    playCursor?.notePointer(event.pointerType ?? "mouse", x, y);
    dispatchOverlayPointer("move", x, y, event.pointerId, isFinger(event));
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!endGamePointer(event.pointerId)) return;
    if (!acceptsGameInput() || mouseIsLocked(event)) { heldAcrossModes.delete(event.pointerId); releasePausedPointer(event.pointerId); return; }
    const point = overlayPointerCanvasCoords(event);
    const wasScrolling = scrollDrag?.pointerId === event.pointerId && scrollDrag.target !== null;
    if (scrollDrag?.pointerId === event.pointerId) scrollDrag = null;
    if (wasScrolling) return;
    if (!layersTakeInput || heldAcrossModes.delete(event.pointerId)) { playCursor?.notePointer(event.pointerType ?? "mouse", point.x, point.y); return; }
    if (uiControls.release(event.pointerId, false, point.x, point.y) || joysticks.release(event.pointerId)) return;
    const { x, y } = overlayPointerCanvasCoords(event);
    playCursor?.notePointer(event.pointerType ?? "mouse", x, y);
    dispatchOverlayPointer("up", x, y, event.pointerId, isFinger(event));
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (!endGamePointer(event.pointerId)) return;
    if (!acceptsGameInput()) { releasePausedPointer(event.pointerId); return; }
    if (scrollDrag?.pointerId === event.pointerId) scrollDrag = null;
    if (heldAcrossModes.delete(event.pointerId) || !layersTakeInput) return;
    if (uiControls.release(event.pointerId, true) || joysticks.release(event.pointerId)) return;
    const { x, y } = overlayPointerCanvasCoords(event);
    playCursor?.notePointer(event.pointerType ?? "mouse", x, y);
    dispatchOverlayPointer("cancel", x, y, event.pointerId, isFinger(event));
  };
  // A lifted or cancelled touch, and a mouse leaving the canvas, both end in
  // pointerleave: nothing stays hovered, while up/cancel keep a mouse's hover.
  const onPointerLeave = (event: PointerEvent) => {
    if (!acceptsGameInput() || !layersTakeInput) return;
    for (const result of applyOverlayPointer(overlayPointerState, "move", [], event.pointerId)) options.onSceneLayerPointer?.(result);
  };
  const refreshScrollDrag = () => {
    if (!scrollDrag?.target) return;
    const { target, layer } = scrollDrag.target;
    if (!overlayLayouts.scrolls(layer.layerId, target.actorId, target.componentId)) scrollDrag = null;
  };
  /** All that is held lets go; what is focused stays focused (`UIControls2DInput.deactivate`). */
  const resetJoysticks = () => {
    scrollDrag = null;
    joysticks.reset();
    uiControls.deactivate();
    for (const event of releaseOverlayPointers(overlayPointerState)) options.onSceneLayerPointer?.(event);
    const captured = [...activeGamePointers.keys()];
    for (const pointerId of captured) endGamePointer(pointerId);
    heldAcrossModes.clear();
    uiControls.heldKeys.clear();
    for (const pointerId of captured) releaseCapture(pointerId);
  };
  /**
   * Scene Only began: what Scene Layers held (a scroll drag, sticks, controls and 2D presses) lets go as a cancel. Their
   * pointers stay away from the game until they lift, as capture decided at the press; game pointers and the mouse lock
   * are untouched.
   */
  const setInputMode = (mode: InputMode) => {
    const takes = inputModeReachesLayers(mode);
    if (takes === layersTakeInput) return;
    layersTakeInput = takes;
    if (takes) { heldAcrossModes.blockHeld(activeGamePointers.keys()); return; }
    scrollDrag = null;
    joysticks.reset();
    uiControls.reset();
    for (const event of releaseOverlayPointers(overlayPointerState)) options.onSceneLayerPointer?.(event);
    uiControls.heldKeys.clear();
  };
  /**
   * Focus went to a 2D Text Input's native editor, which stays part of the
   * game surface (the control keeps its pointer and focus), but typing has
   * begun: on-screen sticks let go, and their fingers stay away until they lift.
   */
  const releaseJoysticksForEditor = () => {
    for (const pointerId of activeGamePointers.keys()) {
      if (!joysticks.owns(pointerId)) continue;
      endGamePointer(pointerId);
      releaseCapture(pointerId);
    }
    joysticks.reset();
  };
  const onCanvasBlur = (event: FocusEvent) => {
    if (uiControls.ownsElement(event.relatedTarget)) releaseJoysticksForEditor();
    else resetJoysticks();
  };
  const onControlKeyDown = (event: KeyboardEvent) => {
    const key = event.code || event.key;
    if (!acceptsGameInput() || !layersTakeInput || (event.repeat && !uiControls.heldKeys.has(key))) return;
    // The editor's Escape stops Play, unless a control has something open that it closes.
    if (options.hostOwnsEscape && event.key === "Escape" && !uiControls.escapeCloses()) return;
    uiControls.heldKeys.add(key);
    uiControls.keyDown(event);
  };
  const onControlKeyUp = (event: KeyboardEvent) => { uiControls.heldKeys.delete(event.code || event.key); };
  const onJoystickVisibility = () => { if (page?.hidden) resetJoysticks(); };
  const releaseMouse = () => {
    if (mousePointerId === null) return;
    for (const result of applyOverlayPointer(overlayPointerState, "move", [], mousePointerId)) options.onSceneLayerPointer?.(result);
  };
  /** The pointer's release never reached the canvas (its capture went, or the page lost it): all it held lets go as a cancel. */
  const onPointerLost = (event: PointerEvent) => {
    if (!endGamePointer(event.pointerId)) return;
    heldAcrossModes.delete(event.pointerId);
    if (scrollDrag?.pointerId === event.pointerId) scrollDrag = null;
    joysticks.release(event.pointerId); uiControls.release(event.pointerId, true);
    cancelOverlayPress(event.pointerId);
  };
  /** The browser ends the mouse's capture as it locks it, and the canvas keeps hearing it: that is no lost pointer. */
  const onLostCapture = (event: PointerEvent) => {
    if (!(isMouse(event) && mouseLock?.engaged())) onPointerLost(event);
  };
  const onOverlayTouch = (event: TouchEvent) => {
    if (acceptsGameInput()) event.preventDefault();
  };
  const view = typeof window !== "undefined" ? window : null;
  const page = typeof document !== "undefined" ? document : null;
  /** Removes the game input listeners below; rollback and dispose both call it. */
  const detachGameInput = () => {
    for (const pointerId of activeGamePointers.keys()) endGamePointer(pointerId);
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerCancel);
    canvas.removeEventListener("pointerleave", onPointerLeave);
    canvas.removeEventListener("touchstart", onOverlayTouch);
    canvas.removeEventListener("touchmove", onOverlayTouch);
    canvas.removeEventListener("wheel", onOverlayWheel);
    canvas.removeEventListener("lostpointercapture", onLostCapture);
    canvas.removeEventListener("blur", onCanvasBlur);
    canvas.removeEventListener("keydown", onControlKeyDown);
    canvas.removeEventListener("keyup", onControlKeyUp);
    view?.removeEventListener("blur", resetJoysticks);
    page?.removeEventListener("visibilitychange", onJoystickVisibility);
  };
  if (!options.editor) {
    onRollback(detachGameInput);
    // Every press is tracked and captured, so every view that takes presses also ends them.
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerCancel);
    canvas.addEventListener("lostpointercapture", onLostCapture);
    view?.addEventListener("blur", resetJoysticks);
    page?.addEventListener("visibilitychange", onJoystickVisibility);
    if (options.playMode && sceneLayerCompositor) {
      canvas.addEventListener("pointermove", onPointerMove);
      canvas.addEventListener("pointerleave", onPointerLeave);
      canvas.addEventListener("touchstart", onOverlayTouch, { passive: false });
      canvas.addEventListener("touchmove", onOverlayTouch, { passive: false });
      canvas.addEventListener("wheel", onOverlayWheel, { passive: false });
      canvas.addEventListener("blur", onCanvasBlur);
      canvas.addEventListener("keydown", onControlKeyDown);
      canvas.addEventListener("keyup", onControlKeyUp);
      if (canvas.tabIndex < 0) canvas.tabIndex = 0;
    }
  }
  return { ownsGamePointer, refreshScrollDrag, resetJoysticks, releaseMouse, setInputMode, detach: detachGameInput };
}
