import type { Scene } from "@babylonjs/core/scene";
import type { CommandMessage } from "@haptic/bridge";
import type { OverlayPointerHit } from "@haptic/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Joystick2DInput } from "./joystick2d-input";
import { OverlayLayoutRenderer, type OverlayScroll } from "./overlay-layout-render";
import { createPlayGameInput } from "./play-game-input";
import type { SceneLayerCompositor } from "./scene-layer-compositor";
import { applyOverlayPointer, createOverlayPointerState, type OverlayPointerDispatch, type OverlayPointerPhase, type OverlayPointerState } from "./scene-layer-pointer";
import type { UIControls2DInput } from "./ui-controls2d-input";

/** An event target that records its listeners; the babylon test project runs in Node, without a DOM. */
class FakeTarget {
  readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of [...this.listeners.get(type) ?? []]) listener({ type, preventDefault() {}, ...event });
  }
  listenerCount(): number {
    let count = 0;
    for (const set of this.listeners.values()) count += set.size;
    return count;
  }
}

type LayoutEntries = Extract<CommandMessage, { type: "sceneLayerLayout" }>["entries"];
/** A scrolling box over the right half of the canvas, `height` pixels around layer height `y`. */
const scrollBox = (actorId: string, y: number, height: number, scroll: Partial<OverlayScroll>, scrollAncestors: string[] = []): LayoutEntries[number] => {
  const rect = { x: 25, y, width: 50, height };
  return { actorId, componentId: "scroll", slotId: 1, rect, clip: null, scrollAncestors,
    scroll: { x: 0, y: 0, maxX: 0, maxY: 0, axis: "vertical", viewport: rect, scaleX: 1, scaleY: 1, ...scroll } };
};

const buttonHit = (actorGuid: string): OverlayPointerHit => ({ layerId: "hud", actorGuid, hasButton: true, hitTest: "block" } as OverlayPointerHit);

/** How many buttons the pointers hold, counting a button once however many pointers hold it. */
const pressedButtons = (state: OverlayPointerState) =>
  new Set([...state.pointers.values()].flatMap((pointer) => [...pointer.pressed.keys()])).size;

/**
 * Play's game input over fakes of the collaborators it drives: the stick
 * and control inputs record what they are told, and an overlay press on the
 * left half of the canvas lands on a joystick; on the right half the real 2D
 * Button state machine runs, over a Jump button (x 50–64) and another button
 * (x 65–100). `boxes` are the scrolling boxes its layer laid out.
 */
function fixture({ compositor = true, hostOwnsEscape = false, inDocument = true, boxes = [scrollBox("list", 0, 100, { maxY: 500 })] } = {}) {
  const view = new FakeTarget();
  const document = Object.assign(new FakeTarget(), { hidden: false, defaultView: view, pointerLockElement: null, activeElement: null as unknown });
  // Play listens on the page's window and document.
  vi.stubGlobal("window", view);
  vi.stubGlobal("document", document);
  const captured = new Set<number>();
  const released: number[] = [];
  const focus = vi.fn();
  const canvas = Object.assign(new FakeTarget(), {
    ownerDocument: inDocument ? document : undefined,
    tabIndex: 0,
    focus,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    setPointerCapture: (id: number) => { captured.add(id); },
    releasePointerCapture: (id: number) => { captured.delete(id); released.push(id); },
  });
  const sticks = new Set<number>();
  const joysticks = {
    owns: (id: number) => sticks.has(id),
    move: (id: number) => sticks.has(id),
    release: vi.fn((id: number) => sticks.delete(id)),
    reset: vi.fn(() => sticks.clear()),
  };
  const editor = { name: "native text editor" };
  const controlPointers = new Set<number>();
  const uiControls = {
    owns: (id: number) => controlPointers.has(id),
    allowsScroll: () => true,
    scrollList: () => false,
    move: () => false,
    release: vi.fn(() => false),
    reset: vi.fn(), deactivate: vi.fn(),
    cancelForScroll: vi.fn(),
    keyDown: vi.fn(),
    heldKeys: new Set<string>(),
    ownsElement: (element: unknown) => element === editor,
    escapeCloses: vi.fn(() => false),
  };
  const overlayPointerState = createOverlayPointerState();
  const overlayEvents: OverlayPointerDispatch[] = [];
  const dispatched: string[] = [];
  let accepting = true;
  let locked = false;
  let asked = false;
  const pressLock = vi.fn();
  const dispatchOverlayPointer = (phase: OverlayPointerPhase, x: number, _y: number, pointerId?: number) => {
    dispatched.push(phase);
    if (phase === "down" && pointerId !== undefined && x < 50) { sticks.add(pointerId); return false; }
    const hits = x < 50 ? [] : [buttonHit(x < 65 ? "jump" : "button")];
    overlayEvents.push(...applyOverlayPointer(overlayPointerState, phase, hits, pointerId));
    return false;
  };
  const overlayLayouts = new OverlayLayoutRenderer(() => undefined);
  overlayLayouts.apply({ type: "sceneLayerLayout", layerId: "hud", entries: boxes });
  const scrolls: Array<{ actorId: string }> = [];
  const input = createPlayGameInput({
    canvas: canvas as unknown as HTMLCanvasElement,
    scene: { getEngine: () => ({ getHardwareScalingLevel: () => 1, getRenderWidth: () => 100, getRenderHeight: () => 100 }) } as unknown as Scene,
    options: { playMode: true, hostOwnsEscape, onSceneLayerPointer: (event) => overlayEvents.push(event), onSceneLayerScroll: (event) => scrolls.push(event) },
    pointerCanvas: () => ({ width: 100, height: 100 }),
    sceneLayerCompositor: compositor
      ? {
          blockerAt: () => undefined,
          pointerReaches: () => true,
          sortedLayers: () => [{ layerId: "hud", viewBounds: { width: 100, height: 100 }, cameraState: { x: 0, y: 0, rotation: 0, zoom: 1 } }],
        } as unknown as SceneLayerCompositor
      : null,
    layerTakesInput: () => true,
    overlayLayouts,
    acceptsGameInput: () => accepting,
    joysticks: joysticks as unknown as Joystick2DInput,
    uiControls: uiControls as unknown as UIControls2DInput,
    playCursor: null,
    mouseLock: { locked: () => locked, engaged: () => asked || locked, press: pressLock, setAllowed() {}, setCursorVisible() {}, setInputMode() {}, sync() {}, dispose() {} },
    dispatchOverlayPointer,
    overlayPointerState,
    onRollback: () => {},
  });
  const pointer = (type: string, pointerId: number, x: number, y = 50, pointerType = "touch") =>
    canvas.emit(type, { pointerId, clientX: x, clientY: y, pointerType, buttons: type === "pointerup" ? 0 : 1 });
  return {
    canvas, view, document, focus, controlPointers, captured, released, joysticks, uiControls, editor, overlayPointerState, overlayEvents, dispatched, scrolls, input, pointer,
    pause: () => { accepting = false; },
    pressLock,
    lockMouse: () => { locked = true; input.releaseMouse(); },
    unlockMouse: () => { locked = false; },
    askForLock: () => { asked = true; },
  };
}

const names = (events: readonly OverlayPointerDispatch[]) => events.map((event) => `${event.actorGuid}:${event.event}`);

describe("createPlayGameInput", () => {
  it("gives a focused 2D control every key in the exported player, but Escape only to close something in editor Play", () => {
    const exported = fixture();
    exported.canvas.emit("keydown", { key: "Escape", code: "Escape" });
    expect(exported.uiControls.keyDown).toHaveBeenCalledTimes(1);

    const editor = fixture({ hostOwnsEscape: true });
    editor.canvas.emit("keydown", { key: "Escape", code: "Escape" });
    editor.canvas.emit("keydown", { key: "Enter", code: "Enter" });
    expect(editor.uiControls.keyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(["Enter"]);
    editor.uiControls.escapeCloses.mockReturnValue(true);
    editor.canvas.emit("keydown", { key: "Escape", code: "Escape" });
    expect(editor.uiControls.keyDown.mock.calls.map(([event]) => (event as KeyboardEvent).key)).toEqual(["Enter", "Escape"]);
  });

  afterEach(() => { vi.unstubAllGlobals(); });

  it("leaves the focus with a 2D Text Input being edited when a press lands inside it, and takes it back for a press elsewhere", () => {
    const { document, editor, focus, controlPointers, pointer } = fixture();
    pointer("pointerdown", 1, 80);
    expect(focus).toHaveBeenCalledTimes(1);
    pointer("pointerup", 1, 80);
    focus.mockClear();
    document.activeElement = editor;
    // The control took the press and its editor still has the focus: the tap only moved the caret.
    controlPointers.add(2);
    pointer("pointerdown", 2, 80);
    expect(focus).not.toHaveBeenCalled();
    pointer("pointerup", 2, 80);
    // No control took this press, so the canvas takes the focus and the edit ends.
    pointer("pointerdown", 3, 80);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("takes a press on a canvas that is in no document, where no text can be edited", () => {
    const { focus, captured, dispatched, pointer } = fixture({ inDocument: false });
    expect(() => pointer("pointerdown", 1, 80)).not.toThrow();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(captured.has(1)).toBe(true);
    expect(dispatched).toEqual(["down"]);
  });

  it("lets go of a stick, a scroll and 2D presses held by a finger that lifts while the game takes no input, and delivers nothing", () => {
    const { joysticks, uiControls, overlayPointerState, overlayEvents, dispatched, input, pointer, pause } = fixture();
    pointer("pointerdown", 1, 10);
    pointer("pointerdown", 2, 80);
    expect(input.ownsGamePointer(1)).toBe(true);
    expect(pressedButtons(overlayPointerState)).toBe(1);
    // Paused by a caller that has not reset the view's input.
    pause();
    dispatched.length = 0;
    overlayEvents.length = 0;
    pointer("pointerup", 1, 10);
    expect(joysticks.release).toHaveBeenCalledWith(1);
    expect(input.ownsGamePointer(1)).toBe(false);
    expect(uiControls.release).toHaveBeenCalledWith(1, true);
    pointer("pointercancel", 2, 80);
    // The button's press ends as a cancel: no click, and no up or move reaches the overlays.
    expect(overlayEvents).toEqual([{ layerId: "hud", actorGuid: "button", event: "onPressEnd" }]);
    expect(pressedButtons(overlayPointerState)).toBe(0);
    expect(dispatched).toEqual([]);
  });

  it("keeps a scroll drag with its first finger when a second finger lands on the scroll box", () => {
    const { input, pointer, scrolls } = fixture();
    pointer("pointerdown", 1, 80, 50);
    pointer("pointermove", 1, 80, 30);
    expect(input.ownsGamePointer(1)).toBe(true);
    pointer("pointerdown", 2, 70, 50);
    pointer("pointermove", 1, 80, 20);
    expect(scrolls).toHaveLength(2);
    expect(input.ownsGamePointer(1)).toBe(true);
    expect(input.ownsGamePointer(2)).toBe(false);
    pointer("pointerup", 1, 80, 20);
    expect(input.ownsGamePointer(1)).toBe(false);
  });

  it("scrolls a Scroll Box under a left mouse drag only past 8 px, where it cancels the press it started on a child", () => {
    const { canvas, input, overlayEvents, scrolls } = fixture();
    const mouse = (type: string, x: number, y: number, button = 0) =>
      canvas.emit(type, { pointerId: 1, clientX: x, clientY: y, pointerType: "mouse", button, buttons: type === "pointerup" ? 0 : button === 2 ? 2 : 1 });
    // Under the threshold the press stays the button's: it clicks, and nothing scrolls.
    mouse("pointerdown", 80, 50);
    mouse("pointermove", 80, 44);
    expect(input.ownsGamePointer(1)).toBe(false);
    mouse("pointerup", 80, 44);
    expect(names(overlayEvents)).toEqual(["button:onMouseEnter", "button:onPressStart", "button:onPressEnd", "button:onClick"]);
    expect(scrolls).toEqual([]);
    // Past it the drag scrolls and owns the pointer, the button's press ends with no Click.
    overlayEvents.length = 0;
    mouse("pointerdown", 80, 50);
    mouse("pointermove", 80, 40);
    expect(input.ownsGamePointer(1)).toBe(true);
    expect(scrolls).toHaveLength(1);
    mouse("pointerup", 80, 40);
    expect(names(overlayEvents)).toEqual(["button:onPressStart", "button:onPressEnd"]);
    expect(input.ownsGamePointer(1)).toBe(false);
    // Another mouse button never drags a Scroll Box.
    mouse("pointerdown", 80, 50, 2);
    mouse("pointermove", 80, 30, 2);
    expect(scrolls).toHaveLength(1);
    expect(input.ownsGamePointer(1)).toBe(false);
  });

  it("scrolls the innermost box that can move the way a wheel or a drag goes, and leaves a press alone where nothing scrolls", () => {
    // A page holding a horizontal strip, a list that fits its box and a list scrolled to its end, from the top down.
    const { canvas, pointer, scrolls } = fixture({ boxes: [
      scrollBox("page", 0, 100, { maxY: 200 }), scrollBox("strip", 30, 20, { maxX: 300, axis: "horizontal" }, ["page"]),
      scrollBox("short", 0, 20, {}, ["page"]), scrollBox("list", -30, 20, { y: 40, maxY: 40 }, ["page"]),
    ] });
    const scrolled = (act: () => void) => { scrolls.length = 0; act(); return scrolls.map((scroll) => scroll.actorId); };
    const drag = (y: number, dx: number, dy: number) => scrolled(() => {
      pointer("pointerdown", 1, 80, y);
      pointer("pointermove", 1, 80 + dx, y + dy);
      pointer("pointerup", 1, 80 + dx, y + dy);
    });
    const wheel = (y: number, deltaY: number) => scrolled(() => { canvas.emit("wheel", { clientX: 80, clientY: y, deltaX: 0, deltaY, deltaMode: 0 }); });
    expect([drag(20, 0, -12), drag(20, -12, 0)]).toEqual([["page"], ["strip"]]);
    expect([drag(50, 0, -12), wheel(50, 40)]).toEqual([["page"], ["page"]]);
    expect([drag(80, 0, -12), wheel(80, 40), drag(80, 0, 12), wheel(80, -40)]).toEqual([["page"], ["page"], ["list"], ["list"]]);
    // A wheel turned over a horizontal box scrolls it sideways while it can.
    expect(wheel(20, 40)).toEqual(["strip"]);

    // Alone, the list that fits its box has nothing to drag: the press stays the button's and clicks.
    const alone = fixture({ boxes: [scrollBox("short", 0, 100, {})] });
    alone.pointer("pointerdown", 1, 80, 50);
    alone.pointer("pointermove", 1, 80, 38);
    alone.pointer("pointerup", 1, 80, 38);
    expect(alone.scrolls).toEqual([]);
    expect(names(alone.overlayEvents)).toEqual(["button:onMouseEnter", "button:onPressStart", "button:onPressEnd", "button:onClick"]);
  });

  it("in Scene Only lets go of what Scene Layers held and gives them no pointer, wheel or key, leaving the game's pointer and the editor's Escape alone", () => {
    const { canvas, captured, joysticks, uiControls, overlayEvents, dispatched, scrolls, input, pointer } = fixture({ hostOwnsEscape: true });
    pointer("pointerdown", 1, 10);
    pointer("pointerdown", 2, 80);
    expect(input.ownsGamePointer(1)).toBe(true);
    overlayEvents.length = 0;
    input.setInputMode("sceneOnly");
    // The stick and the button let go as a cancel: Press End, no Click.
    expect(joysticks.reset).toHaveBeenCalledTimes(1);
    expect(uiControls.reset).toHaveBeenCalledTimes(1);
    expect(names(overlayEvents)).toEqual(["button:onPressEnd", "button:onMouseLeave"]);
    expect(input.ownsGamePointer(1)).toBe(false);
    // Pointers still press, capture and reach the game, but no Scene Layer: no press, scroll, wheel or key.
    overlayEvents.length = 0;
    dispatched.length = 0;
    pointer("pointerdown", 3, 80);
    pointer("pointermove", 3, 80, 20);
    pointer("pointerup", 3, 80, 20);
    canvas.emit("wheel", { clientX: 80, clientY: 50, deltaY: 40, deltaMode: 0 });
    let escapePrevented = false;
    canvas.emit("keydown", { key: "Escape", code: "Escape", preventDefault: () => { escapePrevented = true; } });
    canvas.emit("keydown", { key: "Enter", code: "Enter" });
    expect([dispatched, overlayEvents, scrolls]).toEqual([[], [], []]);
    expect(uiControls.keyDown).not.toHaveBeenCalled();
    expect(escapePrevented).toBe(false);
    expect(captured.has(2)).toBe(true);
    // Back in Scene & Layers, a press reaches the button again.
    input.setInputMode("sceneAndLayers");
    pointer("pointerdown", 4, 80);
    expect(names(overlayEvents)).toEqual(["button:onMouseEnter", "button:onPressStart"]);
  });

  it("keeps a pointer and a key held when Scene Only ends away from Scene Layers until they are released", () => {
    const { canvas, uiControls, dispatched, input, pointer } = fixture();
    input.setInputMode("sceneOnly");
    pointer("pointerdown", 5, 80);
    canvas.emit("keydown", { key: "Enter", code: "Enter" });
    input.setInputMode("sceneAndLayers");
    // The finger that went down during Scene Only moves and lifts over a button: no hover, press or click.
    pointer("pointermove", 5, 82);
    pointer("pointerup", 5, 82);
    canvas.emit("keydown", { key: "Enter", code: "Enter", repeat: true });
    expect(dispatched).toEqual([]);
    expect(uiControls.keyDown).not.toHaveBeenCalled();
    // Fresh presses reach them again.
    pointer("pointerdown", 6, 80);
    canvas.emit("keyup", { key: "Enter", code: "Enter" });
    canvas.emit("keydown", { key: "Enter", code: "Enter" });
    expect(dispatched).toEqual(["down"]);
    expect(uiControls.keyDown).toHaveBeenCalledTimes(1);
  });

  it("releases the sticks, and their fingers, when a 2D Text Input's editor takes focus", () => {
    const { canvas, joysticks, uiControls, released, dispatched, input, pointer, editor } = fixture();
    pointer("pointerdown", 1, 10);
    pointer("pointerdown", 2, 80);
    canvas.emit("blur", { relatedTarget: editor });
    expect(joysticks.reset).toHaveBeenCalledTimes(1);
    expect(input.ownsGamePointer(1)).toBe(false);
    expect(released).toEqual([1]);
    // The text control keeps its own pointer and focus.
    expect(uiControls.deactivate).not.toHaveBeenCalled();
    // The stick's finger reaches neither the overlays nor the stick until it lifts.
    dispatched.length = 0;
    pointer("pointermove", 1, 20);
    pointer("pointerup", 1, 20);
    expect(dispatched).toEqual([]);
    expect(joysticks.release).not.toHaveBeenCalled();
  });

  it("ends tracked presses in a view without Scene Layers, releases them when the page loses focus, and detaches every listener", () => {
    const { canvas, view, document, released, input, pointer } = fixture({ compositor: false });
    pointer("pointerdown", 1, 80);
    pointer("pointerup", 1, 80);
    pointer("pointerdown", 2, 80);
    pointer("pointercancel", 2, 80);
    pointer("pointerdown", 3, 80);
    view.emit("blur");
    // Only the press still down is released; ended ones are no longer tracked.
    expect(released).toEqual([3]);
    pointer("pointerdown", 4, 80);
    document.hidden = true;
    document.emit("visibilitychange");
    expect(released).toEqual([3, 4]);
    input.detach();
    expect(canvas.listenerCount() + view.listenerCount() + document.listenerCount()).toBe(0);
  });

  it("keeps two fingers on two 2D Buttons apart: each press, release and Click is its own finger's", () => {
    const { overlayEvents, pointer } = fixture();
    pointer("pointerdown", 1, 55);
    pointer("pointerdown", 2, 80);
    expect(names(overlayEvents)).toEqual(["jump:onMouseEnter", "jump:onPressStart", "button:onMouseEnter", "button:onPressStart"]);
    overlayEvents.length = 0;
    pointer("pointerup", 2, 80);
    expect(names(overlayEvents)).toEqual(["button:onPressEnd", "button:onClick"]);
    overlayEvents.length = 0;
    pointer("pointerleave", 2, 80);
    expect(names(overlayEvents)).toEqual(["button:onMouseLeave"]);
    overlayEvents.length = 0;
    pointer("pointerup", 1, 55);
    expect(names(overlayEvents)).toEqual(["jump:onPressEnd", "jump:onClick"]);
  });

  it("keeps a mouse's hover while a finger taps another button, and a cancelled or lost pointer ends only its own press", () => {
    const { overlayEvents, pointer, canvas } = fixture();
    // A mouse moving with no button held.
    canvas.emit("pointermove", { pointerId: 1, clientX: 55, clientY: 50, pointerType: "mouse", buttons: 0 });
    pointer("pointerdown", 2, 80);
    pointer("pointerup", 2, 80);
    pointer("pointerleave", 2, 80);
    expect(names(overlayEvents)).toEqual(["jump:onMouseEnter", "button:onMouseEnter", "button:onPressStart", "button:onPressEnd", "button:onClick", "button:onMouseLeave"]);
    overlayEvents.length = 0;
    pointer("pointerdown", 1, 55, 50, "mouse");
    pointer("pointerdown", 3, 80);
    pointer("pointercancel", 3, 20);
    expect(names(overlayEvents)).toEqual(["jump:onPressStart", "button:onMouseEnter", "button:onPressStart", "button:onPressEnd"]);
    overlayEvents.length = 0;
    canvas.emit("lostpointercapture", { pointerId: 1 });
    expect(names(overlayEvents)).toEqual(["jump:onPressEnd"]);
  });

  it.each<[string, (target: ReturnType<typeof fixture>) => void]>([
    ["a new first finger lands", ({ view }) => view.emit("pointerdown", { pointerId: 2, pointerType: "touch", isPrimary: true })],
    ["the finger moves with nothing pressed", ({ view }) => view.emit("pointermove", { pointerId: 1, pointerType: "touch", buttons: 0 })],
    ["its lift lands beside the canvas", ({ view, document }) => view.emit("pointerup", { pointerId: 1, pointerType: "touch", target: document })],
    ["its capture ends with the canvas out of the page", ({ view, document }) => view.emit("lostpointercapture", { pointerId: 1, target: document })],
    ["the last finger leaves the page", ({ view, canvas }) => view.emit("touchend", { target: canvas, touches: [] })],
  ])("lets go of a stick whose release never reached the canvas when %s", (_case, end) => {
    const target = fixture(), { canvas, view, joysticks, input, pointer } = target;
    const before = view.listenerCount();
    pointer("pointerdown", 1, 10);
    // Another finger, a mouse and what the canvas itself hears end nothing.
    view.emit("pointerdown", { pointerId: 3, pointerType: "touch", isPrimary: false });
    view.emit("pointerdown", { pointerId: 4, pointerType: "mouse", isPrimary: true });
    view.emit("touchend", { target: canvas, touches: [{}] });
    view.emit("pointerup", { pointerId: 1, pointerType: "touch", target: canvas });
    expect(input.ownsGamePointer(1)).toBe(true);
    end(target);
    expect(joysticks.release.mock.calls).toEqual([[1]]);
    expect(input.ownsGamePointer(1)).toBe(false);
    expect(view.listenerCount()).toBe(before);
    pointer("pointerdown", 5, 10);
    expect(input.ownsGamePointer(5)).toBe(true);
  });

  it("cancels a 2D Button press whose release was lost, with no Click", () => {
    const { overlayEvents, pointer, view } = fixture();
    pointer("pointerdown", 1, 55);
    overlayEvents.length = 0;
    view.emit("pointerdown", { pointerId: 2, pointerType: "touch", isPrimary: true });
    expect(names(overlayEvents)).toEqual(["jump:onPressEnd"]);
  });

  it("lets one finger drag a stick while another holds and clicks a button", () => {
    const { overlayEvents, pointer, input } = fixture();
    pointer("pointerdown", 1, 10);
    pointer("pointerdown", 2, 80);
    pointer("pointermove", 1, 30);
    expect(input.ownsGamePointer(1)).toBe(true);
    pointer("pointerup", 2, 80);
    expect(names(overlayEvents)).toEqual(["button:onMouseEnter", "button:onPressStart", "button:onPressEnd", "button:onClick"]);
    expect(input.ownsGamePointer(1)).toBe(true);
  });

  it("asks for the mouse lock at a mouse press no Scene Layer control took, never for a finger", () => {
    const { pressLock, pointer, input } = fixture({ boxes: [] });
    pointer("pointerdown", 1, 10, 50, "touch");
    pointer("pointerup", 1, 10, 50, "touch");
    // The left half holds a stick and the right half buttons.
    pointer("pointerdown", 2, 10, 50, "mouse");
    pointer("pointerup", 2, 10, 50, "mouse");
    pointer("pointerdown", 2, 80, 50, "mouse");
    pointer("pointerup", 2, 80, 50, "mouse");
    expect(pressLock).not.toHaveBeenCalled();
    // In Scene Only the same press is the game's alone.
    input.setInputMode("sceneOnly");
    pointer("pointerdown", 2, 80, 50, "mouse");
    expect(pressLock).toHaveBeenCalledTimes(1);
    pointer("pointerup", 2, 80, 50, "mouse");
    pointer("pointerdown", 3, 80, 50, "touch");
    expect(pressLock).toHaveBeenCalledTimes(1);
  });

  it("keeps a locked mouse from Scene Layers: no hover, press, drag or wheel, until it is let go", () => {
    const { canvas, input, overlayEvents, dispatched, scrolls, pointer, lockMouse, unlockMouse } = fixture();
    input.setInputMode("sceneOnly");
    pointer("pointerdown", 1, 80, 50, "mouse");
    input.setInputMode("sceneAndLayers");
    overlayEvents.length = 0;
    dispatched.length = 0;
    lockMouse();
    // The browser ends the capture as it locks: no reason to cancel anything.
    canvas.emit("lostpointercapture", { pointerId: 1, pointerType: "mouse" });
    pointer("pointerup", 1, 80, 50, "mouse");
    pointer("pointerdown", 1, 80, 50, "mouse");
    pointer("pointermove", 1, 80, 20, "mouse");
    canvas.emit("wheel", { clientX: 80, clientY: 50, deltaY: 40, deltaMode: 0 });
    expect([dispatched, scrolls, names(overlayEvents)]).toEqual([[], [], []]);
    // A finger still presses.
    pointer("pointerdown", 9, 80, 50, "touch");
    pointer("pointerup", 9, 80, 50, "touch");
    expect(names(overlayEvents)).toContain("button:onClick");
    unlockMouse();
    pointer("pointerup", 1, 80, 50, "mouse");
    overlayEvents.length = 0;
    pointer("pointerdown", 1, 80, 50, "mouse");
    pointer("pointerup", 1, 80, 50, "mouse");
    expect(names(overlayEvents)).toContain("button:onClick");
  });

  it("does not follow the mouse where the browser moves it while the lock is asked for", () => {
    const { canvas, dispatched, askForLock } = fixture({ boxes: [] });
    askForLock();
    canvas.emit("pointermove", { pointerId: 1, clientX: 80, clientY: 50, pointerType: "mouse", buttons: 0 });
    expect(dispatched).toEqual([]);
  });

  it("ends a button's hover when the game takes the lock back with the mouse over it", () => {
    const { canvas, input, overlayEvents, pointer, lockMouse } = fixture({ boxes: [] });
    // The first lock came from a press on the view; since then a menu showed and the mouse is over its button.
    input.setInputMode("sceneOnly");
    pointer("pointerdown", 1, 80, 50, "mouse");
    pointer("pointerup", 1, 80, 50, "mouse");
    input.setInputMode("sceneAndLayers");
    canvas.emit("pointermove", { pointerId: 1, clientX: 80, clientY: 50, pointerType: "mouse", buttons: 0 });
    expect(names(overlayEvents)).toEqual(["button:onMouseEnter"]);
    lockMouse();
    expect(names(overlayEvents)).toEqual(["button:onMouseEnter", "button:onMouseLeave"]);
  });
});
